//! `chess-core` CLI. JSON Lines in, JSON Lines out (contracts/chess-*.schema.json).
//!
//! ```text
//! chess-core parse   [--features] [--input FILE]          PGN -> chess-game JSONL
//! chess-core analyze --engine PATH [budget flags]          chess-game JSONL -> chess-analysis JSONL
//! chess-core showcase --engine PATH [--games N] [--seed S] [--nodes N]   -> PGN
//! chess-core bench   --input FILE [--iterations N]         parse + reconstruct timing
//! ```

#![forbid(unsafe_code)]

use std::io::{BufRead, BufWriter, Read, Write};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, anyhow, bail};
use chess_core::analysis::{
    self, AnalysisCache, AnalysisPlan, GameInput, PositionAnalysis, UciSearcher,
};
use chess_core::game::BuildOptions;
use chess_core::showcase;
use chess_core::uci::{Budget, Engine, EngineConfig};
use serde_json::json;

struct Args {
    command: String,
    flags: Vec<(String, Option<String>)>,
}

impl Args {
    fn parse() -> Result<Self> {
        let mut iter = std::env::args().skip(1);
        let command = iter.next().ok_or_else(|| anyhow!(USAGE))?;
        let mut flags = Vec::new();
        let rest: Vec<String> = iter.collect();
        let mut index = 0;
        while index < rest.len() {
            let flag = rest[index]
                .strip_prefix("--")
                .ok_or_else(|| anyhow!("unexpected argument {:?}\n{USAGE}", rest[index]))?
                .to_owned();
            let value = rest
                .get(index + 1)
                .filter(|next| !next.starts_with("--"))
                .cloned();
            index += if value.is_some() { 2 } else { 1 };
            flags.push((flag, value));
        }
        Ok(Self { command, flags })
    }

    fn has(&self, name: &str) -> bool {
        self.flags.iter().any(|(flag, _)| flag == name)
    }

    fn value(&self, name: &str) -> Option<&str> {
        self.flags
            .iter()
            .find(|(flag, _)| flag == name)
            .and_then(|(_, value)| value.as_deref())
    }

    fn number<T: std::str::FromStr>(&self, name: &str, default: T) -> Result<T> {
        match self.value(name) {
            Some(text) => text
                .parse()
                .map_err(|_| anyhow!("--{name} expects a number")),
            None => Ok(default),
        }
    }
}

const USAGE: &str = "usage: chess-core <parse|analyze|showcase|bench> [flags]";

fn read_input(args: &Args) -> Result<String> {
    match args.value("input") {
        Some(path) => std::fs::read_to_string(path).with_context(|| format!("reading {path}")),
        None => {
            let mut text = String::new();
            std::io::stdin()
                .read_to_string(&mut text)
                .context("reading stdin")?;
            Ok(text)
        }
    }
}

fn parse_command(args: &Args) -> Result<()> {
    let input = read_input(args)?;
    let options = BuildOptions {
        features: args.has("features"),
    };
    let stdout = std::io::stdout();
    let mut out = BufWriter::new(stdout.lock());
    let (mut ok, mut failed) = (0usize, 0usize);
    for (index, result) in chess_core::parse_games(&input, options)
        .into_iter()
        .enumerate()
    {
        let line = match result {
            Ok(game) => {
                ok += 1;
                serde_json::to_string(&game)?
            }
            Err(error) => {
                failed += 1;
                json!({
                    "schemaVersion": 1,
                    "kind": "error",
                    "index": index,
                    "code": error.code(),
                    "message": error.to_string(),
                    "retryable": false,
                    "ply": error.ply(),
                })
                .to_string()
            }
        };
        writeln!(out, "{line}")?;
    }
    out.flush()?;
    eprintln!("parsed {ok} game(s), {failed} error(s)");
    Ok(())
}

fn budget_flag(args: &Args, prefix: &str, default: Budget) -> Result<Budget> {
    if let Some(nodes) = args.value(&format!("{prefix}-nodes")) {
        return Ok(Budget::Nodes(nodes.parse().context("nodes")?));
    }
    if let Some(depth) = args.value(&format!("{prefix}-depth")) {
        return Ok(Budget::Depth(depth.parse().context("depth")?));
    }
    if let Some(ms) = args.value(&format!("{prefix}-movetime")) {
        return Ok(Budget::Movetime(ms.parse().context("movetime")?));
    }
    Ok(default)
}

fn engine_config(args: &Args) -> Result<EngineConfig> {
    let path = args
        .value("engine")
        .ok_or_else(|| anyhow!("--engine PATH is required"))?;
    let mut config = EngineConfig::new(path);
    config.threads = args.number("threads", 1)?;
    config.hash_mb = args.number("hash", 16)?;
    Ok(config)
}

fn load_cache(path: Option<&str>) -> Result<AnalysisCache> {
    let mut cache = AnalysisCache::default();
    let Some(path) = path else { return Ok(cache) };
    let Ok(file) = std::fs::File::open(path) else {
        return Ok(cache);
    };
    for line in std::io::BufReader::new(file).lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let entry: PositionAnalysis = serde_json::from_str(&line).context("cache line")?;
        cache.insert(entry);
    }
    Ok(cache)
}

fn save_cache(path: Option<&str>, cache: &AnalysisCache) -> Result<()> {
    let Some(path) = path else { return Ok(()) };
    let mut entries: Vec<&PositionAnalysis> = cache.entries().collect();
    entries.sort_by(|a, b| a.cache_key.cmp(&b.cache_key));
    let mut out = BufWriter::new(std::fs::File::create(path)?);
    for entry in entries {
        writeln!(out, "{}", serde_json::to_string(entry)?)?;
    }
    out.flush()?;
    Ok(())
}

fn analyze_command(args: &Args) -> Result<()> {
    let config = engine_config(args)?;
    let defaults = AnalysisPlan::default();
    let plan = AnalysisPlan {
        fast: budget_flag(args, "fast", defaults.fast)?,
        deep: budget_flag(args, "deep", defaults.deep)?,
        deep_multipv: args.number("deep-multipv", defaults.deep_multipv)?,
        max_deep: args.number("max-deep", defaults.max_deep)?,
        critical_drop: args.number("critical-drop", defaults.critical_drop)?,
        timeout: Duration::from_millis(args.number("timeout-ms", 30_000u64)?),
        pv_limit: args.number("pv-limit", defaults.pv_limit)?,
    };
    let cache_path = args.value("cache");
    let mut cache = load_cache(cache_path)?;
    let engine = Engine::spawn(&config).context("starting engine")?;
    let mut searcher = UciSearcher {
        engine,
        threads: config.threads,
        hash_mb: config.hash_mb,
    };
    let input = read_input(args)?;
    let stdout = std::io::stdout();
    let mut out = BufWriter::new(stdout.lock());
    let started = Instant::now();
    let mut count = 0usize;
    for line in input.lines().filter(|line| !line.trim().is_empty()) {
        let value: serde_json::Value = serde_json::from_str(line).context("input line")?;
        if value.get("kind").and_then(|kind| kind.as_str()) != Some("game") {
            continue;
        }
        let game: GameInput = serde_json::from_value(value).context("chess-game record")?;
        let result = analysis::analyze_game(&mut searcher, &mut cache, &game, &plan);
        writeln!(out, "{}", serde_json::to_string(&result)?)?;
        out.flush()?;
        count += 1;
        eprintln!(
            "analyzed game {} ({} positions, {} errors) {:.1}s",
            game.index,
            result.positions.len(),
            result.errors.len(),
            started.elapsed().as_secs_f64()
        );
    }
    save_cache(cache_path, &cache)?;
    eprintln!("analyzed {count} game(s), cache {} entries", cache.len());
    Ok(())
}

fn showcase_command(args: &Args) -> Result<()> {
    let config = engine_config(args)?;
    let mut engine = Engine::spawn(&config).context("starting engine")?;
    let showcase_config = showcase::ShowcaseConfig {
        games: args.number("games", 72)?,
        seed: args.number("seed", 20_261_207u64)?,
        nodes: args.number("nodes", 20_000u64)?,
        timeout: Duration::from_secs(20),
    };
    let pgn = showcase::generate(&mut engine, &showcase_config)?;
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    out.write_all(pgn.as_bytes())?;
    Ok(())
}

fn bench_command(args: &Args) -> Result<()> {
    let input = read_input(args)?;
    let iterations: usize = args.number("iterations", 20)?;
    if iterations == 0 {
        bail!("--iterations must be positive");
    }
    let options = BuildOptions {
        features: args.has("features"),
    };
    // Warm-up.
    let warm = chess_core::parse_games(&input, options);
    let games = warm.iter().filter(|g| g.is_ok()).count();
    let plies: usize = warm
        .iter()
        .filter_map(|g| g.as_ref().ok())
        .map(|g| g.plies.len())
        .sum();
    let mut samples = Vec::with_capacity(iterations);
    for _ in 0..iterations {
        let start = Instant::now();
        let parsed = chess_core::parse_games(&input, options);
        std::hint::black_box(&parsed);
        samples.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    samples.sort_by(f64::total_cmp);
    let median = samples[samples.len() / 2];
    let min = samples[0];
    println!(
        "{}",
        json!({
            "tool": "chess-core (Rust, release)",
            "games": games,
            "plies": plies,
            "iterations": iterations,
            "medianMs": median,
            "minMs": min,
            "pliesPerSecond": (plies as f64) / (median / 1000.0),
        })
    );
    Ok(())
}

fn main() -> Result<()> {
    let args = Args::parse()?;
    match args.command.as_str() {
        "parse" => parse_command(&args),
        "analyze" => analyze_command(&args),
        "showcase" => showcase_command(&args),
        "bench" => bench_command(&args),
        other => bail!("unknown command {other:?}\n{USAGE}"),
    }
}
