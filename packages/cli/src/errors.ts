import type { Outcome, Recovery } from './types.js'

export type ErrorCode =
  | 'INTERNAL_ERROR'
  | 'INVALID_INPUT'
  | 'UNKNOWN_COMMAND'
  | 'INVALID_FIELD_VALUE'
  | 'INTERACTION_REQUIRED'
  | 'AUTH_REQUIRED'
  | 'CONFIG_INVALID'
  | 'AUTH_STORAGE_UNAVAILABLE'
  | 'READ_ONLY'
  | 'CONFIRMATION_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'DEADLINE_EXCEEDED'
  | 'REQUEST_FAILED'
  | 'WRITE_OUTCOME_UNKNOWN'
  | 'OPERATION_CANCELLED'

export const EXIT_CODES: Readonly<Record<ErrorCode, number>> = {
  INTERNAL_ERROR: 1,
  INVALID_INPUT: 2,
  UNKNOWN_COMMAND: 2,
  INVALID_FIELD_VALUE: 2,
  INTERACTION_REQUIRED: 2,
  AUTH_REQUIRED: 3,
  CONFIG_INVALID: 3,
  AUTH_STORAGE_UNAVAILABLE: 3,
  READ_ONLY: 4,
  CONFIRMATION_REQUIRED: 4,
  FORBIDDEN: 4,
  NOT_FOUND: 5,
  DEADLINE_EXCEEDED: 6,
  REQUEST_FAILED: 6,
  WRITE_OUTCOME_UNKNOWN: 7,
  OPERATION_CANCELLED: 130,
}

export interface CliErrorOptions {
  hint?: string
  retryable?: boolean
  outcome?: Outcome
  recovery?: Recovery
}

export class CliError extends Error {
  readonly path?: string
  readonly code: ErrorCode
  readonly hint?: string
  readonly retryable: boolean
  readonly outcome?: Outcome
  readonly recovery?: Recovery

  constructor(
    message: string,
    path?: string,
    code: ErrorCode = 'INVALID_INPUT',
    options: CliErrorOptions = {},
  ) {
    super(message)
    this.name = 'CliError'
    this.path = path
    this.code = code
    this.hint = options.hint
    this.retryable = options.retryable ?? false
    this.outcome = options.outcome
    this.recovery = options.recovery
  }

  withOutcome(outcome: Outcome): CliError {
    if (this.outcome === outcome) return this
    return new CliError(this.message, this.path, this.code, {
      hint: this.hint,
      retryable: this.retryable,
      outcome,
      recovery: this.recovery,
    })
  }
}

export const CliErrors = {
  invalidInput(message: string, path?: string, options?: CliErrorOptions) {
    return new CliError(message, path, 'INVALID_INPUT', options)
  },
  invalidField(message: string, path?: string, options?: CliErrorOptions) {
    return new CliError(message, path, 'INVALID_FIELD_VALUE', options)
  },
  unknownCommand(message: string, path: string, hint?: string) {
    return new CliError(message, path, 'UNKNOWN_COMMAND', { hint })
  },
  authRequired(
    message = 'Run shotgrid auth login or provide fresh ShotGrid credentials.',
    options?: CliErrorOptions,
  ) {
    return new CliError(message, undefined, 'AUTH_REQUIRED', options)
  },
  configInvalid(message: string, path?: string) {
    return new CliError(message, path, 'CONFIG_INVALID')
  },
  storageUnavailable(message = 'Local authentication storage is unavailable or invalid.') {
    return new CliError(message, undefined, 'AUTH_STORAGE_UNAVAILABLE')
  },
  readOnly(options?: CliErrorOptions) {
    return new CliError(
      'Remote writes are blocked because read-only mode is active (--read-only or SHOTGRID_READ_ONLY).',
      undefined,
      'READ_ONLY',
      {
        outcome: 'not_attempted',
        hint: 'You can still preview changes safely with --dry-run (-n) or --dry-run --diff.',
        ...options,
      },
    )
  },
  confirmationRequired(targetLabel: string, destructive = false) {
    return new CliError(
      `Confirmation is required to ${destructive ? 'retire' : 'modify'} ${targetLabel} in non-interactive mode.`,
      'yes',
      'CONFIRMATION_REQUIRED',
      {
        outcome: 'not_attempted',
        hint: 'Preview with --dry-run (-n) [--diff] first, then pass --yes (-y) once approved by the user.',
      },
    )
  },
  forbidden(message: string, options?: CliErrorOptions) {
    return new CliError(message, undefined, 'FORBIDDEN', options)
  },
  notFound(message: string, path?: string, options?: CliErrorOptions) {
    return new CliError(message, path, 'NOT_FOUND', options)
  },
  deadlineExceeded(message = 'Operation timed out.', path?: string, options?: CliErrorOptions) {
    return new CliError(message, path, 'DEADLINE_EXCEEDED', options)
  },
  requestFailed(message: string, options?: CliErrorOptions) {
    return new CliError(message, undefined, 'REQUEST_FAILED', options)
  },
  writeOutcomeUnknown(target: string, recovery: Recovery) {
    return new CliError(
      `No confirmed receipt was received from ShotGrid after sending the change for ${target}.`,
      undefined,
      'WRITE_OUTCOME_UNKNOWN',
      {
        outcome: 'unknown',
        retryable: false,
        hint: 'Do NOT re-run the write blindly. Verify current record state first.',
        recovery,
      },
    )
  },
  cancelled(message = 'Operation cancelled.', options?: CliErrorOptions) {
    return new CliError(message, undefined, 'OPERATION_CANCELLED', options)
  },
}

/** Tags any pre-dispatch CliError with `outcome: 'not_attempted'` without repetitive try/catch blocks. */
export async function guardPreWrite<T>(action: () => Promise<T> | T): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (error instanceof CliError) throw error.withOutcome('not_attempted')
    throw error
  }
}
