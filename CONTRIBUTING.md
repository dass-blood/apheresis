# Contributing

Bug reports with a small `.wit` file are the most useful thing you can send. For
anything bigger than a fix, open an issue first so we can agree on the shape of
the generated code.

## Setup

You need Node 20.19+ (or 22.12+). There is no build step.

```sh
git clone https://github.com/dass-blood/apheresis
cd apheresis
npm install
npm run test:unit
```

The full suite also needs [Blood 0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25),
Clang and `wasm-ld` on your PATH:

| | |
|---|---|
| Debian, Ubuntu | `sudo apt install clang lld` |
| macOS | `brew install llvm lld` |
| Windows | `winget install LLVM.LLVM`, and Visual Studio Build Tools for `blood test` |

Clang and `wasm-ld` have to be the same LLVM version. If you have several, choose
with `BLOOD_CC` and `BLOOD_WASM_LD`.

## Tests

| Command | Needs Blood | Covers |
|---|---|---|
| `npm run test:unit` | no | parser, ABI layout, `componentize`, the CLI, a `tsc` check |
| `npm test` | yes | the above, plus `roundtrip`, `inventory`, `names` and `wasi` |
| `npm run smoke` | no | `npm pack`, install in an empty folder, run it |
| `node --test tests/roundtrip.test.js` | yes | one file |

- `tests/wit.test.js`: parsing, name resolution and the position in error messages.
- `tests/abi.test.js`: has wasm-tools make an empty module for a world, then
  compares its imports, exports and signatures with ours.
- `tests/cli.test.js`: feeds small hand-written modules to `componentize`, and wrong options to every command.
- `tests/roundtrip.test.js`: sends values through a Blood guest and back, with
  jco on the other side, and checks that memory doesn't grow.
- `tests/inventory.test.js`: the example, its `.d.ts` files and its native Blood tests.
- `tests/names.test.js`: WIT names that Blood reserves or that clash once translated, and included worlds.
- `tests/wasi.test.js`: real WASI interfaces where only some functions can be bound.

CI runs the unit tests on Linux, macOS and Windows, x64 and arm64. The full
suite runs on the four platforms Blood has builds for.

## Where things are

A build goes through these files in order:

| File | Job |
|---|---|
| `src/wit/lexer.js`, `src/wit/parser.js` | WIT text to a syntax tree. One file at a time, no lookups. |
| `src/wit/resolve.js` | Loads `deps/`, follows `use` and `include`, drops aliases, builds worlds. |
| `src/abi.js` | Canonical ABI sizes, alignment, flattening and core signatures. |
| `src/names.js` | WIT names to Blood identifiers and C symbols. |
| `src/link.js` | The table of C symbol, component name and signature. `bindgen` and `componentize` both depend on it. |
| `src/codegen.js` | Writes the Blood source. |
| `src/linker.js` | Gets `--allow-undefined` to `wasm-ld` during `apheresis build`. |
| `src/wasm.js`, `src/componentize.js` | Check the module, rename its symbols, encode the component, write the JavaScript. |

### Parser and resolver

Put syntax in the parser and meaning in the resolver. Every syntax node keeps
its offset (`at`), so an error can say `file:line:column`. Throw `WitError` for
those and `ApheresisError` for other mistakes by the user. Any other exception
prints a stack trace, because it's a bug here.

Something WIT allows but we can't bind should still parse. `unsupportedType` and
`unsupportedFunc` in `resolve.js` give the reason. An import is then skipped with
a warning, and an export is an error.

### Lifting and lowering

The generated code has four kinds of helper, one per type and direction:

| | from or to memory | from or to flat core values |
|---|---|---|
| into Blood | `load` | `lift` |
| out of Blood | `store` | `lower` |

`load` and `lift` free the buffers they read. `store` and `lower` add what they
allocate to a `Chain`, so it can be freed later. Layout never belongs in
`codegen.js`: ask `abi.js`, which the tests compare with wasm-tools.

To add a type:

1. Parse and resolve it, with a case in `wit.test.js`.
2. Give it a size, an alignment and a flat form in `abi.js`.
3. Handle it in the four helpers, in `ty` and `paramTy`, and in `children` in `resolve.js`.
4. Add an `echo-*` function to both interfaces in
   `tests/roundtrip/wit/roundtrip.wit`, its guest code to `tests/roundtrip/src/guest.blood` and values to `CASES` in
   `roundtrip.test.js`. Include the empty value, the extremes, and a list of it.
5. Update the type table in the README.

If generated code changes, regenerate the example's bindings, which are checked in:

```sh
node bin/apheresis.js bindgen examples/inventory/wit -o examples/inventory/src/bindings.blood
```

### Windows

Turn a path into a URL with `pathToFileURL` before you `import()` it. Pass WIT
paths to wasm-tools through `toolPath`. Blood on Windows won't start scripts or
`.cmd` files, which is why the linker wrapper is a small C# program there.

## Pull requests

- One change per pull request, with a test that fails without it.
- `npm run test:unit` passes. Run `npm test` if you have Blood; CI does either way.
- No new runtime dependency without an issue about it first.
- Match the code around you: no semicolons, single quotes, and comments that say
  why.
- Commit subjects say what changes, like "Refuse modules that import WASI Preview 1".

## Releasing

The npm trusted publisher for `@dass-blood/apheresis` is the GitHub repository
`dass-blood/apheresis`, workflow `release.yml`, environment `npm`. Grant it
publish permission. Keep the environment restricted to version tags. No npm
token is needed.

1. Run `npm version 0.2.0 --no-git-tag-version`, regenerate the example bindings
   as above and update the version in the docs. Commit and push.
2. Run the Release workflow by hand. It builds and tests every archive without
   publishing.
3. `git tag v0.2.0 && git push origin v0.2.0`. The tag has to match `package.json`.

The npm job installs and tests the packed CLI and module before a separate
job publishes those same bytes with provenance. Stable versions use `latest`
and prereleases use `next`. The GitHub release includes that tarball and all
six standalone archives. A rerun verifies the registry integrity if the npm
version is already present.
