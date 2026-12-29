import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))

export function exec(command, args, cwd = ROOT, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, output }))
  })
}

/** Run a command that has to succeed. */
export async function ok(command, args, cwd) {
  const { code, output } = await exec(command, args, cwd)
  if (code !== 0) throw new Error(`${command} ${args.join(' ')} exited ${code}\n${output}`)
  return output
}

export const apheresis = (args, cwd) => exec(process.execPath, [join(ROOT, 'bin/apheresis.js'), ...args], cwd)

export async function apheresisOk(args, cwd) {
  const { code, output } = await apheresis(args, cwd)
  if (code !== 0) throw new Error(`apheresis ${args.join(' ')} exited ${code}\n${output}`)
  return output
}

export async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'apheresis-test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}
