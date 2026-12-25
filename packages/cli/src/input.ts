import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { visit } from 'jsonc-parser'

export class InputError extends Error {
  readonly path?: string
  readonly code: string
  constructor(message: string, path?: string, code = 'INVALID_INPUT') {
    super(message)
    this.path = path
    this.code = code
  }
}

const maxBytes = 1024 * 1024

// JSON.parse silently overwrites duplicate keys. Scan decoded keys before parsing,
// including escaped equivalents such as "limit" and "l\u0069mit".
function decode(bytes: Buffer): unknown {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  // Bound validation work even for tiny, malformed nested filter operands.
  let nodes = 0
  function countNode() {
    if (++nodes > 10000) throw new InputError('JSON exceeds 10000 values.', 'input')
  }
  const scopes: Set<string>[] = []
  function enter() {
    countNode()
    if (scopes.length >= 32) throw new InputError('JSON exceeds 32 levels.', 'input')
    scopes.push(new Set())
  }
  function leave() {
    scopes.pop()
  }
  visit(
    text,
    {
      onLiteralValue: countNode,
      onObjectBegin: enter,
      onArrayBegin: enter,
      onObjectEnd: leave,
      onArrayEnd: leave,
      onObjectProperty(key) {
        const keys = scopes.at(-1)
        if (keys?.has(key)) throw new InputError('Duplicate JSON key.', 'input')
        keys?.add(key)
      },
      onError() {
        throw new InputError('Expected strict JSON.', 'input')
      },
    },
    { disallowComments: true },
  )
  // Only strict JSON is accepted, not comments or trailing commas.
  return JSON.parse(text)
}

export async function readInput(source: string, timeoutMs: number): Promise<unknown> {
  const stdin = source === '-'
  if (stdin && process.stdin.isTTY) throw new InputError('Pipe a JSON object to stdin.', 'input')
  if (!stdin && !(await stat(source).catch(() => undefined))?.isFile())
    throw new InputError('Expected a readable JSON file.', 'input')
  const stream = stdin ? process.stdin : createReadStream(source)
  const timer = setTimeout(
    () => stream.destroy(new InputError('Input timed out.', 'input', 'DEADLINE_EXCEEDED')),
    timeoutMs,
  )
  try {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of stream) {
      size += chunk.length
      if (size > maxBytes) throw new InputError('Input exceeds 1 MiB.', 'input')
      chunks.push(chunk)
    }
    return decode(Buffer.concat(chunks))
  } catch (error) {
    if (error instanceof InputError) throw error
    throw new InputError('Expected readable UTF-8 JSON.', 'input')
  } finally {
    clearTimeout(timer)
  }
}
