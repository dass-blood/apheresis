// Real WASI interfaces that are only partly bindable: functions using resources
// are skipped and the others still have to link and run.
import assert from 'node:assert/strict'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { before, test } from 'node:test'
import { WASIShim } from '@bytecodealliance/preview2-shim/instantiation'
import { ROOT, apheresisOk, tempDir } from './helpers.js'

const WIT = `package test:wasi;

world probe {
    import wasi:clocks/monotonic-clock@0.2.8;
    import wasi:cli/environment@0.2.8;
    import wasi:http/types@0.2.8;

    export elapsed: func() -> u64;
    export variable: func(name: string) -> option<string>;
    export add: func(a: u32, b: u32) -> u32;
}
`
const GUEST = `namespace guest

pub layer World: bindings.Guest needs { bindings.monotonic_clock.Host, bindings.environment.Host } {
    fn elapsed() -> u64 {
        let start = bindings.monotonic_clock.Host.now()
        bindings.monotonic_clock.Host.now() - start
    }
    fn variable(name: str) -> Option<str> {
        for (key, value) in bindings.environment.Host.get_environment() {
            if key == name { return .Some(value.clone()) }
        }
        .None
    }
    fn add(a: u32, b: u32) -> u32 { a + b }
}
`
let load, warnings

before(async (t) => {
  const dir = await tempDir(t)
  const http = join(ROOT, 'tests/fixtures/wasi-http')
  await mkdir(join(dir, 'src'))
  await cp(join(http, 'deps'), join(dir, 'wit/deps'), { recursive: true })
  await mkdir(join(dir, 'wit/deps/http'))
  for (const f of ['types', 'handler', 'proxy']) await cp(join(http, `${f}.wit`), join(dir, `wit/deps/http/${f}.wit`))
  await writeFile(join(dir, 'wit/probe.wit'), WIT)
  await writeFile(join(dir, 'src/guest.blood'), GUEST)
  await writeFile(join(dir, 'package.blood'), 'Package { name: "probe", ffi: Ffi { symbols: ["wit_*", "cabi_realloc", "malloc", "realloc", "free", "memcpy"] } }\n')
  warnings = await apheresisOk(['bindgen', 'wit', '-o', 'src/bindings.blood'], dir)
  await apheresisOk(['build', '--wit', 'wit', '-o', 'probe.wasm', '--js', 'js', '--instantiation', 'async'], dir)
  const { instantiate } = await import(pathToFileURL(join(dir, 'js/probe.js')))
  load = async () => instantiate(async (path) => WebAssembly.compile(await readFile(join(dir, 'js', path))), new WASIShim({ sandbox: { env: { CITY: 'Sfax', NOTE: 'ça va' } } }).getImportObject())
})

test('functions without resources work, the others are reported', async () => {
  const probe = await load()
  assert.equal(probe.variable('NOTE'), 'ça va')
  assert.equal(probe.variable('OTHER'), undefined)
  assert.equal(typeof probe.elapsed(), 'bigint')
  assert.match(warnings, /skipped import `wasi:clocks\/monotonic-clock@0\.2\.8#subscribe-duration`: it uses resource `pollable`/)
})

test('a trap throws and ends the instance', async () => {
  const probe = await load()
  assert.equal(probe.add(2, 3), 5)
  assert.throws(() => probe.add(4294967295, 1), WebAssembly.RuntimeError)
  assert.throws(() => probe.add(2, 3))
  assert.equal((await load()).add(2, 3), 5)
})
