import { now, stock } from '../../examples/inventory/dist/inventory.js'

const items = stock.parseCsv('nut,Hex nut,80,10')
const total: bigint = stock.summarize(items).value
const where: string | undefined = stock.find(items, 'nut')?.location
const seconds: bigint = now()

export function explain(e: stock.OrderError): string {
  switch (e.tag) {
    case 'empty-order': return 'nothing ordered'
    case 'unknown-sku': return e.val
    case 'out-of-stock': return `${e.val.available} left, not ${e.val.wanted}`
  }
}

// @ts-expect-error quantity is a number
stock.placeOrder(items, [{ sku: 'nut', quantity: '1' }])
// @ts-expect-error unitPrice is a bigint
stock.summarize([{ ...items[0], unitPrice: 10 }])

export { total, where, seconds }
