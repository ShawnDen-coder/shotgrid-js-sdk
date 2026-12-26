import type { ShotGridExtensionConfig, ShotGridSlashCommandSpec } from './config.ts'
import { execCliCommand } from './contract.ts'
import { stripControlChars, tokenizeShellCommand } from './shell.ts'
import type { GuardState, PiExtensionContext } from './types.ts'

function hasFlag(tokens: string[], names: string[]): boolean {
  return tokens.some((token) =>
    names.some((name) => token === name || token.startsWith(`${name}=`)),
  )
}

/**
 * Builds the exact ShotGrid CLI argument list for a configured slash command,
 * applying default project context and bounded limit when configured.
 */
export function buildSlashCliArgs(
  spec: ShotGridSlashCommandSpec,
  rawArgs: string,
  state: GuardState,
  config: ShotGridExtensionConfig,
): { ok: true; args: string[] } | { ok: false; message: string } {
  const trimmed = rawArgs.trim()
  if (spec.requiresArgs && !trimmed) {
    return { ok: false, message: spec.usage ?? `Usage: /${spec.name} <args>` }
  }

  const parsedArgs = trimmed ? tokenizeShellCommand(trimmed).flat() : []
  const args = [...config.cli.prefixArgs, ...spec.cliPath, ...parsedArgs]

  if (
    spec.projectScoped &&
    config.cli.autoApplyProject &&
    state.projectId !== undefined &&
    !hasFlag(parsedArgs, ['-p', '--project'])
  ) {
    args.push('-p', String(state.projectId))
  }

  if (spec.defaultLimit && !hasFlag(parsedArgs, ['--limit'])) {
    args.push('--limit', String(config.cli.defaultFindLimit))
  }

  return { ok: true, args }
}

function clipOutput(text: string, maxChars: number): string {
  const clean = stripControlChars(text.trim())
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 3))}...`
}

/**
 * Runs a configured read-only ShotGrid CLI slash command directly in Pi
 * without burning LLM tokens.
 */
export async function executeSlashCliCommand(
  spec: ShotGridSlashCommandSpec,
  rawArgs: string,
  ctx: PiExtensionContext,
  state: GuardState,
  config: ShotGridExtensionConfig,
): Promise<void> {
  const built = buildSlashCliArgs(spec, rawArgs, state, config)
  if (!built.ok) {
    ctx.ui.notify(built.message, 'warning')
    return
  }

  const result = await execCliCommand(
    config.cli.executable,
    built.args,
    ctx.cwd,
    config.cli.commandTimeoutMs,
  )

  if (result.ok) {
    const output = clipOutput(result.stdout || '(no output)', config.cli.maxOutputChars)
    ctx.ui.notify(output, 'info')
    return
  }

  const message = clipOutput(
    result.stderr ||
      result.stdout ||
      result.error ||
      `Command exited with code ${result.exitCode}.`,
    config.cli.maxOutputChars,
  )
  ctx.ui.notify(message, 'error')
}
