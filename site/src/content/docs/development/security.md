---
title: Security and license
description: "Report vulnerabilities privately. Only the latest release receives security fixes."
---

Report vulnerabilities privately. Only the latest release receives security fixes.

## Send a private report

Use [Report a vulnerability](https://github.com/dass-blood/apheresis/security/advisories/new). If the form is unavailable, [open an issue](https://github.com/dass-blood/apheresis/issues/new/choose) asking only for a private contact. Leave the details out.

Include the WIT, a shareable module or component, the apheresis and Blood versions and what an attacker gains. The [security policy](https://github.com/dass-blood/apheresis/blob/main/SECURITY.md) covers buffer errors, duplicate frees, data leaks across calls, unexpected execution or writes, signature mismatches and archive checksum failures.

## Choose the right project

Report compiler defects to [Blood](https://github.com/anomalyco/blood/security) and encoder or JS defects to [jco](https://github.com/bytecodealliance/jco/security). If the source is unclear, report it to apheresis.

`apheresis build` runs Blood against the specified package. A host runs component code. Neither provides a sandbox for untrusted packages.

## License

Apheresis uses the [MIT license](https://github.com/dass-blood/apheresis/blob/main/LICENSE). Keep its copyright and permission notice in copies or substantial portions of the software.

For ordinary bugs and patches, see [Contributing](../contributing/).
