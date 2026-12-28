#!/usr/bin/env node
import { main } from '../src/cli.js'

main(process.argv.slice(2)).catch((e) => {
  const expected = e.name === 'ApheresisError' || e.name === 'WitError' || e.code === 'ENOENT'
  console.error(`error: ${expected ? e.message : e.stack}`)
  process.exitCode = 1
})
