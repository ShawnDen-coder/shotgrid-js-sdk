#!/usr/bin/env node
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

function success(data: unknown, extra: Record<string, unknown> = {}) {
  const result = { ok: true, data, meta: { ...meta, ...extra, status: 'succeeded' } }
  if (json) console.log(JSON.stringify(result))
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

async function main() {
  const root = new Command('shotgrid')
    .description('Discover commands and validate ShotGrid requests offline. No network access.')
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
      const result = definition.run(request)
      success(definition.output.parse(result.data), result.meta)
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
  process.exitCode = code === 'INTERNAL_ERROR' ? 1 : code === 'DEADLINE_EXCEEDED' ? 6 : 2
  const recovery = meta.command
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
