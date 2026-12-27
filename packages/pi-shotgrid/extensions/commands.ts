import type { ShotGridExtensionConfig, ShotGridSlashCommandSpec } from './config.ts'
import { execCliCommand, FALLBACK_CONTRACT, loadCliContract } from './contract.ts'
import { GuardErrors } from './errors.ts'
import { parseShotGridInvocation } from './invocation.ts'
import { authorizeDirectCall } from './policy.ts'
import { presentCliOutput } from './present.ts'
import { formatPreviewSummary, runPreview } from './preview.ts'
import { clipOutput, hasFlag, insertFlagsBeforeTerminator, tokenizeShellCommand } from './shell.ts'
import type { GuardState, PiExtensionContext } from './types.ts'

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

  const segments = trimmed ? tokenizeShellCommand(trimmed) : []
  if (segments.length > 1) {
    return {
      ok: false,
      message: `/${spec.name} accepts a single command invocation without shell separators (; | &).`,
    }
  }
  const parsedArgs = segments[0] ?? []
  const args = [...config.cli.prefixArgs, ...spec.cliPath, ...parsedArgs]
  const flagOpts = {
    optionsWithValue: FALLBACK_CONTRACT.optionsWithValue,
    shortValueFlags: new Set(config.policy.shortValueFlags),
  }
  const hasInputFile = hasFlag(parsedArgs, ['-f', '--input'], flagOpts)
  const injectedFlags: string[] = []

  if (
    spec.projectScoped &&
    config.cli.autoApplyProject &&
    state.projectId !== undefined &&
    !hasInputFile &&
    !hasFlag(parsedArgs, ['-p', '--project'], flagOpts)
  ) {
    injectedFlags.push('-p', String(state.projectId))
  }

  if (spec.defaultLimit && !hasInputFile && !hasFlag(parsedArgs, ['--limit'], flagOpts)) {
    injectedFlags.push('--limit', String(config.cli.defaultFindLimit))
  }
  if (!hasFlag(parsedArgs, ['--json', '-o', '--output'], flagOpts)) {
    injectedFlags.push('--json')
  }
  insertFlagsBeforeTerminator(args, injectedFlags)

  return { ok: true, args }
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
        `Unable to parse ShotGrid invocation for "/${spec.name}" (${spec.cliPath.join(' ')}).`,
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
      if (
        !hasFlag(finalArgs, ['-y', '--yes'], {
          optionsWithValue: contract.optionsWithValue,
          shortValueFlags: new Set(config.policy.shortValueFlags),
        })
      ) {
        insertFlagsBeforeTerminator(finalArgs, ['-y'])
      }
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
