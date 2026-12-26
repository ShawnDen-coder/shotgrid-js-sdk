import type { GuardErrorCode } from './types.ts'

export class GuardError extends Error {
  readonly code: GuardErrorCode
  readonly hint?: string

  constructor(code: GuardErrorCode, message: string, hint?: string) {
    super(message)
    this.name = 'GuardError'
    this.code = code
    this.hint = hint
  }

  toBlockResult(): { block: true; reason: string } {
    return {
      block: true,
      reason: this.hint
        ? `[${this.code}] ${this.message} ${this.hint}`
        : `[${this.code}] ${this.message}`,
    }
  }
}

export const GuardErrors = {
  opaqueShellWrapper(): GuardError {
    return new GuardError(
      'OPAQUE_SHELL_WRAPPER',
      'Blocked dynamic or nested shell wrapper (eval/iex/bash -c/pwsh -Command/cmd /c) invoking shotgrid.',
      'Run shotgrid directly so the guard can inspect and preview it.',
    )
  },

  readOnlyOverride(): GuardError {
    return new GuardError(
      'READ_ONLY_OVERRIDE',
      'ShotGrid guard is in read-only mode (SHOTGRID_READ_ONLY=1); overriding SHOTGRID_READ_ONLY is blocked.',
      'Run /sg-ro off to enable write approvals.',
    )
  },

  readOnlyBlocked(label: string, previewHint: string): GuardError {
    return new GuardError(
      'READ_ONLY_BLOCKED',
      `ShotGrid read-only guard blocked "${label}".`,
      `Preview with "${previewHint}" first, or run /sg-ro off to allow write approvals.`,
    )
  },

  nonInteractiveBlocked(reason: string): GuardError {
    return new GuardError(
      'NON_INTERACTIVE_BLOCKED',
      reason,
      'Blocked in non-interactive mode without UI confirmation.',
    )
  },

  userRejected(): GuardError {
    return new GuardError(
      'USER_REJECTED',
      'User rejected ShotGrid write operation in approval dialog.',
    )
  },
} as const
