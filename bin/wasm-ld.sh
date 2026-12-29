#!/bin/sh
# `apheresis build` points BLOOD_WASM_LD here. Component imports stay undefined
# until componentize renames them, and asking for that through `ld_flags` in
# package.blood would also reach the native linker and break `blood test`.
exec "$APHERESIS_WASM_LD" --allow-undefined "$@"
