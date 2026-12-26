export type ShotGridEffect = 'read' | 'write' | 'destructive' | 'auth' | 'unknown'

export type GuardErrorCode =
  | 'OPAQUE_SHELL_WRAPPER'
  | 'READ_ONLY_OVERRIDE'
  | 'READ_ONLY_BLOCKED'
  | 'CONFIRMATION_REQUIRED'
  | 'NON_INTERACTIVE_BLOCKED'
  | 'USER_REJECTED'

export interface GuardState {
  readOnly: boolean
  projectId?: number
}

export interface CliContract {
  source: 'dynamic' | 'fallback'
  effects: Readonly<Record<string, ShotGridEffect>>
  dryRunVerbs: ReadonlySet<string>
  diffVerbs: ReadonlySet<string>
  optionsWithValue: ReadonlySet<string>
}

export interface ShotGridFlags {
  validate: boolean
  dryRun: boolean
  diff: boolean
  yes: boolean
  readOnly: boolean
  json: boolean
  hasInputFile: boolean
  inputUsesStdin: boolean
}

export interface ShotGridInvocation {
  executable: string
  prefixArgs: string[]
  rawArgs: string[]
  verb: string
  target?: string
  effect: ShotGridEffect
  flags: ShotGridFlags
  envOverrides: Record<string, string>
  rawSegment: string
}

export type GuardDecision =
  | { action: 'allow' }
  | { action: 'block'; code: GuardErrorCode; reason: string; hint?: string }
  | { action: 'confirm'; invocations: ShotGridInvocation[]; reason: string }

export interface PreviewExecutionResult {
  ok: boolean
  exitCode: number
  stdout: string
  stderr: string
  error?: string
}

export interface PreviewDiffEntry {
  field?: string
  observed?: unknown
  proposed?: unknown
  mode?: string
}

export interface PreviewEnvelope {
  ok?: boolean
  data?: {
    target?: { type?: string; id?: number }
    diff?: PreviewDiffEntry[]
    data?: Record<string, unknown>
    plan?: Record<string, unknown>
  }
  error?: {
    code?: string
    message?: string
    hint?: string
  }
}

/**
 * Minimal structural types matching `@mariozechner/pi-coding-agent` ExtensionAPI.
 * Keeping these structural avoids adding runtime/dev dependencies to the root workspace.
 */
export interface PiUIContext {
  confirm(title: string, message: string): Promise<boolean>
  notify(message: string, type?: 'info' | 'warning' | 'error'): void
  setStatus(key: string, text: string | undefined): void
}

export interface PiExtensionContext {
  hasUI: boolean
  cwd: string
  ui: PiUIContext
}

export interface PiToolCallEvent {
  toolName: string
  input: Record<string, unknown>
}

export type PiToolCallResult = { block: true; reason: string } | undefined

export interface PiBeforeAgentStartEvent {
  systemPrompt: string
}

export interface PiExtensionAPI {
  on(
    event: 'session_start',
    handler: (event: unknown, ctx: PiExtensionContext) => void | Promise<void>,
  ): void
  on(
    event: 'before_agent_start',
    handler: (
      event: PiBeforeAgentStartEvent,
      ctx: PiExtensionContext,
    ) => { systemPrompt: string } | undefined | Promise<{ systemPrompt: string } | undefined>,
  ): void
  on(
    event: 'tool_call',
    handler: (
      event: PiToolCallEvent,
      ctx: PiExtensionContext,
    ) => PiToolCallResult | Promise<PiToolCallResult>,
  ): void
  registerCommand(
    name: string,
    options: {
      description: string
      handler: (args: string, ctx: PiExtensionContext) => void | Promise<void>
    },
  ): void
}
