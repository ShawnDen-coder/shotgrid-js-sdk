import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { CliErrors } from './errors.js'
import type { ColorMode } from './types.js'

export function detectEarlyOutput(tokens: readonly string[]): { json: boolean; color: ColorMode } {
  let json = false
  let color: ColorMode = 'auto'
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === '--json') json = true
    else if ((token === '-o' || token === '--output') && tokens[i + 1] === 'json') json = true
    else if (token.startsWith('--output=') && token.slice(9) === 'json') json = true
    else if (token.startsWith('-o=') && token.slice(3) === 'json') json = true
    else if (token === '-ojson') json = true
    else if (token === '--no-color') color = 'never'
    else if (token === '--color' && tokens[i + 1]) {
      const next = tokens[i + 1]
      if (next === 'auto' || next === 'always' || next === 'never') color = next
    } else if (token.startsWith('--color=')) {
      const next = token.slice(8)
      if (next === 'auto' || next === 'always' || next === 'never') color = next
    }
  }
  return { json, color }
}

export function normalizeCliArgv(
  args: readonly string[],
  entityVerbs: ReadonlySet<string>,
): string[] {
  const splitAt = args.indexOf('--')
  const head = splitAt >= 0 ? [...args.slice(0, splitAt)] : [...args]
  const tail = splitAt >= 0 ? args.slice(splitAt) : []

  const globalFlagsWithValue = new Set(['-o', '--output', '--color', '--timeout-ms'])
  const positionalIndices: number[] = []
  for (let i = 0; i < head.length; i++) {
    const tok = head[i]
    if (globalFlagsWithValue.has(tok)) {
      i++
      continue
    }
    if (tok.startsWith('-')) continue
    positionalIndices.push(i)
    if (positionalIndices.length === 2) break
  }

  if (positionalIndices.length >= 1) {
    let firstIdx = positionalIndices[0]
    let first = head[firstIdx]
    // Support `shotgrid help [subcommand...]` per cli-guidelines.
    if (first === 'help') {
      head.splice(firstIdx, 1)
      if (!head.includes('--help') && !head.includes('-h')) head.push('--help')
      if (positionalIndices.length < 2) return [...head, ...tail]
      firstIdx = positionalIndices[1] - 1
      first = head[firstIdx]
      let nextPosIdx = -1
      for (let i = firstIdx + 1; i < head.length; i++) {
        const tok = head[i]
        if (globalFlagsWithValue.has(tok)) {
          i++
          continue
        }
        if (tok.startsWith('-')) continue
        nextPosIdx = i
        break
      }
      if (first === 'entity') {
        if (nextPosIdx >= 0 && entityVerbs.has(head[nextPosIdx])) {
          head.splice(firstIdx, 1)
          return [...head, ...tail]
        }
        head.splice(firstIdx, 1, 'commands', 'entity')
        return [...head.filter((item) => item !== '--help' && item !== '-h'), ...tail]
      }
      return [...head, ...tail]
    }
    // Backwards-compatible `shotgrid entity <verb> ...` -> `shotgrid <verb> ...`
    if (first === 'entity') {
      if (positionalIndices.length >= 2 && entityVerbs.has(head[positionalIndices[1]])) {
        head.splice(firstIdx, 1)
        return [...head, ...tail]
      }
      if (head.includes('--help') || head.includes('-h')) {
        head.splice(firstIdx, 1, 'commands', 'entity')
        return [...head.filter((item) => item !== '--help' && item !== '-h'), ...tail]
      }
    }
  }

  return [...head, ...tail]
}

export async function promptTerminal(
  question: string,
  secret: boolean,
  signal: AbortSignal,
): Promise<string> {
  const muted = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const terminal = createInterface({
    input: process.stdin,
    output: secret ? muted : process.stderr,
    terminal: true,
    historySize: 0,
  })
  const interrupted = new AbortController()
  terminal.once('SIGINT', () => interrupted.abort(CliErrors.cancelled()))
  terminal.once('close', () => interrupted.abort(CliErrors.cancelled()))
  const promptSignal = AbortSignal.any([signal, interrupted.signal])
  try {
    if (secret) process.stderr.write(question)
    return await terminal.question(secret ? '' : question, { signal: promptSignal })
  } catch (error) {
    promptSignal.throwIfAborted()
    if (error instanceof Error && 'code' in error && error.code === 'ERR_USE_AFTER_CLOSE')
      throw CliErrors.cancelled()
    throw error
  } finally {
    terminal.close()
    if (secret) process.stderr.write('\n')
  }
}

export function createProgressNotice(enabled: boolean, label: string) {
  let shown = false
  const timer = enabled
    ? setTimeout(() => {
        shown = true
        process.stderr.write(`Running ${label}...\r`)
      }, 1000).unref()
    : undefined

  return {
    clear() {
      if (timer) clearTimeout(timer)
      if (shown) {
        process.stderr.write('\r\x1b[K')
        shown = false
      }
    },
  }
}
