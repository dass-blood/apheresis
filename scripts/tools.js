import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Run the npm that started this script. Going through npm-cli.js avoids npm.cmd on Windows. */
export function npm(args, cwd) {
  const cli = process.env.npm_execpath
  if (!cli) throw new Error('start this script with `npm run`')
  return execFileSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}

/** Windows ships bsdtar, which also does zip. Git's GNU tar may come first on PATH there. */
export function tar(args, cwd) {
  const command = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32/tar.exe') : 'tar'
  execFileSync(command, args, { cwd, stdio: 'inherit' })
}
