---
title: Architecture
description: "The CLI and bindings share one resolved WIT world and one contract for core symbols and signatures."
---

The CLI and bindings share one resolved WIT world and one contract for core symbols and signatures.

## Read the source in build order

| Source | Responsibility |
| --- | --- |
| [bin/apheresis.js](https://github.com/dass-blood/apheresis/blob/main/bin/apheresis.js) and [src/cli.js](https://github.com/dass-blood/apheresis/blob/main/src/cli.js) | Parse arguments, select the world, run Blood, write outputs and route diagnostics |
| [src/wit/lexer.js](https://github.com/dass-blood/apheresis/blob/main/src/wit/lexer.js) and [parser.js](https://github.com/dass-blood/apheresis/blob/main/src/wit/parser.js) | Capture syntax and source offsets one file at a time |
| [src/wit/resolve.js](https://github.com/dass-blood/apheresis/blob/main/src/wit/resolve.js) | Load packages, resolve names, expand aliases and identify unsupported functions |
| [src/abi.js](https://github.com/dass-blood/apheresis/blob/main/src/abi.js) | Calculate alignment, sizes, offsets, flat values and signatures |
| [src/names.js](https://github.com/dass-blood/apheresis/blob/main/src/names.js) and [link.js](https://github.com/dass-blood/apheresis/blob/main/src/link.js) | Pair C symbols with component names and signatures |
| [src/codegen.js](https://github.com/dass-blood/apheresis/blob/main/src/codegen.js) | Emit Blood types, services, conversion helpers and exports |
| [src/linker.js](https://github.com/dass-blood/apheresis/blob/main/src/linker.js) | Select the wrapper that permits unresolved imports |
| [src/wasm.js](https://github.com/dass-blood/apheresis/blob/main/src/wasm.js) and [componentize.js](https://github.com/dass-blood/apheresis/blob/main/src/componentize.js) | Read and rewrite core Wasm, check the contract, encode and transpile |

## Follow the interfaces

[The package entry point](https://github.com/dass-blood/apheresis/blob/main/src/index.js) exports the functions below. `build` orchestrates the compiler in the CLI.

### loadWit and loadWitSource

`loadWit(path)` reads a file or directory. `loadWitSource(text, file)` parses supplied text with `<wit>` as the default filename. Call `.world(name)` on the resolver to select a world.

### generate

`generate(world, { namespace, guest, banner })` returns `{ code, warnings, layers }`. Defaults are `bindings`, `guest` and an empty banner. Keep memory layout in `abi.js`. The generated `load` and `lift` helpers consume incoming buffers. `store` and `lower` track outgoing allocations in a chain.

### linkTable and relink

`linkTable(world)` returns maps keyed by core symbol for imports and exports. `relink(bytes, world)` checks the module and returns its rewritten bytes. Both the bindings and the encoder must agree on each signature.

### componentize

Await `componentize(bytes, { world, witPath })` with the original WIT path. It calls `relink` before embedding metadata and returns component bytes. Windows paths go through `toolPath` for wasm-tools.

### toJs

Await `toJs(component, { name, map, instantiation })` with the component bytes and output basename. The default map is empty. The result maps relative filenames to bytes. The CLI writes these under `--js`.

Use `WitError` for positioned syntax or resolution errors and `ApheresisError` for other user errors. See [how the tests exercise each stage](../tests/).
