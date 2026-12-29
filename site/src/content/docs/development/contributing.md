---
title: Contributing
description: "Open an issue for changes larger than a fix, especially before adding a runtime dependency or changing binding syntax."
---

Open an issue for changes larger than a fix, especially before adding a runtime dependency or changing binding syntax.

## Report a bug

Use [the issue form](https://github.com/dass-blood/apheresis/issues/new/choose). Include a minimal `.wit` file, the command, versions, platform, expected behavior and actual diagnostic. Use [private reporting](../security/) for security problems.

## Make one change

Follow [CONTRIBUTING.md](https://github.com/dass-blood/apheresis/blob/main/CONTRIBUTING.md). Start in a [source checkout](../../installation/#install-from-source), add a test that fails before the fix and keep each pull request focused. Match the surrounding JavaScript with single quotes, no semicolons and comments that explain why.

For a new type, work in this order.

1. Parse the syntax and resolve names separately. Add a case in `tests/wit.test.js`.
2. Define size, alignment and flattening in `src/abi.js`.
3. Update `ty`, `paramTy`, `load`, `lift`, `store` and `lower` in `src/codegen.js`. Teach `children` in `src/wit/resolve.js` how to visit nested types.
4. Extend both interfaces in `tests/roundtrip/wit/roundtrip.wit`, implement the guest in `tests/roundtrip/src/guest.blood` and add `CASES` in `tests/roundtrip.test.js`. Include empty, extreme and list values.
5. Update the README and [type table](../../reference/types/).

## Verify the patch

If the emitted code changed, refresh the checked-in example from the root.

```sh
node bin/apheresis.js bindgen examples/inventory/wit -o examples/inventory/src/bindings.blood
npm run test:unit
```

Run `npm test` with Blood installed. Describe the behavior change in the commit subject and include test results in the pull request.

For documentation changes, use Node 24.24.0 and npm 11.21.3. From the repository root, build and preview under `/apheresis/`.

```sh
cd site
npm ci
npm run build
npm run preview
```

The `overrides` in `site/package.json` give SVGO 4.1.0 patched versions of css-select and css-what. Remove them once SVGO depends on those versions itself.

Check a direct link and search the production preview. See the [test guide](../tests/) for package checks.
