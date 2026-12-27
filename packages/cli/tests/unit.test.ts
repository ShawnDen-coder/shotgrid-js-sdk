import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FieldSchemaInfo } from 'shotgrid-js-sdk'
import { onTestFinished, test } from 'vitest'
import { classifyWriteOutcome, mapReadError, mapWriteError } from '../dist/client.js'
import { coerceScalarOrLink } from '../dist/coercion.js'
import { CliErrors, EXIT_CODES, guardPreWrite } from '../dist/errors.js'
import { findInput } from '../dist/find.js'
import { parseTarget, readInput } from '../dist/input.js'
import { compileMutationFlags } from '../dist/mutation-flags.js'
import { sanitizeInline, shouldUseColor } from '../dist/output.js'
import { planPolicy } from '../dist/policy.js'
import { parseWhereClause } from '../dist/query-flags.js'
import {
  buildRegistry,
  catalog,
  catalogInput,
  commands,
  describe,
  suggestCommand,
} from '../dist/registry.js'
import { normalizeCliArgv } from '../dist/terminal.js'
import type { Descriptor, Effect, ExecutionMode } from '../src/types.ts'

const sampleFields = JSON.parse(
  readFileSync(
    new URL('../../../verification/fixtures/shotgrid/fields.json', import.meta.url),
    'utf8',
  ),
) as Record<string, Record<string, FieldSchemaInfo>>

test('registry rejects invalid paths, unclassified commands and dangling recovery links', () => {
  const original = commands[0]
  const invalidCases: Partial<Descriptor>[] = [
    { path: [] },
    { path: ['help'] },
    { path: ['auth'] },
    { path: ['missing', 'find'] },
    { effect: undefined as unknown as Effect },
    { relatedCommands: [['missing']] },
  ]
  for (const change of invalidCases) {
    assert.throws(
      () => buildRegistry([{ ...original, relatedCommands: [], ...change }]),
      /Invalid|Unknown/,
    )
  }
  for (const entry of commands) {
    const descriptor = describe(entry.path)
    assert.equal(descriptor.effect, entry.effect)
    assert.equal(descriptor.capabilities.dryRun, Boolean(entry.supportsDryRun))
    assert.equal(descriptor.capabilities.diff, Boolean(entry.supportsDiff))
    assert.equal(descriptor.capabilities.execute, entry.mode !== 'validate')
    assert.equal(descriptor.requiresAuth, entry.requiresAuth)
  }
  assert.deepEqual(describe(['describe']).path, ['inspect'])
  assert.deepEqual(describe(['entity', 'find']).path, ['find'])
  assert.equal(suggestCommand('upadte'), 'update')
  assert.equal(suggestCommand('explan'), 'explain')
})

test('all catalog windows agree with the sorted registry and advance until exhaustion', () => {
  const effects: (Effect | undefined)[] = [undefined, 'read', 'write', 'destructive']
  for (const effect of effects) {
    const names = commands
      .filter((c) => !effect || c.effect === effect)
      .map((c) => c.path.join(' '))
      .sort((a, b) => a.localeCompare(b, 'en'))
    for (let limit = 1; limit <= 30; limit += 5) {
      for (let offset = 0; offset <= names.length + 1; offset++) {
        const { data, meta } = catalog(
          catalogInput.parse({ limit, offset, ...(effect ? { effect } : {}) }),
        )
        assert.deepEqual(
          data.map((r) => r.name),
          names.slice(offset, offset + limit),
        )
        assert.equal(meta.count, data.length)
        assert.equal(meta.nextOffset, offset + limit < names.length ? offset + limit : null)
      }
    }
  }
})

test('all 192 policy combinations and write outcomes match formal Lean theorems', async () => {
  const effects: Effect[] = ['read', 'write', 'destructive']
  const modes: ExecutionMode[] = ['validate', 'dryRun', 'diff', 'execute']
  let combinations = 0
  for (const effect of effects) {
    for (const mode of modes) {
      for (const ro of [false, true]) {
        for (const yes of [false, true]) {
          for (const tty of [false, true]) {
            for (const cancelled of [false, true]) {
              combinations++
              const decision = planPolicy(effect, mode, ro, yes, tty, cancelled)
              assert.equal(
                decision === 'send',
                !cancelled && !ro && yes && effect !== 'read' && mode === 'execute',
              )
              assert.equal(
                decision === 'prompt',
                !cancelled && !ro && !yes && tty && effect !== 'read' && mode === 'execute',
              )
              if (!cancelled && mode === 'validate') assert.equal(decision, 'localOnly')
              if (!cancelled && mode === 'dryRun')
                assert.equal(decision, effect === 'read' ? 'reject' : 'localOnly')
              if (!cancelled && mode === 'diff')
                assert.equal(decision, effect === 'write' ? 'fetch' : 'reject')
            }
          }
        }
      }
    }
  }
  assert.equal(combinations, 192)

  // Exhaustive write outcome classification theorem check (2^3 = 8 states)
  for (const dispatched of [false, true]) {
    for (const receipt of [false, true]) {
      for (const refusal of [false, true]) {
        const outcome = classifyWriteOutcome(dispatched, receipt, refusal)
        assert.equal(outcome === 'confirmed', dispatched && receipt)
        assert.equal(outcome === 'not_attempted', !dispatched)
        assert.equal(outcome === 'unknown', dispatched && !receipt && !refusal)
      }
    }
  }

  assert.equal(EXIT_CODES.WRITE_OUTCOME_UNKNOWN, 7)
  await assert.rejects(
    guardPreWrite(() => {
      throw CliErrors.authRequired()
    }),
    { code: 'AUTH_REQUIRED', outcome: 'not_attempted' },
  )
})

test('schema-driven plain = coercion preserves leading-zero strings and validates typed fields', () => {
  const shotSchema = sampleFields.Shot
  const taskSchema = sampleFields.Task
  const textField: FieldSchemaInfo = {
    data_type: { value: 'text', editable: false },
    name: { value: 'code', editable: false },
  }

  assert.equal(coerceScalarOrLink('010', 'code', textField), '010')
  assert.equal(coerceScalarOrLink('1001', 'sg_cut_in', shotSchema.sg_cut_in), 1001)
  assert.throws(() => coerceScalarOrLink('10a', 'sg_cut_in', shotSchema.sg_cut_in), {
    code: 'INVALID_FIELD_VALUE',
  })

  assert.equal(coerceScalarOrLink('true', 'milestone', taskSchema.milestone), true)
  assert.equal(coerceScalarOrLink('false', 'milestone', taskSchema.milestone), false)
  assert.equal(coerceScalarOrLink('2026-05-10', 'due_date', taskSchema.due_date), '2026-05-10')
  assert.throws(() => coerceScalarOrLink('05/10/2026', 'due_date', taskSchema.due_date), {
    code: 'INVALID_FIELD_VALUE',
  })
  assert.equal(
    coerceScalarOrLink('option_1', 'sg_status_list', shotSchema.sg_status_list),
    'option_1',
  )
  assert.throws(
    () => coerceScalarOrLink('invalid_status', 'sg_status_list', shotSchema.sg_status_list),
    { code: 'INVALID_FIELD_VALUE' },
  )
  assert.deepEqual(coerceScalarOrLink('Step/12', 'step', taskSchema.step), {
    type: 'Step',
    id: 12,
  })
  assert.deepEqual(coerceScalarOrLink('12', 'step', taskSchema.step), {
    type: 'Step',
    id: 12,
  })
  assert.throws(() => coerceScalarOrLink('Asset/12', 'step', taskSchema.step), {
    code: 'INVALID_FIELD_VALUE',
  })
  assert.throws(() => coerceScalarOrLink('42', 'entity', taskSchema.entity), {
    code: 'INVALID_FIELD_VALUE',
  })
  assert.deepEqual(coerceScalarOrLink('Shot/42', 'entity', taskSchema.entity), {
    type: 'Shot',
    id: 42,
  })

  assert.deepEqual(parseTarget('Task/123', undefined, true), { entity: 'Task', id: 123 })
  assert.deepEqual(parseTarget('Task', '123', true), { entity: 'Task', id: 123 })
  assert.throws(() => parseTarget('Task', undefined, true), /Missing record ID/)

  const compiled = compileMutationFlags(
    {
      set: ['sg_status_list=option_1', 'milestone=true'],
      add: ['task_assignees=HumanUser/456,Group/10'],
      clear: ['due_date'],
    },
    taskSchema,
    true,
  )
  assert.deepEqual(compiled, {
    data: {
      sg_status_list: 'option_1',
      milestone: true,
      task_assignees: [
        { type: 'HumanUser', id: 456 },
        { type: 'Group', id: 10 },
      ],
      due_date: null,
    },
    multiEntityUpdateModes: { task_assignees: 'add' },
  })
  assert.throws(
    () =>
      compileMutationFlags({ set: ['due_date=2026-05-10'], clear: ['due_date'] }, taskSchema, true),
    { code: 'INVALID_INPUT', path: 'due_date' },
  )

  const resolveTask = (f: string) => taskSchema[f]
  assert.deepEqual(parseWhereClause('step=Step/12', 0, resolveTask), [
    'step',
    'is',
    { type: 'Step', id: 12 },
  ])
  assert.deepEqual(parseWhereClause('duration > 480', 1, resolveTask), [
    'duration',
    'greater_than',
    480,
  ])
  assert.deepEqual(parseWhereClause('sg_status_list in option_1,option_2', 2, resolveTask), [
    'sg_status_list',
    'in',
    ['option_1', 'option_2'],
  ])
  assert.deepEqual(parseWhereClause('start_date in_last 7 DAY', 3, resolveTask), [
    'start_date',
    'in_last',
    7,
    'DAY',
  ])
})

test('terminal sanitization neutralizes ANSI escapes and honors NO_COLOR and TERM=dumb', () => {
  assert.equal(sanitizeInline('Walk\x1b[31mInjected\nNext'), 'Walk\\x1b[31mInjected\\nNext')
  const tty = { isTTY: true }
  const pipe = { isTTY: false }
  assert.equal(shouldUseColor(tty, 'auto', false, {}), true)
  assert.equal(shouldUseColor(pipe, 'auto', false, {}), false)
  assert.equal(shouldUseColor(tty, 'auto', false, { NO_COLOR: '1' }), false)
  assert.equal(shouldUseColor(tty, 'auto', false, { NO_COLOR: '' }), true)
  assert.equal(shouldUseColor(tty, 'auto', false, { TERM: 'dumb' }), false)
  assert.equal(shouldUseColor(tty, 'always', true, {}), false)
  assert.equal(shouldUseColor(pipe, 'always', false, { NO_COLOR: '1' }), true)
})

test('every allowed page size uses exact safe-offset checks and stable defaults', () => {
  const max = BigInt(Number.MAX_SAFE_INTEGER)
  for (let limit = 1; limit <= 500; limit++) {
    const boundary = Number(max / BigInt(limit))
    for (const page of [1, boundary, boundary + 1, boundary + 2]) {
      const result = findInput.safeParse({ entity: 'CustomEntity04', limit, page })
      assert.equal(
        result.success,
        Number.isSafeInteger(page) && BigInt(page - 1) * BigInt(limit) <= max,
      )
      if (result.success) assert.deepEqual(findInput.parse(result.data), result.data)
    }
  }
})

test('UTF-8 input enforces inclusive byte, depth and value budgets, with per-object key scopes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sg-input-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'input')
  const read = (text: string) => {
    writeFileSync(path, text)
    return readInput(path, 5000)
  }
  const nested = (n: number) => `${'['.repeat(n)}0${']'.repeat(n)}`
  const values = (n: number) => JSON.stringify(Array(n).fill(0))
  const max = `"汉"${' '.repeat(1024 * 1024 - 5)}`
  for (const text of [max, nested(32), values(9999), '[{"x":0},{"x":1}]']) {
    assert.deepEqual(await read(text), JSON.parse(text))
  }
  for (const text of [`${max} `, nested(33), values(10000), '{"a":1,"\\u0061":2}']) {
    await assert.rejects(read(text), { code: 'INVALID_INPUT', path: 'input' })
  }
})

test('coercion and where filters validate multi_entity, dates, numeric literals and text null', () => {
  const taskSchema = sampleFields.Task
  const shotSchema = sampleFields.Shot
  const textField: FieldSchemaInfo = {
    data_type: { value: 'text', editable: false },
    name: { value: 'content', editable: false },
  }
  const floatField: FieldSchemaInfo = {
    data_type: { value: 'float', editable: false },
    name: { value: 'ratio', editable: false },
  }
  const resolveTask = (f: string) => (f === 'content' ? textField : taskSchema[f])

  assert.deepEqual(parseWhereClause('task_assignees=HumanUser/456', 0, resolveTask), [
    'task_assignees',
    'is',
    { type: 'HumanUser', id: 456 },
  ])
  assert.deepEqual(parseWhereClause('content is null', 1, resolveTask), ['content', 'is', 'null'])
  assert.throws(() => coerceScalarOrLink('2026-02-31', 'due_date', taskSchema.due_date), {
    code: 'INVALID_FIELD_VALUE',
  })
  assert.throws(() => coerceScalarOrLink('0x10', 'ratio', floatField), {
    code: 'INVALID_FIELD_VALUE',
  })
  assert.throws(() => coerceScalarOrLink('0b10', 'ratio', floatField), {
    code: 'INVALID_FIELD_VALUE',
  })
  assert.equal(coerceScalarOrLink('1.5e2', 'ratio', floatField), 150)
  assert.equal(
    coerceScalarOrLink('option_1', 'sg_status_list', shotSchema.sg_status_list),
    'option_1',
  )
})

test('normalizeCliArgv handles help entity with value flags and maps wrapped CliError causes', () => {
  assert.deepEqual(normalizeCliArgv(['help', 'entity', '-o', 'json', 'find'], new Set(['find'])), [
    '-o',
    'json',
    'find',
    '--help',
  ])

  const signal = new AbortController().signal
  const storageErr = CliErrors.storageUnavailable('DPAPI store locked')
  const wrapped = { kind: 'auth_failed', cause: storageErr }
  assert.equal(mapReadError(wrapped, signal), storageErr)

  const writeMapped = mapWriteError(
    { kind: 'auth_failed', outcome: 'not_sent', cause: storageErr },
    signal,
    { entity: 'Task', verifyRecovery: { action: 'verify_result', command: ['find', 'Task'] } },
  )
  assert.equal(writeMapped.code, 'AUTH_STORAGE_UNAVAILABLE')
  assert.equal(writeMapped.outcome, 'not_attempted')
})
