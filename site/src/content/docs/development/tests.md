---
title: Unit and roundtrip tests
description: "Run the unit suite without Blood. Install the full toolchain to exercise compiled guests, native tests and memory behavior."
---

Run the unit suite without Blood. Install the full toolchain to exercise compiled guests, native tests and memory behavior.

## Prepare a checkout

Use the [source install](../../installation/#install-from-source) and start in the repository root. There is no separate CLI build step.

```sh
npm run test:unit
```

[WIT tests](https://github.com/dass-blood/apheresis/blob/main/tests/wit.test.js) check parsing, resolution and positions. [ABI tests](https://github.com/dass-blood/apheresis/blob/main/tests/abi.test.js) compare signatures with wasm-tools. [CLI tests](https://github.com/dass-blood/apheresis/blob/main/tests/cli.test.js) exercise small core modules, linker errors and TypeScript declarations.

## Run compiled guests

Add Blood 0.0.25, Clang and matching `wasm-ld` on `PATH`. Windows native tests also require Visual Studio Build Tools.

```sh
npm test
```

| Fixture | What a passing run establishes |
| --- | --- |
| [roundtrip](https://github.com/dass-blood/apheresis/blob/main/tests/roundtrip.test.js) | Values cross between jco and Blood in both directions. Repeated calls check memory growth. |
| [inventory](https://github.com/dass-blood/apheresis/blob/main/tests/inventory.test.js) | Checked-in bindings match, host calls work, `tsc` accepts the expected types and native tests pass. |
| [names](https://github.com/dass-blood/apheresis/blob/main/tests/names.test.js) | Names that Blood reserves or that clash once translated still build, and types from included worlds work. |
| [wasi](https://github.com/dass-blood/apheresis/blob/main/tests/wasi.test.js) | Supported functions remain usable in partially supported WASI interfaces. |

To isolate the boundary tests, run `node --test tests/roundtrip.test.js`. For packaging, `npm run smoke` packs and installs in a fresh directory without requiring Blood.

## Reproduce the CI checks

On a provisioned Blood runner with Node 26, run these steps from the root. Stop on the first failure.

```sh
npm ci
npm test
npm run smoke
```

The [CI workflow](https://github.com/dass-blood/apheresis/blob/main/.github/workflows/ci.yml) separates unit, Blood and package jobs. All commands should exit 0. Before submitting a patch, [check the contribution requirements](../contributing/).
