#!/usr/bin/env bash
# Builds a real, pinned Rust v1.11.1 module used by the same worker on
# Android WebView and desktop. No runtime network or server.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
REV=c6c1975e1472cb88d52e20ba9c7056d52fdc2a77
TOOLCHAIN="${RD_RUST_TOOLCHAIN:-1.85.1}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
if [[ -n "${RD_RUST_SOURCE:-}" ]]; then
  mkdir -p "$WORK/upstream"
  git -C "$RD_RUST_SOURCE" archive "$REV" | tar -x -C "$WORK/upstream"
else
  git init -q "$WORK/upstream"
  git -C "$WORK/upstream" fetch -q --depth 1 https://github.com/go-0dboy/russian_draughts_engine_rust.git "$REV"
  git -C "$WORK/upstream" checkout -q --detach FETCH_HEAD
  test "$(git -C "$WORK/upstream" rev-parse HEAD)" = "$REV"
fi
cp -R rust-engine "$WORK/adapter"
python3 - "$WORK" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1])
search=p/'upstream/src/classic/search.rs'
s=search.read_text()
old='use std::time::{Duration, Instant};'
assert s.count(old)==1
s=s.replace(old,'use std::time::Duration;\nuse crate::wasm_clock::Instant;')
search.write_text(s+'\n'+(p/'adapter/root_search.rs').read_text())
lib=p/'upstream/src/lib.rs'
lib.write_text(lib.read_text()+"\n#[allow(unsafe_code)]\nmod wasm_clock;\n")
(p/'upstream/src/wasm_clock.rs').write_bytes((p/'adapter/wasm_clock.rs').read_bytes())
PY
rustup toolchain install "$TOOLCHAIN" --profile minimal
rustup target add wasm32-unknown-unknown --toolchain "$TOOLCHAIN"
(cd "$WORK/adapter" && cargo +"$TOOLCHAIN" build --release --offline --target wasm32-unknown-unknown)
install -m 0644 "$WORK/adapter/target/wasm32-unknown-unknown/release/rdclassic_analyzer.wasm" "$ROOT/js/vendor/rd-classic.wasm"
cp "$WORK/upstream/LICENSE" "$ROOT/js/vendor/rd-classic-LICENSE.txt"
