const CONTROL_CHARS_RE = /\p{Cc}/gu
const SINGLE_SEPARATORS = new Set([';', '\n', '\r', '|', '&', '(', ')'])
const WHITESPACE = new Set([' ', '\t'])

export function stripControlChars(value: string): string {
  return value.replace(CONTROL_CHARS_RE, (ch) => (ch === '\n' || ch === '\t' ? ch : ''))
}

/** Strips all control characters including newlines and tabs for single-line dialog fields. */
export function stripInlineControlChars(value: string): string {
  return value.replace(CONTROL_CHARS_RE, ' ')
}

export function clipOutput(text: string, maxChars: number): string {
  const clean = stripControlChars(text.trim())
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 3))}...`
}

/** Inserts CLI flags before the first `--` option terminator so they are parsed as flags. */
export function insertFlagsBeforeTerminator(args: string[], flags: readonly string[]): void {
  if (flags.length === 0) return
  const idx = args.indexOf('--')
  if (idx >= 0) args.splice(idx, 0, ...flags)
  else args.push(...flags)
}

/**
 * Returns true if any flag token before `--` matches one of the given names
 * (exact, `--name=...`, or attached short value like `-p91` when listed in `shortValueFlags`),
 * skipping values belonging to options in `optionsWithValue`.
 */
export function hasFlag(
  tokens: readonly string[],
  names: readonly string[],
  options: { optionsWithValue?: ReadonlySet<string>; shortValueFlags?: ReadonlySet<string> } = {},
): boolean {
  const nameSet = new Set(names)
  const shortFlags = options.shortValueFlags
    ? names.filter((n) => options.shortValueFlags?.has(n))
    : []
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token === '--') break
    if (nameSet.has(token)) return true
    if (names.some((name) => token.startsWith(`${name}=`))) return true
    if (shortFlags.some((flag) => token.startsWith(flag) && token.length > flag.length)) return true
    if (options.optionsWithValue?.has(token)) i += 1
  }
  return false
}

export function unquote(token: string): string {
  const isWrapped =
    token.length >= 2 &&
    ((token.startsWith('"') && token.endsWith('"')) ||
      (token.startsWith("'") && token.endsWith("'")))
  return isWrapped ? token.slice(1, -1) : token
}

interface QuoteState {
  inSingle: boolean
  inDouble: boolean
  escaped: boolean
}

function createQuoteState(): QuoteState {
  return { inSingle: false, inDouble: false, escaped: false }
}

const ESCAPABLE_CHARS = new Set(['"', "'", '`', '$', '\\', ' ', '\t', ';', '&', '|', '(', ')'])

/**
 * Advances quote/escape tracking for a single character.
 * Returns `true` if the character was consumed by quote or escape handling.
 * Preserves literal Windows path backslashes (e.g. `C:\Users\...\main.js`)
 * when not followed by a shell metacharacter.
 */
function advanceQuoteState(state: QuoteState, ch: string, next?: string): boolean {
  if (state.escaped) {
    state.escaped = false
    return true
  }
  if (ch === '\\' && !state.inSingle && next !== undefined && ESCAPABLE_CHARS.has(next)) {
    state.escaped = true
    return true
  }
  if (ch === "'" && !state.inDouble) {
    state.inSingle = !state.inSingle
    return true
  }
  if (ch === '"' && !state.inSingle) {
    state.inDouble = !state.inDouble
    return true
  }
  return false
}

function isDoubleOperator(ch: string, next: string | undefined): boolean {
  return (ch === '&' && next === '&') || (ch === '|' && next === '|')
}

/**
 * Splits a shell command line into statement segments separated by
 * `;`, `&&`, `||`, `|`, `&`, or newlines while honoring quotes and escapes.
 */
export function tokenizeShellCommand(command: string): string[][] {
  const segments: string[][] = []
  const q = createQuoteState()
  let currentTokens: string[] = []
  let current = ''
  let hasToken = false
  let subParenDepth = 0

  const flushToken = () => {
    if (!hasToken) return
    currentTokens.push(current)
    current = ''
    hasToken = false
  }

  const flushSegment = () => {
    flushToken()
    if (currentTokens.length === 0) return
    segments.push(currentTokens)
    currentTokens = []
  }

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]
    const next = command[i + 1]

    if (q.escaped) {
      q.escaped = false
      current += ch
      hasToken = true
      continue
    }

    if (advanceQuoteState(q, ch, next)) {
      hasToken = true
      continue
    }

    if (!q.inSingle && !q.inDouble) {
      if (subParenDepth > 0) {
        if (ch === '(') subParenDepth += 1
        else if (ch === ')') subParenDepth -= 1
        current += ch
        hasToken = true
        continue
      }
      if ((ch === '$' || ch === '<' || ch === '>') && next === '(') {
        subParenDepth = 1
        current += `${ch}(`
        hasToken = true
        i += 1
        continue
      }
      if (isDoubleOperator(ch, next)) {
        flushSegment()
        i += 1
        continue
      }
      if (SINGLE_SEPARATORS.has(ch)) {
        flushSegment()
        continue
      }
      if (WHITESPACE.has(ch)) {
        flushToken()
        continue
      }
    }

    current += ch
    hasToken = true
  }

  flushSegment()
  return segments
}

function readBacktickSubstitution(
  command: string,
  startIndex: number,
): { inner: string; endIndex: number } | null {
  let escaped = false
  for (let end = startIndex; end < command.length; end += 1) {
    const ch = command[end]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '`') {
      return { inner: command.slice(startIndex, end).trim(), endIndex: end }
    }
  }
  return null
}

function readParenSubstitution(command: string, startIndex: number): string | null {
  const q = createQuoteState()
  let depth = 1

  for (let end = startIndex; end < command.length; end += 1) {
    const ch = command[end]
    if (advanceQuoteState(q, ch, command[end + 1]) || q.inSingle || q.inDouble) continue
    if (ch === '(') depth += 1
    if (ch !== ')') continue
    depth -= 1
    if (depth === 0) return command.slice(startIndex, end).trim()
  }
  return null
}

/**
 * Extracts inner command texts from `$(...)` (including nested parentheses)
 * and backtick command substitutions outside single quotes.
 */
export function extractCommandSubstitutions(command: string): string[] {
  const found: string[] = []
  const q = createQuoteState()

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]
    if (advanceQuoteState(q, ch, command[i + 1]) || q.inSingle) continue

    if (ch === '`') {
      const sub = readBacktickSubstitution(command, i + 1)
      if (!sub) continue
      if (sub.inner) found.push(sub.inner)
      i = sub.endIndex
      continue
    }

    if ((ch === '$' || ch === '<' || ch === '>') && command[i + 1] === '(') {
      const inner = readParenSubstitution(command, i + 2)
      if (inner) found.push(inner)
    }
  }

  return found
}

/** Collects a shell command string and all recursively nested command substitutions. */
export function collectCommandTexts(command: string): string[] {
  const texts: string[] = []
  const queue = [command]
  const seen = new Set<string>()

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current || seen.has(current)) continue
    seen.add(current)
    texts.push(current)

    for (const nested of extractCommandSubstitutions(current)) {
      if (!seen.has(nested)) queue.push(nested)
    }
  }

  return texts
}
