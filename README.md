<p align="center">
  <img src="https://raw.githubusercontent.com/dass-blood/apheresis/main/assets/banner.png" alt="apheresis: build WebAssembly components from Blood" width="100%">
</p>

<p align="center">
  <a href="https://github.com/dass-blood/apheresis/actions/workflows/ci.yml"><img src="https://github.com/dass-blood/apheresis/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://dass-blood.github.io/apheresis/"><img src="https://img.shields.io/badge/docs-dass--blood.github.io-2dd4a7" alt="Docs"></a>
  <a href="https://www.npmjs.com/package/@dass-blood/apheresis"><img src="https://img.shields.io/npm/v/@dass-blood/apheresis" alt="npm version"></a>
  <a href="https://github.com/dass-blood/apheresis/releases/latest"><img src="https://img.shields.io/github/v/release/dass-blood/apheresis?display_name=tag" alt="Latest release"></a>
  <a href="https://github.com/dass-blood/apheresis/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <a href="https://github.com/dass-blood/apheresis/blob/main/package.json"><img src="https://img.shields.io/badge/node-20%2B-5fa04e" alt="Node 20+"></a>
  <a href="https://github.com/anomalyco/blood/releases/tag/v0.0.25"><img src="https://img.shields.io/badge/blood-0.0.25-b91c1c" alt="Blood 0.0.25"></a>
</p>

# <img src="https://raw.githubusercontent.com/dass-blood/apheresis/main/assets/icon.png" width="36" height="36" align="absmiddle" alt=""> apheresis

WIT bindings and WASI 0.2 components for [Blood](https://github.com/anomalyco/blood).

Blood compiles to core wasm. To call it with strings, records and results you
need the Component Model on top, and Blood doesn't do that part yet: in 0.0.25,
`--target wasm32-wasip2` gives you the same core module as `wasm32-wasip1`
([blood#2743](https://github.com/anomalyco/blood/issues/2743)). apheresis fills
the gap from outside the compiler:

- `bindgen` reads a WIT world and writes the Blood types, services and
  Canonical ABI code for it.
- `componentize` turns the compiled module into a component, and can also write
  an ES module with TypeScript types for it.

Version 0.1, tested with Blood 0.0.25 on Linux (x64, arm64), macOS (arm64) and
Windows (x64). Blood is pre-alpha and breaks things between releases, so expect to
need a matching apheresis.

## Install

In a Node project, with Node 20.19+ or 22.12+:

```sh
npm install -D @dass-blood/apheresis
npx apheresis --version
```

Homebrew (macOS and Linux) and Scoop (Windows) install the command for every
project. These come with their own Node:

```sh
brew install dass-blood/tap/apheresis
```

```powershell
scoop bucket add dass-blood https://github.com/dass-blood/scoop-bucket
scoop install apheresis
```

`apheresis build` also needs `blood`, Clang and `wasm-ld` (part of LLD) on your
PATH. `bindgen` and `componentize` don't, so they work on platforms Blood has no
builds for, such as Intel Macs and Windows on ARM.

[Releases](https://github.com/dass-blood/apheresis/releases) have the same archives
that Homebrew and Scoop use, for x64 and arm64 on Linux (glibc), macOS and
Windows. Unpack one and put its `bin` folder on your PATH.

For a coding agent, `npx skills add dass-blood/apheresis` installs
[`skills/apheresis/SKILL.md`](https://github.com/dass-blood/apheresis/blob/main/skills/apheresis/SKILL.md), a one-page reference
for the workflow, the type mapping and the limits.

## Use

Start from a world:

```wit
package example:greeter@0.1.0;

interface greet {
    record person { name: string, age: option<u32> }
    hello: func(who: person) -> result<string, string>;
}

world greeter {
    import log: func(line: string);
    export greet;
}
```

Write the bindings:

```sh
npx apheresis bindgen greeter.wit -o src/bindings.blood
```

An imported interface or function becomes a `Host` service, and so does an
interface that the world only takes types from with `use`. An exported one
becomes a `Guest` service, and you write the layer for it. `bindgen` prints the
names it expects.

```blood
namespace guest

pub layer Greet: bindings.greet.Guest needs { bindings.Host } {
    fn hello(who: bindings.greet.Person) -> Result<str, str> {
        if who.name.len() == 0 { return .Err("no name") }
        bindings.Host.log("greeting ${who.name}")
        .Ok("hello, ${who.name}")
    }
}
```

The generated code calls C symbols, so list them in `package.blood`:

```blood
Package {
    name: "greeter"
    ffi: Ffi { symbols: ["wit_*", "cabi_realloc", "malloc", "realloc", "free", "memcpy"] }
}
```

Build it, and write the JavaScript next to it:

```sh
npx apheresis build --wit greeter.wit -o dist/greeter.wasm --js dist --map log=../log.js
```

```js
import { greet } from './dist/greeter.js'

greet.hello({ name: 'Ada' })  // 'hello, Ada'
greet.hello({ name: '' })     // throws 'no name'
```

`log.js` has a default export here, because `log` is a bare function. For an
imported interface, export its functions by name. WASI imports resolve to
`@bytecodealliance/preview2-shim`, which your project has to have installed.

[`examples/inventory`](examples/inventory) is a complete package with records,
flags, variants, a host logger, `wasi:random` and `wasi:clocks`:

```sh
cd examples/inventory
npx apheresis build --wit wit -o dist/inventory.wasm --js dist \
  --map example:inventory/log@0.1.0=../log.js
node main.js
```

### Testing the guest

Imports are plain services, so `blood test` runs natively with fake layers and
no wasm involved. See
[`inventory_tests.blood`](examples/inventory/src/inventory_tests.blood).

### Without `apheresis build`

`build` runs `blood build`, then `componentize`. It also tells `wasm-ld` to
accept undefined symbols, since imports have no definition until `componentize`
renames them. Set `BLOOD_WASM_LD` to use another `wasm-ld`. To run the steps
yourself, put that flag in the manifest:

```blood
ffi: Ffi { symbols: [..], common: Link { ld_flags: ["--allow-undefined"] } }
```

```sh
blood build greeter --target wasm32-unknown-unknown --emit cdylib -o core.wasm
npx apheresis componentize core.wasm --wit greeter.wit -o greeter.wasm
```

The catch is that `common` flags also go to the native linker, which rejects
this one, so `blood test` stops working for that package.

## Type mapping

| WIT | Blood |
|---|---|
| `u8`..`u64`, `f32`, `f64`, `bool` | the same |
| `s8`..`s64` | `i8`..`i64` |
| `char` | `std.text.Char` |
| `string` | `str` |
| `list<T>` | `Vec<T>`, or `[T]` as a parameter |
| `option<T>`, `result<T, E>` | `Option<T>`, `Result<T, E>`, with `()` for `_` |
| `tuple<A, B>` | `(A, B)` |
| `record` | `struct` |
| `variant`, `enum` | `enum` |
| `flags` | `struct` of `bool` fields that default to `false` |
| `type a = b` | `b`; Blood has no plain aliases |

Names become `snake_case` and `UpperCamelCase`, with `r#` in front of Blood
keywords. A few get underscores at the end because Blood or the bindings need the
name: the types `Host_`, `Guest_`, `Self_` and `String_`, and parameters called
`std` or like the `--namespace`. Each interface gets a namespace under `bindings`, and the types carry
`Eq`, `Show` and, where it applies, `Copy`.

## How it works

Blood only accepts C identifiers in `@export` and puts every foreign import in
the `env` module. The names a component needs, such as
`example:greeter/greet@0.1.0#hello`, can't be written in Blood at all. So the
bindings use `wit_export__example__greeter__greet__0_1_0__hello`, and
`componentize` works out the same table from the WIT, checks every signature
against the module, and renames the imports and exports. If the bindings and
the WIT have drifted apart, you get a list of what doesn't match. The
wasm-tools build inside
[jco](https://github.com/bytecodealliance/jco) then adds the type metadata and
encodes the component. jco also writes the JavaScript.

Values are copied at the boundary in both directions. Lists of numbers and
strings are one `memcpy` each; everything else goes element by element. Incoming
buffers are freed as soon as they're copied, outgoing ones in `cabi_post_*`.

## What doesn't work

- **Resources, streams, futures and `async func`.** An import that uses one is
  skipped with a warning, and the rest of its interface still works. An export
  that uses one is an error, and so is exporting an interface that defines a
  resource. This rules out exporting `wasi:http/incoming-handler`,
  and most of `wasi:filesystem` and `wasi:sockets`.
- **`wasi:cli/command` programs.** apheresis makes library components. A `main`
  that uses `std.sys.Stdio` imports WASI Preview 1, and `componentize` refuses
  it. Follow blood#2743 for that.
- **Tasks that wait.** Blood's wasm32 target has one thread and runs forks
  inline, so a task waiting on a `Channel` for something sent later never
  returns, and neither does the export that started it
  ([blood#1882](https://github.com/anomalyco/blood/issues/1882)).
- **Catching traps.** A Blood trap, such as an integer overflow, reaches
  JavaScript as an exception, and the instance can't be used afterwards. Return
  a `result` for anything the caller should handle.
- Fixed-length lists, `map` and `error-context`.
- `@unstable` WIT items are always left out.

I've only run the JavaScript output in Node. It should bundle with Vite, but
there's no test for that.

## Development

```sh
npm install
npm run test:unit  # without Blood
npm test           # everything
```

The full suite builds four components:

- `roundtrip` sends every supported type through Blood and back, with jco
  encoding and decoding on the other side, and checks that memory doesn't grow.
- `inventory` is the example. Its `.d.ts` files go through `tsc`.
- `names` uses WIT names that Blood reserves or that clash once translated.
- `wasi` imports real WASI interfaces that are only partly supported.

Core signatures are also compared with the ones wasm-tools computes for the
same WIT.

[CONTRIBUTING.md](CONTRIBUTING.md) explains how the code is laid out and how to
add a type. Report security problems as described in [SECURITY.md](SECURITY.md).

## License

MIT
