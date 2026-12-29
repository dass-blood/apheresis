---
title: Why apheresis exists
description: "Apheresis lets a host call Blood functions with records, lists and results through a WASI 0.2 component."
---

Apheresis lets a host call Blood functions with records, lists and results through a WASI 0.2 component.

Blood 0.0.25 compiles to core WebAssembly. Its `wasm32-wasip2` target still produces the same core module as `wasm32-wasip1` ([Blood issue 2743](https://github.com/anomalyco/blood/issues/2743)). A core signature such as `(i32, i32) -> i32` tells a caller little about a list of items or the summary it gets back.

## Start with the contract

A WebAssembly Interface Types (WIT) world names the functions a component needs and provides. In [inventory.wit](https://github.com/dass-blood/apheresis/blob/main/examples/inventory/wit/inventory.wit), the host supplies a logger, a clock and random numbers. Blood supplies the stock operations and a function called `now`.

| Step | What you provide | What changes |
| --- | --- | --- |
| `bindgen` | A WIT file or package directory | One Blood source file gains services, types and memory conversions. |
| Implement the guest | Layers for the exported services | Your Blood package gains the business logic. |
| `build` | The package and the same WIT | Blood links a temporary core module. Apheresis checks its signatures and writes a component. |
| Add `--js` | A directory and import mappings | jco writes an ES module, core Wasm and TypeScript declarations. |

If you already have the linked core module, use [componentize](../reference/cli/#componentize). It skips compilation. Neither path writes your guest logic.

## Choose a first task

- [Build inventory](../quickstart/) to call a real export from Node.
- [Inspect the type mapping](../reference/types/) before designing an interface.
- [Check the limits](../compatibility/limitations/) before choosing a WASI world. Apheresis builds synchronous library components.
