export type ShotGridClientErrorKind = 'auth_failed' | 'http_error' | 'unexpected'

export class ShotGridClientError extends Error {
  /** Absence of a confirmed response never implies that replay is safe. */
  readonly outcome: 'not_sent' | 'unknown'
  readonly kind: ShotGridClientErrorKind
  readonly status?: number
  readonly code?: number
  readonly title?: string
  readonly detail?: string
  readonly cause?: unknown

  constructor(
    message: string,
    options: {
      outcome?: 'not_sent' | 'unknown'
      kind: ShotGridClientErrorKind
      status?: number
      code?: number
      title?: string
      detail?: string
      cause?: unknown
    },
  ) {
    super(message)
    this.name = 'ShotGridClientError'
    this.kind = options.kind
    this.outcome = options.outcome ?? 'unknown'
    this.status = options.status
    this.code = options.code
    this.title = options.title
    this.detail = options.detail
    Object.defineProperty(this, 'cause', {
      value: options.cause,
      configurable: true,
      enumerable: false,
    })
  }
}
