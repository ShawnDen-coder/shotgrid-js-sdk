#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { Command, CommanderError, Option } from 'commander'
import { CliError, CliErrors, EXIT_CODES } from './errors.js'
import { parseNonNegativeInt } from './input.js'
import {
  formatCollection,
  formatHumanError,
  installStdoutPipeGuard,
  shouldUseColor,
} from './output.js'
import { truthyEnv } from './policy.js'
import {
  commands,
  entityVerbs,
  globalOptions,
  resourceDescriptions,
  unknownCommandHint,
} from './registry.js'
import {
  createProgressNotice,
  detectEarlyOutput,
  normalizeCliArgv,
  promptTerminal,
} from './terminal.js'
import type { ColorMode, OptionDefinition, OutputFormat, Recovery } from './types.js'

installStdoutPipeGuard()

const rawArgv = process.argv.slice(2)
const delimiterIndex = rawArgv.indexOf('--')
const headFlags = rawArgv.slice(0, delimiterIndex >= 0 ? delimiterIndex : rawArgv.length)
const early = detectEarlyOutput(headFlags)
let json = early.json
let colorMode: ColorMode = early.color

const meta: { contractVersion: number; command: string | null; mode: string } = {
  contractVersion: 1,
  command: null,
  mode: 'discover',
}

const helpChunks: string[] = []

function flushJsonHelp() {
  if (!json || helpChunks.length === 0) return
  const help = helpChunks.join('')
  helpChunks.length = 0
  emitSuccess({ help })
}

function readCliVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: string
    }
    return pkg.version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

function emitSuccess(
  data: unknown,
  extra: Record<string, unknown> = {},
  text?: string,
  renderOpts: { format?: OutputFormat; noHeaders?: boolean; quiet?: boolean } = {},
) {
  const effectiveMeta = { ...meta, ...extra, status: 'succeeded' }
  if (json) {
    console.log(JSON.stringify({ ok: true, data, meta: effectiveMeta }))
    return
  }
  if (text !== undefined) {
    if (text.length > 0 || (!renderOpts.noHeaders && !renderOpts.quiet)) console.log(text)
    return
  }
  if (Array.isArray(data)) {
    const rendered = formatCollection(
      data as Record<string, unknown>[],
      ['name', 'effect', 'description'],
      {
        outputFormat: renderOpts.format ?? 'auto',
        noHeaders: Boolean(renderOpts.noHeaders),
        quiet: Boolean(renderOpts.quiet),
        colorStdout: shouldUseColor(process.stdout, colorMode, false),
      },
    )
    if (rendered || (!renderOpts.noHeaders && !renderOpts.quiet)) console.log(rendered)
    return
  }
  console.log(JSON.stringify(data, null, 2))
}

function addOption(cmd: Command, definition: OptionDefinition) {
  const option = new Option(definition.flag, definition.description)
  const attr = option.attributeName()
  if (definition.repeatable) {
    option.argParser((val: string, prev: string[] = []) => {
      if (val.startsWith('--')) throw CliErrors.invalidInput('Expected an option value.', attr)
      return [...prev, val]
    })
    cmd.addOption(option)
    return
  }
  let seen = false
  cmd.addOption(option)
  cmd.on(`option:${option.name()}`, (value: unknown) => {
    if (typeof value === 'string' && value.startsWith('--'))
      throw CliErrors.invalidInput('Expected an option value.', attr)
    if (seen) throw CliErrors.invalidInput('Option must not be repeated.', attr)
    seen = true
  })
}

const validFormats = new Set<OutputFormat>(['auto', 'table', 'card', 'tsv', 'name', 'json'])
const validColors = new Set<ColorMode>(['auto', 'always', 'never'])

function resolveGlobalSettings(rootOpts: Record<string, unknown>) {
  const rawOutput = (rootOpts.output as string | undefined) ?? (json ? 'json' : 'auto')
  if (!validFormats.has(rawOutput as OutputFormat)) {
    throw CliErrors.invalidInput(
      `Expected output format table, card, tsv, name or json, got '${rawOutput}'.`,
      'output',
    )
  }
  const outputFormat = rawOutput as OutputFormat
  json = outputFormat === 'json'

  const rawColor =
    rootOpts.color === false ? 'never' : ((rootOpts.color as string | undefined) ?? colorMode)
  if (!validColors.has(rawColor as ColorMode)) {
    throw CliErrors.invalidInput(
      `Expected --color auto, always or never, got '${String(rawColor)}'.`,
      'color',
    )
  }
  colorMode = rawColor as ColorMode

  const timeoutSource = rootOpts.timeoutMs ?? process.env.SHOTGRID_TIMEOUT_MS ?? '30000'
  const timeout = parseNonNegativeInt(String(timeoutSource), 'timeoutMs')
  if (timeout < 1 || timeout > 2147483647)
    throw CliErrors.invalidInput('Expected 1–2147483647 milliseconds.', 'timeoutMs')

  return {
    outputFormat,
    timeout,
    readOnly: Boolean(rootOpts.readOnly) || truthyEnv(process.env.SHOTGRID_READ_ONLY),
    noHeaders: rootOpts.headers === false,
    quiet: Boolean(rootOpts.quiet),
    verbose: Boolean(rootOpts.verbose) && !json,
    allowPrompt: rootOpts.input !== false,
  }
}

async function main() {
  const version = readCliVersion()
  const argv = normalizeCliArgv(rawArgv, entityVerbs)

  if (headFlags.includes('-V') || headFlags.includes('--version')) {
    const versionRoot = new Command('shotgrid')
      .exitOverride()
      .allowUnknownOption(true)
      .allowExcessArguments(true)
    for (const [flag, description] of globalOptions) addOption(versionRoot, { flag, description })
    versionRoot.parse(rawArgv, { from: 'user' })
    resolveGlobalSettings(versionRoot.opts())
    meta.command = 'version'
    meta.mode = 'discover'
    emitSuccess(
      { name: 'shotgrid-cli', version, contractVersion: 1, node: process.versions.node },
      {},
      `shotgrid-cli/${version} (contract v1, node ${process.versions.node})`,
    )
    return
  }

  const root = new Command('shotgrid')
    .description(
      'Query, inspect schema and safely update ShotGrid entities from terminals and AI agents.',
    )
    .exitOverride()
    .showSuggestionAfterError(false)
    .helpCommand(false)
    .addOption(new Option('-V, --version', 'Show CLI and contract version.'))
    .configureOutput({
      writeOut: (help) => {
        if (json) helpChunks.push(help)
        else process.stdout.write(help)
      },
      writeErr: () => {},
    })
    .addHelpText(
      'after',
      [
        '',
        'Common workflows:',
        '  shotgrid entities -p 91                       List available entity types',
        '  shotgrid explain Task.task_assignees -p 91    Inspect field schema & valid types',
        '  shotgrid get Task/123                         Read one record by Type/ID',
        '  shotgrid find Task -p 91 -w sg_status_list=ip Search records with inline filters',
        '  shotgrid update Task/123 --set sg_status_list=ip -n --diff',
        '                                                Preview field changes before writing',
        '',
        'Agent discovery:',
        '  shotgrid commands --json',
        '  shotgrid inspect find --json',
      ].join('\n'),
    )

  for (const [flag, description] of globalOptions) addOption(root, { flag, description })
  root.addOption(new Option('--no-color', 'Disable ANSI colors.').hideHelp())
  root.configureHelp({ showGlobalOptions: true })

  const resources = new Map<string, Command>()
  for (const [name, description] of resourceDescriptions) {
    resources.set(name, root.command(name).description(description))
  }

  for (const definition of commands) {
    const parent = definition.path.length === 1 ? root : resources.get(definition.path[0])
    if (!parent) throw new Error('Missing resource.')
    const cmd = parent
      .command(definition.path[definition.path.length - 1])
      .description(definition.description)
    for (const alias of definition.aliases ?? []) cmd.alias(alias)
    cmd.addHelpText(
      'after',
      `\nExamples:\n${definition.examples.map((ex) => `  shotgrid ${ex.join(' ')}`).join('\n')}`,
    )
    for (const arg of definition.arguments)
      cmd.argument(`[${arg.name}${arg.variadic ? '...' : ''}]`, arg.description)
    for (const option of definition.options) addOption(cmd, option)

    cmd.action(async () => {
      meta.command = definition.path.join(' ')
      meta.mode = definition.mode
      const settings = resolveGlobalSettings(root.opts())

      const values: Record<string, unknown> = { ...cmd.opts() }
      for (const [index, arg] of definition.arguments.entries()) {
        if (cmd.processedArgs[index] !== undefined) values[arg.name] = cmd.processedArgs[index]
      }
      for (const opt of definition.options) {
        const attr = new Option(opt.flag, opt.description).attributeName()
        const value = values[attr]
        if (typeof value !== 'string') continue
        if (opt.encoding === 'integer') values[attr] = parseNonNegativeInt(value, attr)
      }

      const interactive =
        !json &&
        settings.allowPrompt &&
        !truthyEnv(process.env.CI) &&
        process.env.TERM !== 'dumb' &&
        Boolean(process.stdin.isTTY) &&
        Boolean(process.stderr.isTTY) &&
        values.input !== '-'

      const controller = new AbortController()
      const interrupt = () => controller.abort(CliErrors.cancelled())
      const startDeadline = () =>
        setTimeout(() => controller.abort(CliErrors.deadlineExceeded()), settings.timeout).unref()
      let timer = startDeadline()

      const progress = createProgressNotice(
        definition.requiresAuth &&
          !values.validate &&
          !(values.dryRun && !values.diff) &&
          !json &&
          !settings.quiet &&
          Boolean(process.stderr.isTTY) &&
          process.env.TERM !== 'dumb',
        meta.command,
      )

      const startedAt = Date.now()
      if (settings.verbose) {
        process.stderr.write(`[shotgrid] command=${meta.command} timeoutMs=${settings.timeout}\n`)
      }

      // Use once() so a second Ctrl-C immediately triggers OS termination.
      process.once('SIGINT', interrupt)
      try {
        const result = await definition.run(values, {
          signal: controller.signal,
          timeoutMs: settings.timeout,
          outputFormat: settings.outputFormat,
          noHeaders: settings.noHeaders,
          quiet: settings.quiet,
          colorStdout: shouldUseColor(process.stdout, colorMode, json),
          stdoutIsTTY: Boolean(process.stdout.isTTY),
          readOnly: settings.readOnly,
          yes: Boolean(values.yes),
          interactive,
          prompt: interactive
            ? async (question, secret = false) => {
                progress.clear()
                clearTimeout(timer)
                try {
                  return await promptTerminal(question, secret, controller.signal)
                } finally {
                  timer = startDeadline()
                }
              }
            : undefined,
        })
        controller.signal.throwIfAborted()
        if (typeof result.meta?.mode === 'string') meta.mode = result.meta.mode
        if (settings.verbose) {
          process.stderr.write(`[shotgrid] completed in ${Date.now() - startedAt}ms\n`)
        }
        emitSuccess(definition.output.parse(result.data), result.meta, result.text, {
          format: settings.outputFormat,
          noHeaders: settings.noHeaders,
          quiet: settings.quiet,
        })
      } catch (error) {
        if (error instanceof CliError && error.outcome) throw error
        controller.signal.throwIfAborted()
        throw error
      } finally {
        process.removeListener('SIGINT', interrupt)
        clearTimeout(timer)
        progress.clear()
      }
    })
  }

  for (const group of [root, ...resources.values()]) {
    group.allowExcessArguments(true).action(() => {
      if (group.args.length) {
        const attempt = group === root ? group.args[0] : `${group.name()} ${group.args[0]}`
        throw CliErrors.unknownCommand(
          `Unknown command '${attempt}'.`,
          'path',
          unknownCommandHint(attempt),
        )
      }
      group.outputHelp()
    })
  }

  await root.parseAsync(argv, { from: 'user' })
  flushJsonHelp()
}

main().catch((error) => {
  if (error instanceof CommanderError && error.exitCode === 0) {
    flushJsonHelp()
    return
  }
  const failure =
    error instanceof CliError
      ? error
      : error instanceof CommanderError
        ? CliErrors.invalidInput('Invalid arguments. Check --help for accepted options.')
        : new CliError('An internal error occurred.', undefined, 'INTERNAL_ERROR')

  process.exitCode = EXIT_CODES[failure.code] ?? 2

  const defaultRecovery: Recovery =
    process.exitCode === 3
      ? { action: 'inspect_auth', command: ['auth', 'status', '--json'] }
      : meta.command
        ? { action: 'inspect_command', command: ['inspect', ...meta.command.split(' '), '--json'] }
        : { action: 'inspect_command', command: ['commands', '--json'] }
  const recovery = failure.recovery ?? defaultRecovery

  const status =
    failure.code === 'WRITE_OUTCOME_UNKNOWN'
      ? 'unknown'
      : failure.code === 'OPERATION_CANCELLED'
        ? 'cancelled'
        : 'failed'

  const failureMeta: Record<string, unknown> = {
    ...meta,
    status,
    ...(failure.outcome ? { outcome: failure.outcome } : {}),
  }

  if (json) {
    console.error(
      JSON.stringify({
        ok: false,
        error: {
          code: failure.code,
          message: failure.message,
          ...(failure.path ? { path: failure.path } : {}),
          ...(failure.hint ? { hint: failure.hint } : {}),
          retryable: failure.retryable,
          recovery,
        },
        meta: failureMeta,
      }),
    )
  } else {
    console.error(
      formatHumanError(failure, recovery, shouldUseColor(process.stderr, colorMode, false)),
    )
  }
})
