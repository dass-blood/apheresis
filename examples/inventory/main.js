import { now, stock } from './dist/inventory.js'
import { lines } from './log.js'

const items = [
  { sku: 'bolt', name: 'Hex bolt M8', quantity: 100, unitPrice: 25n, tags: ['steel', 'fastener'], handling: {}, location: 'A3' },
  { sku: 'vial', name: 'Verre fumé', quantity: 4, unitPrice: 1250n, tags: ['glass'], handling: { fragile: true }, location: undefined },
]

console.log(stock.summarize(items))
console.log(stock.find(items, 'FUMÉ'))
console.log(stock.placeOrder(items, [{ sku: 'bolt', quantity: 40 }]))

// The error side of a WIT `result` is thrown as is: here `{ tag, val }`.
try {
  stock.placeOrder(items, [{ sku: 'vial', quantity: 5 }])
} catch (e) {
  console.log(e)
}

console.log(stock.parseCsv('nut,Hex nut,80,10'))
console.log(new Date(Number(now()) * 1000).getUTCFullYear())
console.log(lines)
