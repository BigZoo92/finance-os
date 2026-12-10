#!/usr/bin/env bash
# Regenerates the CHESS LAB synthetic showcase (fictional player ivoire_lab).
# Requires a real UCI engine (Stockfish) at $ENGINE, default .engines/stockfish.
# Output: packages/chess/data/showcase/{showcase.pgn,games.jsonl.gz,analysis.jsonl.gz}
# Determinism: one thread, fixed node budgets, hash cleared before every search and
# a seeded behaviour model, so the same engine binary reproduces the same files.
set -euo pipefail

crate_dir="$(cd "$(dirname "$0")/.." && pwd)"
repo_dir="$(cd "$crate_dir/../.." && pwd)"
engine="${ENGINE:-$crate_dir/.engines/stockfish}"
games="${GAMES:-72}"
seed="${SEED:-20261207}"
out="$repo_dir/packages/chess/data/showcase"

mkdir -p "$out"
cd "$crate_dir"
cargo build --release --locked
bin="$crate_dir/target/release/chess-core"

"$bin" showcase --engine "$engine" --games "$games" --seed "$seed" --nodes 20000 > "$out/showcase.pgn"
"$bin" parse --features --input "$out/showcase.pgn" > "$out/games.jsonl"
"$bin" analyze --engine "$engine" --fast-nodes 120000 --deep-nodes 800000 --deep-multipv 3 \
  --max-deep 10 --pv-limit 10 --input "$out/games.jsonl" > "$out/analysis.jsonl"
gzip -n -9 -f "$out/games.jsonl" "$out/analysis.jsonl"
"$engine" <<< $'uci\nquit' | grep '^id name' > "$out/ENGINE"
echo "showcase written to $out"
