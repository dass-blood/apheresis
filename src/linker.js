import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ApheresisError } from './errors.js'

const source = (name) => fileURLToPath(new URL(`../bin/${name}`, import.meta.url))

/**
 * Environment that makes `blood build` link through a wrapper adding
 * `--allow-undefined`. `dir` is a scratch folder that outlives the build.
 */
export function linkerEnv(dir) {
  return {
    BLOOD_WASM_LD: process.platform === 'win32' ? compileWrapper(dir) : source('wasm-ld.sh'),
    APHERESIS_WASM_LD: process.env.BLOOD_WASM_LD || 'wasm-ld',
  }
}

function compileWrapper(dir) {
  const windows = process.env.SystemRoot ?? 'C:\\Windows'
  const csc = ['Framework64', 'Framework'].map((f) => join(windows, 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe')).find(existsSync)
  if (!csc) throw new ApheresisError('`apheresis build` needs the .NET Framework 4 compiler (csc.exe) that comes with Windows')
  // Not wasm-ld.exe: Windows looks next to the running program before PATH, so
  // the wrapper would find itself and start over, forever.
  const exe = join(dir, 'apheresis-ld.exe')
  const { status, error, stdout } = spawnSync(csc, ['/nologo', `/out:${exe}`, source('wasm-ld.cs')], { encoding: 'utf8' })
  if (status !== 0) throw new ApheresisError(`csc.exe couldn't compile the linker wrapper: ${error?.message ?? stdout.trim()}`)
  return exe
}
