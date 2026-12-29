---
title: Generated files and layout
description: "Keep WIT and guest logic under source control. The inventory example also checks in its Blood bindings and rebuilds dist for each host test."
---

Keep WIT and guest logic under source control. The inventory example also checks in its Blood bindings and rebuilds dist for each host test.

## Inventory inputs

Paths below are relative to [examples/inventory](https://github.com/dass-blood/apheresis/tree/main/examples/inventory).

| Path | Owner and role |
| --- | --- |
| `wit/inventory.wit` | Contract for the world and local interfaces |
| `wit/deps/{clocks,io,random}/` | Dependency packages used during resolution |
| `package.blood` | Package name and foreign symbol permissions |
| `src/bindings.blood` | `bindgen` output. Edit WIT and regenerate this file. |
| `src/inventory.blood` | Hand-written layers and domain functions |
| `src/inventory_tests.blood` | Native tests with fake services |
| `log.js` | Host implementation of the imported logger |
| `main.js` | Node entry point for exercising the component |

## Inventory output

The [quick start](../../quickstart/) writes this tree with the locked dependencies. Names and counts can change with the world, JS options or jco version.

```text
dist/
├── inventory.wasm
├── inventory.core.wasm
├── inventory.js
├── inventory.d.ts
└── interfaces/
    ├── example-inventory-log.d.ts
    ├── example-inventory-stock.d.ts
    ├── exports/
    │   └── example-inventory-stock.d.ts
    ├── wasi-clocks-wall-clock.d.ts
    └── wasi-random-random.d.ts
```

- Give `inventory.wasm` to a component host. This is the file named by `-o`.
- For Node, keep `inventory.js` with its `inventory.core.wasm` sidecar and preserve the relative path to `log.js`. Install the WASI shim in the host project.
- For TypeScript, preserve `inventory.d.ts` and `interfaces/`. The stock file under `exports/` contains `Item`, `Receipt`, `OrderError` and the function signatures.

## Rebuild safely

`build` removes its temporary `core.wasm` after encoding. The JS sidecar is a separate output. The CLI writes named files and does not clear unrelated files from a previous run. Use a fresh output directory when changing the world or `--name`. Recheck the [host import map](../../guides/hosts/) whenever you move that directory.
