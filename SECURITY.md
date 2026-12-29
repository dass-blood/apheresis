# Security

apheresis is pre-1.0. Only the latest release gets fixes.

## Reporting

Use [Report a vulnerability](https://github.com/dass-blood/apheresis/security/advisories/new).
If GitHub doesn't offer you that form, open an issue that only asks for a private
contact, and leave the details out.

Send the WIT, the module or component if you can share it, the versions of
apheresis and Blood, and what an attacker gains.

## What counts

- Generated bindings that read or write outside a buffer, free one twice, or
  hand one call's memory to another.
- A `.wit` file or core module that makes apheresis run code or write anywhere
  other than the output paths you gave it.
- `componentize` accepting a module whose signatures don't match the world.
- A release archive that doesn't match `SHA256SUMS.txt`.

Bugs in the Blood compiler go to [Blood](https://github.com/anomalyco/blood/security),
bugs in the component encoder or the generated JavaScript to
[jco](https://github.com/bytecodealliance/jco/security). If you can't tell which
one it is, report it here.

`apheresis build` runs `blood build` on the package you point it at, and running
a component runs its code. Neither is a sandbox for a package you don't trust.
