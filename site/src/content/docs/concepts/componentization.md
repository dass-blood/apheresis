---
title: How componentization works
description: "Apheresis checks the linked core module against WIT, restores component names and embeds the type information a WASI 0.2 host needs."
---

Apheresis checks the linked core module against WIT, restores component names and embeds the type information a WASI 0.2 host needs.

## Link the core module

`build` reads the package name in `package.blood`, runs Blood with `--target wasm32-unknown-unknown --emit cdylib` and keeps `core.wasm` in a temporary directory. The inventory manifest allows the foreign symbols used by the bindings.

```text
Package {
    name: "inventory"
    ffi: Ffi { symbols: ["wit_*", "cabi_realloc", "malloc", "realloc", "free", "memcpy"] }
}
```

Imports have no definition at link time. [linker.js](https://github.com/dass-blood/apheresis/blob/main/src/linker.js) sets the child’s `BLOOD_WASM_LD` to a wrapper that adds `--allow-undefined`. It passes the selected linker through `APHERESIS_WASM_LD`, defaulting to `wasm-ld`. Unix uses [a shell script](https://github.com/dass-blood/apheresis/blob/main/bin/wasm-ld.sh). Windows compiles [a C# executable](https://github.com/dass-blood/apheresis/blob/main/bin/wasm-ld.cs) because Blood cannot start a script there. The wrapper keeps this flag away from the native test linker.

## Restore the component names

Blood accepts C identifiers in `@export` and places foreign imports in `env`. Both commands derive the same [link table](https://github.com/dass-blood/apheresis/blob/main/src/link.js) from WIT.

| Core name | Component name |
| --- | --- |
| `wit_export__example__inventory__stock__0_1_0__summarize` | `example:inventory/stock@0.1.0#summarize` |
| `wit_post__example__inventory__stock__0_1_0__summarize` | `cabi_post_example:inventory/stock@0.1.0#summarize` |

[relink](https://github.com/dass-blood/apheresis/blob/main/src/componentize.js) checks present imports and required exports against their core signatures. It also requires a memory called `memory` and a `cabi_realloc` function with the signature `(i32, i32, i32, i32) -> (i32)`. It rejects Preview 1 imports, unknown imports, stale binding exports, modules that already carry a `component-type` section and exports that would end up with the same name. If needed, `__wasm_call_ctors` becomes `_initialize`.

## Trace the Canonical ABI

Lowering converts a language value to core values. Lifting reverses that conversion. For `stock.summarize(items)`, the core signature is `(i32, i32) -> i32`.

1. The host passes a pointer and an element count. A string also uses two slots, with a byte count for UTF-8.
2. `lift_list_stock_item` reads the records, copies the fields and releases incoming buffers. Numbers in a numeric list can move in one `memcpy`. Records require element-by-element conversion.
3. `guest.Stock` computes the summary. `store_stock_summary` writes it into a 40-byte area and tracks allocations in a `Chain`. The export returns the area’s address.
4. After the host reads the result, the post-return function releases the area and its allocations.

The [ABI layout rules](https://github.com/dass-blood/apheresis/blob/main/src/abi.js) allow 16 flat parameters and one flat result. Larger parameter lists travel behind a pointer. For larger results an import receives a final result pointer and returns nothing. An export returns the pointer.

The generated `cabi_realloc` allocates with `malloc` when the old size is zero and resizes with `realloc` otherwise. A zero new size frees the old buffer and returns the alignment value.

## Encode the component

jco’s wasm-tools embeds the selected world, UTF-8 string encoding and the apheresis version. `componentNew` encodes the component. Only then does `--js` transpile it and write the [host files](../../reference/files/). The temporary build directory is removed even on failure, Ctrl-C or SIGTERM.
