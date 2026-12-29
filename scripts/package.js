// Builds dist/apheresis-<version>-<target>.tar.gz (.zip on Windows): the npm
// package, its production dependencies, the Node.js running this script and a
// launcher. jco has native modules, so every target is built on itself.
//
//   npm run package -- linux-x86_64
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ROOT, npm, tar } from './tools.js'
import { VERSION } from '../src/version.js'

const SH = `#!/bin/sh
# Runs apheresis with the Node.js next to it. Follows symlinks, so this file can
# be linked from a folder on PATH.
self=$0
while [ -L "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname "$self")/$link ;;
  esac
done
root=$(cd "$(dirname "$self")/.." && pwd) || exit 1
exec "$root/node/node" "$root/lib/bin/apheresis.js" "$@"
`
const CMD = '@"%~dp0..\\node\\node.exe" "%~dp0..\\lib\\bin\\apheresis.js" %*\r\n'

const windows = process.platform === 'win32'
const os = { linux: 'linux', darwin: 'macos', win32: 'windows' }[process.platform]
const cpu = { x64: 'x86_64', arm64: 'arm64' }[process.arch]
const target = `${os}-${cpu}`
const wanted = process.argv[2] ?? target
if (wanted !== target) {
  console.error(`error: this is ${target}; build ${wanted} on ${wanted}`)
  process.exit(1)
}

const name = `apheresis-${VERSION}-${target}`
const out = join(ROOT, 'dist')
const tmp = mkdtempSync(join(tmpdir(), 'apheresis-package-'))
try {
  const top = join(tmp, name)
  for (const dir of ['bin', 'node', 'lib']) mkdirSync(join(top, dir), { recursive: true })

  // Exactly what npm would publish, installed from our lockfile.
  const [{ filename }] = JSON.parse(npm(['pack', '--json', '--pack-destination', tmp], ROOT))
  tar(['-xzf', filename], tmp)
  cpSync(join(tmp, 'package'), join(top, 'lib'), { recursive: true })
  copyFileSync(join(ROOT, 'package-lock.json'), join(top, 'lib/package-lock.json'))
  npm(['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], join(top, 'lib'))

  const node = join(top, 'node', windows ? 'node.exe' : 'node')
  copyFileSync(process.execPath, node)
  chmodSync(node, 0o755)
  const license = [dirname(process.execPath), join(dirname(process.execPath), '..')].map((d) => join(d, 'LICENSE')).find(existsSync)
  if (!license) throw new Error(`no LICENSE next to ${process.execPath}; use a Node.js from nodejs.org`)
  copyFileSync(license, join(top, 'node/LICENSE'))

  if (windows) writeFileSync(join(top, 'bin/apheresis.cmd'), CMD)
  else writeFileSync(join(top, 'bin/apheresis'), SH, { mode: 0o755 })
  for (const file of ['README.md', 'LICENSE']) copyFileSync(join(ROOT, file), join(top, file))

  mkdirSync(out, { recursive: true })
  const archive = join(out, `${name}.${windows ? 'zip' : 'tar.gz'}`)
  rmSync(archive, { force: true })
  tar([windows ? '-acf' : '-czf', archive, name], tmp)
  console.log(archive)
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
