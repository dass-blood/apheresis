---
title: WIT to Blood bindings
description: "A world describes both sides of the component. Imports become Host services that Blood calls. Exports become Guest services your layers implement."
---

A world describes both sides of the component. Imports become Host services that Blood calls. Exports become Guest services your layers implement.

## Read the world

The [inventory world](https://github.com/dass-blood/apheresis/blob/main/examples/inventory/wit/inventory.wit) imports three interfaces and exports an interface and a standalone function.

```text
world inventory {
    import log;
    import wasi:clocks/wall-clock@0.2.8;
    import wasi:random/random@0.2.8;

    export stock;
    /// Seconds since the Unix epoch, as the component sees them.
    export now: func() -> u64;
}
```

Pass `wit` as a directory. Its root files form one package. Each file or directory under `deps/` supplies a dependency. The resolver follows `use` and `include`, expands aliases and selects the only world unless you pass `--world`.

## Follow an import

The WIT logger declares `write: func(level: level, message: string);`. In [bindings.blood](https://github.com/dass-blood/apheresis/blob/main/examples/inventory/src/bindings.blood), the interface gets the namespace `bindings.log` and this service.

```text
pub service Host {
    fn write(level: Level, message: str);
}
```

The generated `Host.Wit` layer implements the call through a foreign symbol. The hand-written `guest.Stock` layer declares `needs { bindings.log.Host, bindings.random.Host }`. Native tests can provide fake layers for those services.

An interface that the world or another interface only takes types from with `use` is an import too, unless the world exports it. Its functions get a `Host` service like any other. wasm-tools applies the same rule when it encodes the component.

## Follow an export

The WIT signature `summarize: func(items: list<item>) -> summary;` becomes `fn summarize(items: [Item]) -> Summary;` in `bindings.stock.Guest`. The input is a slice. A list stored in an item, such as `tags`, is a `Vec<str>`.

| WIT in inventory | Blood spelling | Meaning |
| --- | --- | --- |
| `record item` | `struct Item` | Named fields, including `unit_price: u64` |
| `flags handling` | `struct Handling` | Boolean fields default to false |
| `option<string>` | `Option<str>` | The item may have no location |
| `variant order-error` | `enum OrderError` | Each case can carry a different payload |
| `result<receipt, order-error>` | `Result<Receipt, OrderError>` | The caller gets a receipt or a reason for failure |

A bare function sits in the root namespace. The implementation of `now` delegates to an imported clock.

```text
pub layer World: bindings.Guest needs { bindings.wall_clock.Host } {
    fn now() -> u64 { bindings.wall_clock.Host.now().seconds }
}
```

See [all type mappings](../../reference/types/) or [trace an export through the linker](../componentization/).
