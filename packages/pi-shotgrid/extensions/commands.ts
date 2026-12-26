import type { ShotGridExtensionConfig, ShotGridSlashCommandSpec } from './config.ts'
import { execCliCommand, loadCliContract } from './contract.ts'
import { GuardErrors } from './errors.ts'
import { parseShotGridInvocation } from './invocation.ts'
import { authorizeDirectCall } from './policy.ts'
import { presentCliOutput } from './present.ts'
import { formatPreviewSummary, runPreview } from './preview.ts'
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
  if (!hasFlag(parsedArgs, ['--json', '-o', '--output'])) {
    args.push('--json')
  }

  return { ok: true, args }
}

function clipOutput(text: string, maxChars: number): string {
  const clean = stripControlChars(text.trim())
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 3))}...`
}

/**
 * Runs a configured ShotGrid CLI slash command directly in Pi without burning
 * LLM tokens. Mutating commands enforce SG:RO and preview+confirm approval.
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

  const finalArgs = [...built.args]
  let approvedWrite = false

  if (spec.mutating) {
    const contract = await loadCliContract(
      config.cli.executable,
      config.cli.prefixArgs,
      ctx.cwd,
      undefined,
      {
        discoveryTimeoutMs: config.cli.discoveryTimeoutMs,
        inspectConcurrency: config.cli.inspectConcurrency,
      },
    )
    const inv = parseShotGridInvocation(
      [config.cli.executable, ...finalArgs],
      contract,
      config.policy,
      { trustedExecutable: true, prefixLength: config.cli.prefixArgs.length },
    )
    if (!inv) {
      ctx.ui.notify(
        GuardErrors.readOnlyBlocked(spec.cliPath.join(' '), '-n --json').toBlockResult().reason,
        'error',
      )
      return
    }

    const auth = authorizeDirectCall(inv, state, ctx.hasUI, contract, config.policy)
    if (auth.action === 'block') {
      ctx.ui.notify(auth.error.toBlockResult().reason, 'warning')
      return
    }
    if (auth.action === 'askConfirm') {
      const preview = await runPreview(
        inv,
        ctx.cwd,
        contract,
        config.policy,
        config.cli.commandTimeoutMs,
      )
      const confirmed = await ctx.ui.confirm(
        'ShotGrid Write Approval',
        `${formatPreviewSummary(inv, preview)}\n\nExecute /${spec.name}?`,
      )
      if (!confirmed) {
        ctx.ui.notify(GuardErrors.userRejected().toBlockResult().reason, 'info')
        return
      }
      approvedWrite = true
      if (!hasFlag(finalArgs, ['-y', '--yes'])) finalArgs.push('-y')
    }
  }

  const result = await execCliCommand(
    config.cli.executable,
    finalArgs,
    ctx.cwd,
    config.cli.commandTimeoutMs,
    { readOnly: !approvedWrite },
  )

  if (result.ok) {
    const presented = presentCliOutput(result.stdout || '(no output)', {
      format: spec.format ?? config.cli.defaultFormat,
      maxChars: config.cli.maxOutputChars,
    })
    ctx.ui.notify(presented.text, 'info')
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
