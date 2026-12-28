#!/usr/bin/env node
// `apheresis build` points BLOOD_WASM_LD here. Component imports stay undefined
// until componentize renames them, and asking for that through `ld_flags` in
// package.blood would also reach the native linker and break `blood test`.
import { spawnSync } from 'node:child_process'

const { status, error } = spawnSync(process.env.APHERESIS_WASM_LD ?? 'wasm-ld', ['--allow-undefined', ...process.argv.slice(2)], { stdio: 'inherit' })
if (error) console.error(`wasm-ld: ${error.message}`)
process.exitCode = status ?? 1
