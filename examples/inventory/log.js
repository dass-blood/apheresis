// Host side of `example:inventory/log`.
export const lines = []

export function write(level, message) {
  lines.push(`${level}: ${message}`)
}
