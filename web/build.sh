#!/bin/sh
# Build the WASM module and copy it next to the viewer. Needs the rustup toolchain with the
# wasm32-unknown-unknown target (Homebrew's `rust` formula has no WASM std):
#   brew install rustup && rustup toolchain install 1.92.0 --profile minimal --target wasm32-unknown-unknown
set -e
cd "$(dirname "$0")"
export PATH="/opt/homebrew/opt/rustup/bin:$PATH" RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.92.0}"
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/fillcore_web.wasm www/fillcore.wasm
ls -l www/fillcore.wasm
