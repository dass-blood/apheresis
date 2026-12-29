---
title: WIT type mapping
description: "Use the Blood column for guest signatures and the TypeScript column for values crossing the jco host boundary."
---

Use the Blood column for guest signatures and the TypeScript column for values crossing the jco host boundary.

The tables follow [codegen.js](https://github.com/dass-blood/apheresis/blob/main/src/codegen.js), the [roundtrip world](https://github.com/dass-blood/apheresis/blob/main/tests/roundtrip/wit/roundtrip.wit) and [tested values](https://github.com/dass-blood/apheresis/blob/main/tests/roundtrip.test.js).

## Scalar values

| WIT | Blood | TypeScript | TypeScript list |
| --- | --- | --- | --- |
| `bool` | `bool` | `boolean` | `Array<boolean>` |
| `u8` | `u8` | `number` | `Uint8Array` |
| `s8` | `i8` | `number` | `Int8Array` |
| `u16` | `u16` | `number` | `Uint16Array` |
| `s16` | `i16` | `number` | `Int16Array` |
| `u32` | `u32` | `number` | `Uint32Array` |
| `s32` | `i32` | `number` | `Int32Array` |
| `u64` | `u64` | `bigint` | `BigUint64Array` |
| `s64` | `i64` | `bigint` | `BigInt64Array` |
| `f32` | `f32` | `number` | `Float32Array` |
| `f64` | `f64` | `number` | `Float64Array` |
| `char` | `std.text.Char` | `string` for one scalar | `Array<string>` |
| `string` | `str` | `string` | `Array<string>` |

## Compound values

| WIT | Blood | TypeScript |
| --- | --- | --- |
| `list<T>` | `[T]` for a direct parameter, otherwise `Vec<T>` | Numeric typed array above, otherwise `Array<T>` |
| `tuple<A, B>` | `(A, B)` | `[A, B]` |
| `tuple<A>` | `(A,)` | `[A]` |
| `option<T>` | `Option<T>` | `T` or `undefined` for a simple option. A record field can be optional. |
| `result<T, E>` | `Result<T, E>` | Tagged `Result<T, E>` as data. A function returns `T` or throws `E`. |
| Missing result payload | `()` | `void` in the declaration, `undefined` at runtime |
| `record` | `struct` | Interface with named fields |
| `enum` | `enum` | Union of string literals |
| `variant` | `enum` with payloads | Union of objects with `tag` and, for payload cases, `val` |
| `flags` | `struct` of `bool` fields defaulting to `false` | Optional boolean properties |
| `type a = b` | Underlying type `b` | Same value shape as `b` |

Nested options need to distinguish outer absence from an absent inner value. The roundtrip declaration for `option<option<u32>>` uses `Option<number | undefined>`. These are the helper shapes in the emitted declarations.

```ts
export type Option<T> = { tag: 'none' } | { tag: 'some', val: T };
export type Result<T, E> = { tag: 'ok', val: T } | { tag: 'err', val: E };
```

## Names

`unit-price` becomes `unit_price` in Blood and `unitPrice` in TypeScript. Blood types use UpperCamelCase and reserved identifiers get `r#`. Types that would be called `Host`, `Guest`, `Self` or `String` gain a trailing underscore, as does a `self` case. A parameter named `std` or like the root of `--namespace` gains two. Types derive `Eq`, `Show` and, where applicable, `Copy`.

## Unsupported forms

Resources, streams, futures, `async func`, fixed-length lists, `map` and `error-context` cannot cross the binding. Imports that depend on these are skipped with a warning and exports fail. More than 32 flags is a resolution error. `@unstable` items are omitted. See [limitations](../../compatibility/limitations/) and [binding examples](../../concepts/bindings/).
