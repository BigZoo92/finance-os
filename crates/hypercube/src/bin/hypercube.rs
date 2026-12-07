//! CLI: reads a `CubeInput` JSON document, evaluates it, writes JSON.
//!
//! hypercube [--mode reference|parallel|both] [--input PATH|-] [--output PATH|-]
//!           [--repeat N] [--threads N]
//!
//! `--repeat` re-runs the computation N times (benchmark) and reports every
//! wall time; the result of the last run is written. `both` also checks that
//! the parallel output is bit-identical to the reference. Errors are written
//! to stderr as `{"error": "..."}` with exit code 2.

#![forbid(unsafe_code)]

use std::io::{Read, Write};
use std::process::ExitCode;
use std::time::Instant;

use hypercube::safety;
use hypercube::{CubeInput, CubeResult, parallel, reference};
use serde::Serialize;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Reference,
    Parallel,
    Both,
}

struct Options {
    mode: Mode,
    input: String,
    output: String,
    repeat: usize,
    threads: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Timings {
    parse_ms: f64,
    reference_ms: Vec<f64>,
    parallel_ms: Vec<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Output {
    engine: &'static str,
    mode: &'static str,
    threads: usize,
    timings: Timings,
    #[serde(skip_serializing_if = "Option::is_none")]
    reference: Option<CubeResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parallel: Option<CubeResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bit_identical: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    safety: Option<Vec<safety::Verdict>>,
}

fn parse_args() -> Result<Options, String> {
    let mut options = Options {
        mode: Mode::Parallel,
        input: "-".into(),
        output: "-".into(),
        repeat: 1,
        threads: None,
    };
    let mut args = std::env::args().skip(1);
    while let Some(flag) = args.next() {
        let mut value = || args.next().ok_or(format!("{flag} needs a value"));
        match flag.as_str() {
            "--mode" => {
                options.mode = match value()?.as_str() {
                    "reference" => Mode::Reference,
                    "parallel" => Mode::Parallel,
                    "both" => Mode::Both,
                    other => return Err(format!("unknown mode {other:?}")),
                }
            }
            "--input" => options.input = value()?,
            "--output" => options.output = value()?,
            "--repeat" => {
                options.repeat = value()?.parse().map_err(|_| "--repeat needs a positive integer")?;
                if options.repeat == 0 {
                    return Err("--repeat needs a positive integer".into());
                }
            }
            "--threads" => options.threads = Some(value()?.parse().map_err(|_| "--threads needs a positive integer")?),
            "--help" | "-h" => {
                return Err("usage: hypercube [--mode reference|parallel|both] [--input PATH|-] [--output PATH|-] [--repeat N] [--threads N]".into())
            }
            other => return Err(format!("unknown argument {other:?}")),
        }
    }
    Ok(options)
}

fn read_input(path: &str) -> Result<String, String> {
    let mut text = String::new();
    if path == "-" {
        std::io::stdin()
            .read_to_string(&mut text)
            .map_err(|error| error.to_string())?;
    } else {
        text = std::fs::read_to_string(path).map_err(|error| format!("{path}: {error}"))?;
    }
    Ok(text)
}

/// Loads `returnsFile` (raw little-endian f64, layout [s][h][i]) when given.
fn load_returns(input: &mut CubeInput) -> Result<(), String> {
    let Some(path) = input.returns_file.take() else {
        return Ok(());
    };
    if !input.returns.is_empty() {
        return Err("give either returns or returnsFile, not both".into());
    }
    let bytes = std::fs::read(&path).map_err(|error| format!("{path}: {error}"))?;
    if bytes.len() % 8 != 0 {
        return Err(format!("{path}: size is not a multiple of 8 bytes"));
    }
    input.returns = bytes
        .chunks_exact(8)
        .map(|chunk| f64::from_le_bytes(chunk.try_into().expect("8-byte chunk")))
        .collect();
    Ok(())
}

fn timed(
    repeat: usize,
    run: impl Fn() -> Result<CubeResult, String>,
) -> Result<(Vec<f64>, CubeResult), String> {
    let mut times = Vec::with_capacity(repeat);
    let mut last = None;
    for _ in 0..repeat {
        let start = Instant::now();
        let result = run()?;
        times.push(start.elapsed().as_secs_f64() * 1e3);
        last = Some(result);
    }
    // The option parser rejects 0, but this function must not rely on its caller.
    last.map(|result| (times, result))
        .ok_or_else(|| "--repeat needs a positive integer".to_string())
}

fn run() -> Result<(), String> {
    let options = parse_args()?;
    if let Some(threads) = options.threads {
        rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .build_global()
            .map_err(|error| error.to_string())?;
    }
    let parse_start = Instant::now();
    let text = read_input(&options.input)?;
    let mut input: CubeInput =
        serde_json::from_str(&text).map_err(|error| format!("invalid input JSON: {error}"))?;
    drop(text);
    load_returns(&mut input)?;
    let parse_ms = parse_start.elapsed().as_secs_f64() * 1e3;

    let mut timings = Timings {
        parse_ms,
        reference_ms: Vec::new(),
        parallel_ms: Vec::new(),
    };
    let mut reference_result = None;
    let mut parallel_result = None;
    if options.mode != Mode::Parallel {
        let (times, result) = timed(options.repeat, || reference::evaluate(&input))?;
        timings.reference_ms = times;
        reference_result = Some(result);
    }
    if options.mode != Mode::Reference {
        let (times, result) = timed(options.repeat, || parallel::evaluate(&input))?;
        timings.parallel_ms = times;
        parallel_result = Some(result);
    }
    let bit_identical = match (&reference_result, &parallel_result) {
        (Some(a), Some(b)) => Some(a.bit_identical(b)),
        _ => None,
    };
    let safety = input.safety.as_ref().map(safety::check).transpose()?;
    let output = Output {
        engine: "hypercube-rust",
        mode: match options.mode {
            Mode::Reference => "reference",
            Mode::Parallel => "parallel",
            Mode::Both => "both",
        },
        threads: rayon::current_num_threads(),
        timings,
        reference: reference_result,
        parallel: parallel_result,
        bit_identical,
        safety,
    };
    let json = serde_json::to_string(&output).map_err(|error| error.to_string())?;
    if options.output == "-" {
        let mut stdout = std::io::stdout().lock();
        stdout
            .write_all(json.as_bytes())
            .map_err(|error| error.to_string())?;
        stdout.write_all(b"\n").map_err(|error| error.to_string())?;
    } else {
        std::fs::write(&options.output, json)
            .map_err(|error| format!("{}: {error}", options.output))?;
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            let payload = serde_json::json!({ "error": message });
            eprintln!("{payload}");
            ExitCode::from(2)
        }
    }
}
