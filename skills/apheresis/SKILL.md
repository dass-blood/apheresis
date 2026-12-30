---
name: apheresis
description: Build a WASI 0.2 WebAssembly component from a Blood package and a WIT world, with optional JS and TypeScript bindings. Use when a task has Blood code and a .wit file, calls Blood from JavaScript, or finds that Blood's wasm32-wasip2 target only gives a core module.
---

# apheresis

Generates Blood guest bindings from a WIT world and turns Blood `wasm32` builds into WASI 0.2 WebAssembly components, with optional ES modules and `.d.ts` files via `jco`. Needs Node `^20.19.0 || >=22.12.0`. `apheresis build` also needs `blood`, `clang` (`BLOOD_CC`) and `wasm-ld` (`BLOOD_WASM_LD`), plus `.NET Framework 4 csc.exe` on Windows. Tested with Blood 0.0.25.

## Install

Install the scoped npm package in your project to use the local `apheresis` command.

```sh
npm install -D @dass-blood/apheresis
```

Or install it for the whole machine, with Node included. The command is then `apheresis`, without `npx`.

```sh
brew install dass-blood/tap/apheresis  # macOS, Linux
```

```powershell
scoop bucket add dass-blood https://github.com/dass-blood/scoop-bucket
scoop install apheresis
```

Release archives are at `https://github.com/dass-blood/apheresis/releases`. Unpack one and put its `bin` folder on `PATH`.

## Workflow

Start from a WIT world (here `wit/greeter.wit`):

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

1. Generate Blood bindings. Pass the `wit` directory (not a single `.wit` file) whenever the world uses `deps/` or sibling files:

```sh
npx apheresis bindgen wit -o src/bindings.blood
```

`bindgen` prints the required guest layer signatures to stderr (for example `guest.Greet: bindings.greet.Guest`). Imported interfaces and functions already get generated `Host.Wit` layers.

2. Implement each exported `Guest` service as a `pub layer` in `namespace guest` (or `--guest`):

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

3. Declare the generated C symbols in `package.blood`:

```blood
Package {
    name: "greeter"
    ffi: Ffi { symbols: ["wit_*", "cabi_realloc", "malloc", "realloc", "free", "memcpy"] }
}
```

Leave `--allow-undefined` out of `common`: those flags also go to the native linker, which rejects it, and `blood test` stops working. `apheresis build` passes it to `wasm-ld` itself.

4. Test the guest natively with fake host layers before building wasm:

```blood
namespace guest

layer Quiet: bindings.Host { fn log(line: str) {} }

test "hello" {
    provide { Quiet, Greet } {
        assert bindings.greet.Guest.hello(bindings.greet.Person { name: "Ada", age: .None }) == .Ok("hello, Ada")
    }
}
```

5. Build the component and optional JS/TS bindings from the package root (`npx apheresis --help` lists all flags):

```sh
npx apheresis build --wit wit -o dist/greeter.wasm --js dist --map log=../log.js
```

Run `apheresis build` from the package root: `PACKAGE_DIR` only sets where `blood` runs, while `--wit`, `-o` and `--js` resolve from the current working directory. `--map` targets resolve relative to the `--js` output directory.

## JavaScript interop and common failures

- Map every non-WASI import with `--map SPEC=TARGET`. Omitting `--map` still exits `0` at build time, then fails in Node on a bare specifier.
- A bare imported function (`import log: func(...)`) maps to a default export in JS. An imported interface maps to named exports. WASI imports resolve to `@bytecodealliance/preview2-shim`, which must be installed in the JS project.
- JS naming and types: WIT names become `camelCase`, `u64`/`s64` become `BigInt`, `option` `none` is `undefined`. A `result` return gives the `ok` value or throws the raw `err` payload directly (not an `Error` instance); a `result` parameter uses `{ tag: 'ok' | 'err', val }`.
- Never edit `src/bindings.blood`. A compiler error like `guest.Greet is not bound` in `bindings.blood` means the layer's namespace or name does not match what `bindgen` printed.
- Re-run `apheresis bindgen` after every `.wit` edit. `componentize` checks core wasm signatures, which catches structural drift but cannot detect same-width swaps such as `s32` vs `u32`.
- Multiple root worlds require `--world NAME`. Bare exports use `guest.World: bindings.Guest`. Exit codes: `0` on success (including warnings), `1` on error.

## Type mapping

| WIT | Blood |
|---|---|
| `s8`..`s64` | `i8`..`i64` |
| `char`, `string` | `std.text.Char`, `str` |
| `list<T>` | `Vec<T>` (`[T]` as a parameter) |
| `option<T>`, `result<T, E>` | `Option<T>`, `Result<T, E>` (`()` for `_`) |
| `tuple<A, B>`, `record` | `(A, B)`, `struct` |
| `variant`, `enum` | `enum` |
| `flags` (up to 32 members) | `struct` of `bool` fields defaulting to `false` |
| `type a = b` | `b` (resolved inline) |

`u8`..`u64`, `f32`, `f64` and `bool` keep their names. Generated types derive `Eq`, `Show` and `Copy` where valid. Copy exact renamed identifiers from `bindings.blood` (Blood keywords get `r#`, colliding type names get one trailing `_` such as `Host_`, and colliding parameter names get two trailing underscores such as `std__` or `bindings__`).

## Limits

- No resources, streams, futures or `async func`: imports that use them are skipped with a warning, and exports fail. Exporting an interface that defines a resource fails even if no function uses it. Exporting `wasi:http/incoming-handler` and most of `wasi:filesystem` and `wasi:sockets` is not supported.
- Fixed-length lists, `map` and `error-context` are unsupported; `@unstable` items are silently omitted.
- Library components only: `componentize` rejects `wasi_snapshot_preview1` imports, so `main` programs using `std.sys.Stdio` cannot be componentized (`blood#2743`).
- Blood's `wasm32` target is single-threaded and runs forks inline: waiting on a `Channel` whose sender cannot run until the caller yields hangs forever (`blood#1882`).
- Traps (such as integer overflow) reach JS as exceptions and poison the instance. Return `Result` for recoverable errors.
- The generated JavaScript has only been tested in Node, not in Vite or browsers.
