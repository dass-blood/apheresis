---
title: Current limitations
description: "Apheresis 0.1.1 targets synchronous library components. Check both the WIT surface and the guest’s runtime behavior before committing to a world."
---

Apheresis 0.1.1 targets synchronous library components. Check both the WIT surface and the guest’s runtime behavior before committing to a world.

## Binding limits on 29 December 2026

- Resources and handles, futures, streams, `async func`, fixed-length lists, `map` and `error-context` lack bindings. The [resolver](https://github.com/dass-blood/apheresis/blob/main/src/wit/resolve.js) checks nested types too.
- An affected import function is skipped with a warning. Other supported functions in its interface can still work. A skipped resource is listed with its constructor and methods. An affected export fails binding, and so does exporting an interface that defines a resource. This excludes exporting `wasi:http/incoming-handler` and limits filesystem and socket interfaces.
- A flags definition with more than 32 members fails resolution. Items marked `@unstable` are left out.
- `--instantiation async` controls JS module loading. It does not add support for asynchronous WIT functions.

## Runtime boundaries

| Symptom or goal | Constraint and action |
| --- | --- |
| Run a `wasi:cli/command` program | A `main` using `std.sys.Stdio` can import Preview 1. The encoder rejects these modules. Expose a library function and supply I/O through an imported service. |
| Wait for a fork to send on a channel | Blood wasm32 runs forks inline on one thread. Waiting for a later send can block the export indefinitely. See [Blood issue 1882](https://github.com/anomalyco/blood/issues/1882). |
| Continue after a trap | A trap reaches JavaScript as an exception and leaves the instance unusable. Return a WIT `result` for recoverable failures. |
| Share buffers without copying | The bindings copy across the boundary in both directions. See [memory ownership](../../concepts/componentization/#trace-the-canonical-abi). |

The [project’s test scope](https://github.com/dass-blood/apheresis#what-doesnt-work) covers JavaScript in Node. Browser bundling, Vite, Wasmtime and Spin are unverified. Compare your [runtime’s required world](../../guides/runtimes/) with the component first.
