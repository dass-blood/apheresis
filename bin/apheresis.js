#!/usr/bin/env node
import { main } from '../src/cli.js'

main(process.argv.slice(2)).catch((e) => {
  // Errors with a `syscall` come from the file system: no permission, a folder where a file should be.
  const expected = e.name === 'ApheresisError' || e.name === 'WitError' || typeof e.syscall === 'string'
  console.error(`error: ${expected ? e.message : e.stack}`)
  process.exitCode = 1
})
