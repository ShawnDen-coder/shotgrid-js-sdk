#!/usr/bin/env node
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { Command, CommanderError, Option } from 'commander'
import { InputError, readInput } from './input.js'
import { commands, globalOptions, resourceDescriptions } from './registry.js'

const argv = process.argv.slice(2)
const flags = argv.slice(0, argv.includes('--') ? argv.indexOf('--') : argv.length)
const json = flags.includes('--json')
const meta: { contractVersion: number; command: string | null; mode: string } = {
  contractVersion: 1,
  command: null,
  mode: 'discover',
}

function integer(value: string, path: string) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new InputError('Expected a non-negative safe integer.', path)
  return Number(value)
}

function success(data: unknown, extra: Record<string, unknown> = {}, text?: string) {
  const result = { ok: true, data, meta: { ...meta, ...extra, status: 'succeeded' } }
  if (json) console.log(JSON.stringify(result))
  else if (text !== undefined) console.log(text)
  else if (Array.isArray(data))
    console.log(
      data.map((row) => `${row.name}  ${row.description}`).join('\n') || 'No matching commands.',
    )
  else if (meta.mode === 'validate')
    console.log('Valid local input. Site schema, permissions and records were not checked.')
  else console.log(JSON.stringify(data, null, 2))
}

function addOption(cmd: Command, flag: string, description: string) {
  const option = new Option(flag, description)
  let seen = false
  cmd.addOption(option)
  cmd.on(`option:${option.name()}`, (value: unknown) => {
    if (typeof value === 'string' && value.startsWith('--'))
      throw new InputError('Expected an option value.', option.attributeName())
    if (seen) throw new InputError('Option must not be repeated.', option.attributeName())
    seen = true
  })
}

const cancelled = () => new InputError('Operation cancelled.', undefined, 'OPERATION_CANCELLED')

async function ask(question: string, secret: boolean, signal: AbortSignal) {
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
  terminal.once('SIGINT', () => interrupted.abort(cancelled()))
  terminal.once('close', () => interrupted.abort(cancelled()))
  const promptSignal = AbortSignal.any([signal, interrupted.signal])
  try {
    if (secret) process.stderr.write(question)
    return await terminal.question(secret ? '' : question, { signal: promptSignal })
  } catch (error) {
    promptSignal.throwIfAborted()
    if (error instanceof Error && 'code' in error && error.code === 'ERR_USE_AFTER_CLOSE')
      throw cancelled()
    throw error
  } finally {
    terminal.close()
    if (secret) process.stderr.write('\n')
  }
}

async function main() {
  const root = new Command('shotgrid')
    .description('Manage ShotGrid authentication, discover commands and validate requests.')
    .exitOverride()
    .showSuggestionAfterError(false)
    .helpCommand(false)
    .configureOutput({
      writeOut: (help) => {
        if (json) success({ help })
        else process.stdout.write(help)
      },
      writeErr: () => {},
    })
    .addHelpText(
      'after',
      '\nStart: shotgrid commands --json\nThen:  shotgrid describe entity find --json',
    )
  for (const [flag, description] of globalOptions) addOption(root, flag, description)
  root.configureHelp({ showGlobalOptions: true })
  const resources = new Map<string, Command>()
  for (const [name, description] of resourceDescriptions) {
    resources.set(name, root.command(name).description(description))
  }
  for (const definition of commands) {
    const { path, description, examples } = definition
    const parent = path.length === 1 ? root : resources.get(path[0])
    if (!parent) throw new Error('Missing resource.')
    const cmd = parent.command(path[path.length - 1]).description(description)
    cmd.addHelpText(
      'after',
      `\nExamples:\n${examples.map((example) => `  shotgrid ${example.join(' ')}`).join('\n')}`,
    )
    for (const arg of definition.arguments)
      cmd.argument(`[${arg.name}${arg.variadic ? '...' : ''}]`, arg.description)
    for (const option of definition.options) addOption(cmd, option.flag, option.description)
    cmd.action(async () => {
      meta.command = path.join(' ')
      meta.mode = definition.mode
      const timeout = integer(root.opts().timeoutMs ?? '30000', 'timeoutMs')
      if (timeout < 1 || timeout > 2147483647)
        throw new InputError('Expected 1–2147483647 milliseconds.', 'timeoutMs')
      const values: Record<string, unknown> = { ...cmd.opts() }
      for (const [index, arg] of definition.arguments.entries()) {
        if (cmd.processedArgs[index] !== undefined) values[arg.name] = cmd.processedArgs[index]
      }
      for (const { flag, encoding } of definition.options) {
        const name = flag.slice(2).split(' ')[0]
        const value = values[name]
        if (typeof value !== 'string') continue
        if (encoding === 'integer') values[name] = integer(value, name)
        if (encoding === 'csv') values[name] = value.split(',').map((field) => field.trim())
      }
      let request: unknown = values
      if (definition.mode === 'validate') {
        const { input, validate, ...inline } = values
        if (!validate)
          throw new InputError('Offline only. Pass --validate to check the request.', 'validate')
        if (input !== undefined && Object.keys(inline).length)
          throw new InputError('Do not mix --input with query arguments.', 'input')
        request = typeof input === 'string' ? await readInput(input, timeout) : inline
      }
      const controller = new AbortController()
      const interrupt = () => controller.abort(cancelled())
      const startDeadline = () =>
        setTimeout(
          () =>
            controller.abort(
              new InputError('Operation timed out.', undefined, 'DEADLINE_EXCEEDED'),
            ),
          timeout,
        ).unref()
      let timer = startDeadline()
      process.once('SIGINT', interrupt)
      try {
        const result = await definition.run(request, {
          signal: controller.signal,
          timeoutMs: timeout,
          prompt:
            !json && root.opts().input !== false && process.stdin.isTTY && process.stderr.isTTY
              ? async (question, secret = false) => {
                  clearTimeout(timer)
                  try {
                    return await ask(question, secret, controller.signal)
                  } finally {
                    timer = startDeadline()
                  }
                }
              : undefined,
        })
        controller.signal.throwIfAborted()
        success(definition.output.parse(result.data), result.meta, result.text)
      } catch (error) {
        controller.signal.throwIfAborted()
        throw error
      } finally {
        process.removeListener('SIGINT', interrupt)
        clearTimeout(timer)
      }
    })
  }
  for (const group of [root, ...resources.values()]) {
    group.allowExcessArguments(true).action(() => {
      if (group.args.length)
        throw new InputError(
          'Unknown command. Run shotgrid commands --json.',
          'path',
          'UNKNOWN_COMMAND',
        )
      group.outputHelp()
    })
  }
  await root.parseAsync(argv, { from: 'user' })
}

main().catch((error) => {
  if (error instanceof CommanderError && error.exitCode === 0) return
  const failure =
    error instanceof InputError
      ? error
      : error instanceof CommanderError
        ? new InputError('Invalid arguments. Check --help for accepted options.')
        : new InputError('An internal error occurred.', undefined, 'INTERNAL_ERROR')
  const { code, path, message } = failure
  const exitCodes: Record<string, number> = {
    INTERNAL_ERROR: 1,
    AUTH_REQUIRED: 3,
    CONFIG_INVALID: 3,
    AUTH_STORAGE_UNAVAILABLE: 3,
    DEADLINE_EXCEEDED: 6,
    REQUEST_FAILED: 6,
    OPERATION_CANCELLED: 130,
  }
  process.exitCode = exitCodes[code] ?? 2
  const recovery =
    process.exitCode === 3
      ? { action: 'inspect_command', command: ['describe', 'auth', 'status', '--json'] }
      : meta.command
        ? { action: 'inspect_command', command: ['describe', ...meta.command.split(' '), '--json'] }
        : { action: 'inspect_command', command: ['commands', '--json'] }
  if (json)
    console.error(
      JSON.stringify({
        ok: false,
        error: { code, message, path, retryable: false, recovery },
        meta: { ...meta, status: 'failed' },
      }),
    )
  else console.error(`${code}: ${path ? `${path}: ` : ''}${message}`)
})
