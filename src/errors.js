// Errors meant for the person running the tool. The CLI prints the message
// without a stack trace; anything else that escapes is a bug and keeps its trace.
export class ApheresisError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ApheresisError'
  }
}

export class WitError extends ApheresisError {
  constructor(message, source, offset) {
    super(source ? `${locate(source, offset)}: ${message}` : message)
    this.name = 'WitError'
  }
}

function locate({ file, text }, offset) {
  const before = text.slice(0, offset)
  const line = before.split('\n').length
  const column = offset - (before.lastIndexOf('\n') + 1) + 1
  return `${file}:${line}:${column}`
}
