import { type FileHandle, open } from 'node:fs/promises'
import { visit } from 'jsonc-parser'
import { CliError, CliErrors } from './errors.js'
import { resolveExecutionMode } from './policy.js'
import type { EntityRef, ExecutionMode } from './types.js'

export { CliError as InputError }

const maxBytes = 1024 * 1024
export const entityPattern = /^[A-Za-z][A-Za-z0-9_]*$/
export const fieldPattern = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/
export const linkLiteralPattern = /^([A-Za-z][A-Za-z0-9_]*)[/:]([1-9]\d*)$/

// JSON.parse silently overwrites duplicate keys. Scan decoded keys before parsing,
// including escaped equivalents such as "limit" and "l\u0069mit".
export function decodeJsonText(text: string, path = 'input'): unknown {
  let nodes = 0
  function countNode() {
    if (++nodes > 10000) throw CliErrors.invalidInput('JSON exceeds 10000 values.', path)
  }
  const scopes: Set<string>[] = []
  function enter() {
    countNode()
    if (scopes.length >= 32) throw CliErrors.invalidInput('JSON exceeds 32 levels.', path)
    scopes.push(new Set())
  }
  visit(
    text,
    {
      onLiteralValue: countNode,
      onObjectBegin: enter,
      onArrayBegin: enter,
      onObjectEnd: () => scopes.pop(),
      onArrayEnd: () => scopes.pop(),
      onObjectProperty(key) {
        const keys = scopes.at(-1)
        if (keys?.has(key)) throw CliErrors.invalidInput('Duplicate JSON key.', path)
        keys?.add(key)
      },
      onError() {
        throw CliErrors.invalidInput('Expected strict JSON.', path)
      },
    },
    { disallowComments: true },
  )
  try {
    return JSON.parse(text)
  } catch {
    throw CliErrors.invalidInput('Expected strict JSON.', path)
  }
}

export async function readInput(
  source: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted()
  const stdin = source === '-'
  if (stdin && process.stdin.isTTY)
    throw CliErrors.invalidInput('Pipe a JSON object to stdin.', 'input')
  let handle: FileHandle | undefined
  if (!stdin) {
    try {
      handle = await open(source, 'r')
      const stats = await handle.stat()
      if (!stats.isFile()) throw CliErrors.invalidInput('Expected a readable JSON file.', 'input')
    } catch (error) {
      await handle?.close().catch(() => {})
      if (error instanceof CliError) throw error
      throw CliErrors.invalidInput('Expected a readable JSON file.', 'input')
    }
  }
  const stream = handle ? handle.createReadStream({ autoClose: true }) : process.stdin
  const onAbort = () => stream.destroy(signal?.reason ?? CliErrors.cancelled())
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(
    () => stream.destroy(CliErrors.deadlineExceeded('Input timed out.', 'input')),
    timeoutMs,
  ).unref()
  try {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of stream) {
      size += chunk.length
      if (size > maxBytes) throw CliErrors.invalidInput('Input exceeds 1 MiB.', 'input')
      chunks.push(chunk)
    }
    signal?.throwIfAborted()
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    return decodeJsonText(text, 'input')
  } catch (error) {
    if (error instanceof CliError) throw error
    if (signal?.aborted) throw signal.reason
    throw CliErrors.invalidInput('Expected readable UTF-8 JSON.', 'input')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    await handle?.close().catch(() => {})
  }
}

export function parseEntityName(value: string, path = 'entity'): string {
  if (!entityPattern.test(value))
    throw CliErrors.invalidInput(
      'Expected a valid ShotGrid entity API name (e.g. Task, Shot).',
      path,
    )
  return value
}

export function parseFieldPath(value: string, path = 'fields'): string {
  if (!fieldPattern.test(value))
    throw CliErrors.invalidInput(
      'Expected a valid field API name (e.g. content, entity.Shot.code).',
      path,
    )
  return value
}

export function parsePositiveInt(value: string | number, path: string): number {
  const text = typeof value === 'number' ? String(value) : value
  const parsed = Number(text)
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(parsed))
    throw CliErrors.invalidInput('Expected a positive safe integer.', path)
  return parsed
}

export function parseNonNegativeInt(value: string | number, path: string): number {
  const text = typeof value === 'number' ? String(value) : value
  const parsed = Number(text)
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(parsed))
    throw CliErrors.invalidInput('Expected a non-negative safe integer.', path)
  return parsed
}

export function parseSignedInt(value: string, path: string): number {
  const parsed = Number(value)
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(parsed))
    throw CliErrors.invalidInput('Expected a safe integer.', path)
  return parsed
}

export function parseTarget(
  target: string | undefined,
  idArg: string | number | undefined,
  requireId: true,
): { entity: string; id: number }
export function parseTarget(
  target: string | undefined,
  idArg: string | number | undefined,
  requireId?: false,
): { entity: string; id?: number }
export function parseTarget(
  target: string | undefined,
  idArg: string | number | undefined,
  requireId = false,
): { entity: string; id?: number } {
  if (!target)
    throw CliErrors.invalidInput(
      requireId
        ? 'Expected a target entity and ID (e.g. Task/123 or Task 123).'
        : 'Expected an entity API name (e.g. Task).',
      'entity',
    )
  if (target.includes('/') || target.includes(':')) {
    if (idArg !== undefined)
      throw CliErrors.invalidInput(
        'Do not pass a separate ID when using Type/ID target syntax.',
        'id',
      )
    const separator = target.includes('/') ? '/' : ':'
    const parts = target.split(separator)
    if (parts.length !== 2 || !parts[0] || !parts[1])
      throw CliErrors.invalidInput('Expected target in Type/ID format (e.g. Task/123).', 'entity')
    return {
      entity: parseEntityName(parts[0], 'entity'),
      id: parsePositiveInt(parts[1], 'id'),
    }
  }
  const entity = parseEntityName(target, 'entity')
  if (idArg === undefined) {
    if (requireId)
      throw CliErrors.invalidInput(
        `Missing record ID for ${entity}. Pass '${entity}/<id>' or '${entity} <id>'.`,
        'id',
        {
          hint: `To list or search multiple ${entity} records, run: shotgrid find ${entity}`,
          recovery: { action: 'inspect_command', command: ['find', entity, '--json'] },
        },
      )
    return { entity }
  }
  return { entity, id: parsePositiveInt(idArg, 'id') }
}

export function parseCsvValues(
  raw: string | readonly string[] | undefined,
  path: string,
): string[] {
  if (raw === undefined) return []
  const list: readonly string[] = typeof raw === 'string' ? [raw] : raw
  const items = list.flatMap((entry) =>
    String(entry)
      .split(',')
      .map((part) => part.trim()),
  )
  if (items.some((item) => item.length === 0))
    throw CliErrors.invalidInput('Expected non-empty comma-separated values.', path)
  return items
}

export function asStringArray(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  return Array.isArray(value) ? value.map(String) : [String(value)]
}

export function parseEntityLink(
  raw: string,
  path: string,
  validTypes?: readonly string[],
): EntityRef {
  const trimmed = raw.trim()
  if (/^[1-9]\d*$/.test(trimmed)) {
    if (validTypes?.length === 1) {
      return { type: validTypes[0], id: parsePositiveInt(trimmed, path) }
    }
    throw CliErrors.invalidField(
      validTypes && validTypes.length > 1
        ? `Field '${path}' accepts multiple entity types (${validTypes.slice(0, 5).join(', ')}${validTypes.length > 5 ? ', ...' : ''}); use Type/ID such as ${validTypes[0]}/${trimmed}.`
        : `Specify an explicit entity reference in Type/ID format (e.g. Project/${trimmed}).`,
      path,
    )
  }
  const match = linkLiteralPattern.exec(trimmed)
  if (!match)
    throw CliErrors.invalidField(
      `Expected an entity reference in Type/ID format (e.g. HumanUser/456), got '${trimmed}'.`,
      path,
    )
  const type = match[1]
  const id = parsePositiveInt(match[2], path)
  if (validTypes && validTypes.length > 0 && !validTypes.includes(type)) {
    throw CliErrors.invalidField(
      `Field '${path}' only links to ${validTypes.join(', ')}, got ${type}/${id}.`,
      path,
    )
  }
  return { type, id }
}

export function parseEntityLinkList(
  raw: string | readonly string[],
  path: string,
  validTypes?: readonly string[],
): EntityRef[] {
  const list: readonly string[] = typeof raw === 'string' ? [raw] : raw
  const entries = list.flatMap((item) => {
    const trimmed = item.trim()
    if (trimmed === '[]' || trimmed === '') return []
    const unwrapped =
      trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1).trim() : trimmed
    return unwrapped ? unwrapped.split(',').map((part: string) => part.trim()) : []
  })
  return entries.map((entry) => parseEntityLink(entry, path, validTypes))
}

const controlKeys = new Set(['input', 'validate', 'dryRun', 'diff', 'yes'])

/**
 * Shared command input loader: validates mode switches, rejects unknown keys,
 * and enforces mutual exclusion between `-f/--input` and inline command flags.
 */
export async function resolveRequestSource(
  rawValues: Record<string, unknown>,
  inlineKeys: readonly string[],
  options: { allowDryRun: boolean; timeoutMs: number; signal?: AbortSignal },
): Promise<
  | { mode: ExecutionMode; fromJson: true; raw: unknown }
  | { mode: ExecutionMode; fromJson: false; inline: Record<string, unknown> }
> {
  const allowed = new Set([...controlKeys, ...inlineKeys])
  for (const key of Object.keys(rawValues)) {
    if (!allowed.has(key)) throw CliErrors.invalidInput('Unexpected option in input.', key)
  }

  const mode = resolveExecutionMode({
    validate: Boolean(rawValues.validate),
    dryRun: Boolean(rawValues.dryRun),
    diff: Boolean(rawValues.diff),
  })
  if (!options.allowDryRun && mode !== 'validate' && mode !== 'execute') {
    throw CliErrors.invalidInput('--dry-run (-n) is only supported on write commands.', 'dryRun')
  }

  if (rawValues.input !== undefined) {
    if (inlineKeys.some((key) => rawValues[key] !== undefined)) {
      throw CliErrors.invalidInput(
        'Do not mix --input with positional or inline command arguments.',
        'input',
      )
    }
    return {
      mode,
      fromJson: true,
      raw: await readInput(String(rawValues.input), options.timeoutMs, options.signal),
    }
  }

  const inline: Record<string, unknown> = {}
  for (const key of inlineKeys) {
    if (rawValues[key] !== undefined) inline[key] = rawValues[key]
  }
  return { mode, fromJson: false, inline }
}
