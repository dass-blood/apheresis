#!/bin/sh
# `apheresis build` points BLOOD_WASM_LD here. Component imports stay undefined
# until componentize renames them, and asking for that through `ld_flags` in
# package.blood would also reach the native linker and break `blood test`.
if [ "$(command -v "$APHERESIS_WASM_LD")" -ef "$0" ]; then
  echo "wasm-ld.sh: APHERESIS_WASM_LD points back at this script; set BLOOD_WASM_LD to the real wasm-ld" >&2
  exit 127
fi
exec "$APHERESIS_WASM_LD" --allow-undefined "$@"
