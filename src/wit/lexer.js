import { WitError } from '../errors.js'

const ID = /%?[a-zA-Z][a-zA-Z0-9]*(?:-[a-zA-Z0-9]+)*/y
const INT = /[0-9]+/y
const SEMVER = /[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]*[0-9A-Za-z])?(?:\+[0-9A-Za-z.-]*[0-9A-Za-z])?/y
const PUNCT = ['->', '{', '}', '(', ')', '<', '>', ',', ';', ':', '=', '.', '/', '@', '*', '_']

/**
 * Pull lexer. The parser asks for tokens one at a time because a version such
 * as `0.2.0-rc.1` only makes sense right after an `@`, and it can't be told
 * apart from `int . int . int` without that context.
 */
export class Lexer {
  constructor(source) {
    this.source = source
    this.text = source.text
    this.pos = 0
    this.docs = []
    this.peeked = null
  }

  error(message, offset = this.peek().start) {
    return new WitError(message, this.source, offset)
  }

  peek() {
    this.peeked ??= this.#scan()
    return this.peeked
  }

  next() {
    const token = this.peek()
    this.peeked = null
    // Docs belong to the item that starts right after them, not to a later one.
    this.docs = []
    this.pos = token.end
    return token
  }

  /** Doc comments right before the next token, as an array of lines. */
  takeDocs() {
    this.peek()
    const docs = this.docs
    this.docs = []
    return docs
  }

  at(value) {
    const t = this.peek()
    return t.value === value && (t.type === 'punct' || (t.type === 'id' && !t.escaped))
  }

  eat(value) {
    if (!this.at(value)) return false
    this.next()
    return true
  }

  expect(value) {
    if (!this.at(value)) throw this.error(`expected \`${value}\`, found ${describe(this.peek())}`)
    return this.next()
  }

  id(what = 'an identifier') {
    const t = this.peek()
    if (t.type !== 'id') throw this.error(`expected ${what}, found ${describe(t)}`)
    this.next()
    return t.value
  }

  int() {
    const t = this.peek()
    if (t.type !== 'int') throw this.error(`expected an integer, found ${describe(t)}`)
    this.next()
    return Number(t.value)
  }

  version() {
    const { start } = this.peek()
    SEMVER.lastIndex = start
    const m = SEMVER.exec(this.text)
    if (!m) throw this.error('expected a version such as `0.1.0`', start)
    this.peeked = null
    this.pos = SEMVER.lastIndex
    return m[0]
  }

  #scan() {
    this.#skipTrivia()
    const start = this.pos
    if (start >= this.text.length) return { type: 'eof', value: '', start, end: start }
    for (const [type, re] of [['id', ID], ['int', INT]]) {
      re.lastIndex = start
      const m = re.exec(this.text)
      if (m) {
        const escaped = m[0][0] === '%'
        const value = escaped ? m[0].slice(1) : m[0]
        if (value.split('-').some((w) => /[a-z]/.test(w) && /[A-Z]/.test(w))) {
          throw new WitError(`\`${value}\` mixes upper and lower case in one word`, this.source, start)
        }
        return { type, value, escaped, start, end: re.lastIndex }
      }
    }
    const p = PUNCT.find((p) => this.text.startsWith(p, start))
    if (p) return { type: 'punct', value: p, start, end: start + p.length }
    throw new WitError(`unexpected character \`${String.fromCodePoint(this.text.codePointAt(start))}\``, this.source, start)
  }

  #skipTrivia() {
    const { text } = this
    for (;;) {
      while (/\s/.test(text[this.pos] ?? '')) this.pos++
      if (text.startsWith('//', this.pos)) {
        let end = text.indexOf('\n', this.pos)
        if (end < 0) end = text.length
        const line = text.slice(this.pos, end)
        if (line.startsWith('///') && !line.startsWith('////')) this.docs.push(line.slice(3).replace(/^ /, '').trimEnd())
        this.pos = end
      } else if (text.startsWith('/*', this.pos)) {
        const start = this.pos
        let depth = 0
        do {
          if (text.startsWith('/*', this.pos)) { depth++; this.pos += 2 }
          else if (text.startsWith('*/', this.pos)) { depth--; this.pos += 2 }
          else if (this.pos >= text.length) throw new WitError('unterminated block comment', this.source, start)
          else this.pos++
        } while (depth > 0)
        const body = text.slice(start, this.pos)
        if (/^\/\*\*[^*/]/.test(body)) {
          const lines = body.slice(3, -2).split('\n').map((l) => l.replace(/^\s*\*? ?/, '').trimEnd())
          while (lines.length && !lines[0]) lines.shift()
          while (lines.length && !lines.at(-1)) lines.pop()
          this.docs.push(...lines)
        }
      } else return
    }
  }
}

/**
 * Claim `name` in `taken`, a map this function fills. WIT compares names without
 * case and dashes, so `a-b`, `ab` and `AB` can't sit next to each other.
 */
export function claim(taken, name, source, at) {
  const key = name.toLowerCase().replaceAll('-', '')
  const old = taken.get(key)
  if (old === name) throw new WitError(`\`${name}\` is defined twice`, source, at)
  if (old) throw new WitError(`\`${name}\` is too close to \`${old}\`: WIT ignores case and dashes when it compares names`, source, at)
  taken.set(key, name)
}

export function describe(token) {
  return token.type === 'eof' ? 'the end of the file' : `\`${token.value}\``
}
