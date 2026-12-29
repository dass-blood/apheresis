---
title: Write and test a Blood guest
description: "Implement each Guest service in a layer and use fake Host layers to test the logic natively."
---

Implement each Guest service in a layer and use fake Host layers to test the logic natively.

## Refresh the services

Start in `examples/inventory` in a [source checkout](../../installation/). Install Blood 0.0.25 and the native test toolchain before testing. The next command replaces `src/bindings.blood`. Keep hand-written logic in `src/inventory.blood`.

```sh
node ../../bin/apheresis.js bindgen wit -o src/bindings.blood
```

Expected stderr

```text
wrote src/bindings.blood
  implement: pub layer guest.World: bindings.Guest
  implement: pub layer guest.Stock: bindings.stock.Guest
```

## Implement the exports

In namespace `guest`, `World` handles `now`. The stock layer in [inventory.blood](https://github.com/dass-blood/apheresis/blob/main/examples/inventory/src/inventory.blood) begins as follows. The remaining methods and closing brace are omitted.

```text
pub layer Stock: bindings.stock.Guest needs { bindings.log.Host, bindings.random.Host } {
    fn summarize(items: [bindings.stock.Item]) -> bindings.stock.Summary { inventory.summarize(items) }
```

Implement `find`, `place_order` and `parse_csv` too. Keep the service signatures intact. The implementation delegates to functions in namespace `inventory` so tests can call them directly.

## Replace imports in tests

[The native tests](https://github.com/dass-blood/apheresis/blob/main/examples/inventory/src/inventory_tests.blood) supply an empty logger and a deterministic source of order IDs.

```text
layer QuietLog: bindings.log.Host { fn write(level: bindings.log.Level, message: str) {} }

layer FixedRandom: bindings.random.Host {
    fn get_random_bytes(len: u64) -> Vec<u8> { Vec.filled(len, 7) }
    fn get_random_u64() -> u64 { 42 }
}
```

The first test uses `provide { QuietLog, FixedRandom }` and expects `order-42`. Other tests check a shortage and a malformed CSV row. Run them in the example directory.

```sh
blood test
```

Expected result with Blood 0.0.25

```text
ok listed=0 picked=3 executed=3 passed=3 failed=0 skipped=0 refused=0
```

This exercises the logic without Wasm. Next, [build the component](../../quickstart/#build-the-component) from the repository root to verify the ABI and host calls.
