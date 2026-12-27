import { extractShotGridError } from '../http/errors'

export class AuthServiceError extends Error {
  readonly status?: number
  readonly code?: number
  readonly title?: string
  readonly detail?: string
  readonly cause?: unknown

  constructor(
    message: string,
    options?: {
      status?: number
      code?: number
      title?: string
      detail?: string
      cause?: unknown
    },
  ) {
    super(message)
    this.name = 'AuthServiceError'
    this.status = options?.status
    this.code = options?.code
    this.title = options?.title
    this.detail = options?.detail
    Object.defineProperty(this, 'cause', {
      value: options?.cause,
      configurable: true,
      enumerable: false,
    })
  }
}

export function toAuthServiceError(error: unknown): AuthServiceError {
  if (error instanceof AuthServiceError) {
    return error
  }

  const extracted = extractShotGridError(error, 'ShotGrid authentication failed.')
  if (extracted) {
    return new AuthServiceError(extracted.message, {
      status: extracted.status,
      code: extracted.code,
      title: extracted.title,
      detail: extracted.detail,
      cause: error,
    })
  }

  return new AuthServiceError('Unexpected authentication error.', {
    cause: error,
  })
}
