import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { before, test } from 'node:test'
import { componentWit } from '@bytecodealliance/jco-transpile/wasm-tools'
import { ROOT, apheresisOk, ok, tempDir } from './helpers.js'

const DIR = join(ROOT, 'examples/inventory')
const LOG = 'example:inventory/log@0.1.0=../log.js'
let stock, now, lines

before(async () => {
  await apheresisOk(['build', '--wit', 'wit', '-o', 'dist/inventory.wasm', '--js', 'dist', '--map', LOG], DIR)
  ;({ stock, now } = await import(pathToFileURL(join(DIR, 'dist/inventory.js'))))
  ;({ lines } = await import(pathToFileURL(join(DIR, 'log.js'))))
})

const items = [
  { sku: 'bolt', name: 'Hex bolt M8', quantity: 100, unitPrice: 25n, tags: ['steel', 'fastener'], handling: {}, location: 'A3' },
  { sku: 'nut', name: 'Hex nut M8', quantity: 0, unitPrice: 10n, tags: ['steel'], handling: {}, location: undefined },
  { sku: 'vial', name: 'Verre fumé', quantity: 4, unitPrice: 1250n, tags: [], handling: { fragile: true }, location: undefined },
]

test('the checked-in bindings match the WIT', async (t) => {
  const fresh = join(await tempDir(t), 'bindings.blood')
  await apheresisOk(['bindgen', join(DIR, 'wit'), '-o', fresh])
  assert.equal(await readFile(join(DIR, 'src/bindings.blood'), 'utf8'), await readFile(fresh, 'utf8'))
})

test('the component describes itself', async () => {
  const wit = await componentWit(await readFile(join(DIR, 'dist/inventory.wasm')))
  assert.match(wit, /import wasi:random\/random@0\.2\.8;/)
  assert.match(wit, /export example:inventory\/stock@0\.1\.0;/)
  assert.match(wit, /export now: func\(\) -> u64;/)
})

test('records, lists and tuples', () => {
  assert.deepEqual(stock.summarize(items), {
    items: 3, units: 104n, value: 7500n, averagePrice: 7500 / 104, tags: [['fastener', 1], ['steel', 2]],
  })
  assert.deepEqual(stock.summarize([]), { items: 0, units: 0n, value: 0n, averagePrice: 0, tags: [] })
})

test('options and flags', () => {
  assert.deepEqual(stock.find(items, 'FUMÉ'), { ...items[2], handling: { fragile: true, refrigerated: false, hazardous: false } })
  assert.equal(stock.find(items, 'bolt').location, 'A3')
  assert.equal(stock.find(items, 'washer'), undefined)
})

test('the ok side of a result, with host calls on the way', () => {
  lines.length = 0
  const { id, total, remaining } = stock.placeOrder(items, [{ sku: 'bolt', quantity: 40 }, { sku: 'vial', quantity: 1 }])
  assert.match(id, /^order-\d+$/)
  assert.equal(total, 2250n)
  assert.deepEqual(remaining, [{ sku: 'bolt', quantity: 60 }, { sku: 'nut', quantity: 0 }, { sku: 'vial', quantity: 3 }])
  assert.deepEqual(lines, [`info: ${id}: 2 lines, total 2250`])
  assert.notEqual(stock.placeOrder(items, [{ sku: 'bolt', quantity: 1 }]).id, id, 'wasi:random gives a new id')
})

const thrown = (fn) => {
  try {
    fn()
  } catch (e) {
    return e
  }
  assert.fail('expected the error side')
}

test('the error side of a result', () => {
  assert.deepEqual(thrown(() => stock.placeOrder(items, [])), { tag: 'empty-order' })
  assert.deepEqual(thrown(() => stock.placeOrder(items, [{ sku: 'gear', quantity: 1 }])), { tag: 'unknown-sku', val: 'gear' })
  assert.deepEqual(thrown(() => stock.placeOrder(items, [{ sku: 'vial', quantity: 5 }])), {
    tag: 'out-of-stock', val: { sku: 'vial', wanted: 5, available: 4 },
  })
})

test('strings in, records or a message out', () => {
  const [nut] = stock.parseCsv('\n nut , Écrou M8 ,80,10\n')
  assert.deepEqual([nut.sku, nut.name, nut.quantity, nut.unitPrice], ['nut', 'Écrou M8', 80, 10n])
  assert.equal(thrown(() => stock.parseCsv('nut,Nut,80,10\nbolt,Bolt,many,25')), 'line 2: bad quantity `many`')
})

test('wasi:clocks', () => {
  assert.ok(Math.abs(Number(now()) - Date.now() / 1000) < 5)
})

test('the example runs', async () => {
  assert.match(await ok(process.execPath, ['main.js'], DIR), /out-of-stock/)
})

test('TypeScript accepts correct calls and rejects wrong ones', async () => {
  // consumer.ts holds its own negative cases, as @ts-expect-error lines.
  await ok(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', join(ROOT, 'tests/types')])
})

test('the guest passes its own native tests', async () => {
  assert.match(await ok('blood', ['test'], DIR), /passed=3 failed=0/)
})
