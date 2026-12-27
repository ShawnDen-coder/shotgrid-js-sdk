import axios, { type AxiosInstance } from 'axios'
import { requestLimits } from '../http/options'
import { emitLog } from '../logging'
import type {
  AccessTokenResponse,
  AuthCredentials,
  AuthTokens,
  RequestLimits,
  SdkLogger,
} from '../types'
import { AuthServiceError, toAuthServiceError } from './errors'
import { encodeGrant } from './grants'
import { isAccessTokenResponse, toAuthTokens } from './tokens'

export interface TokenRequestOptions extends RequestLimits {
  signal?: AbortSignal
}
export interface AuthServiceOptions extends RequestLimits {
  baseUrl: string
  apiVersion?: 'v1' | 'v1.1'
  maxRetries?: number
  retryBaseDelayMs?: number
  httpClient?: AxiosInstance
  logger?: SdkLogger
}

const NON_RETRYABLE_AXIOS_CODES = new Set([
  'ERR_BAD_OPTION',
  'ERR_BAD_OPTION_VALUE',
  'ERR_BAD_REQUEST',
  'ERR_INVALID_URL',
  'ERR_FR_MAX_BODY_LENGTH_EXCEEDED',
  'ERR_FR_TOO_MANY_REDIRECTS',
  'ERR_NOT_SUPPORT',
  'ERR_CANCELED',
])

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '')
}

export class AuthService {
  private readonly limits: ReturnType<typeof requestLimits>
  private readonly logger?: SdkLogger
  private readonly tokenUrl: string
  private readonly httpClient: AxiosInstance
  private readonly maxRetries: number
  private readonly retryBaseDelayMs: number

  constructor(options: AuthServiceOptions) {
    this.limits = requestLimits(options)
    this.logger = options.logger
    const apiVersion = options.apiVersion ?? 'v1.1'
    const normalizedBaseUrl = normalizeBaseUrl(options.baseUrl)
    this.tokenUrl = `${normalizedBaseUrl}/api/${apiVersion}/auth/access_token`
    const rawMaxRetries = options.maxRetries ?? 2
    const rawRetryBaseDelayMs = options.retryBaseDelayMs ?? 300
    if (!Number.isFinite(rawMaxRetries)) {
      throw new TypeError('maxRetries must be a finite number.')
    }
    if (!Number.isFinite(rawRetryBaseDelayMs)) {
      throw new TypeError('retryBaseDelayMs must be a finite number.')
    }
    this.maxRetries = Math.max(0, rawMaxRetries)
    this.retryBaseDelayMs = Math.max(50, rawRetryBaseDelayMs)

    this.httpClient =
      options.httpClient ??
      axios.create({
        timeout: options.timeoutMs ?? 15_000,
      })
  }

  async authenticate(
    credentials: AuthCredentials,
    options?: TokenRequestOptions,
  ): Promise<AuthTokens> {
    return this.requestAccessToken(credentials, options)
  }

  async refresh(refreshToken: string, options?: TokenRequestOptions): Promise<AuthTokens> {
    const grant: Extract<AuthCredentials, { grantType: 'refresh_token' }> = {
      grantType: 'refresh_token',
      refreshToken,
    }
    return this.requestAccessToken(grant, options)
  }

  private async requestAccessToken(
    credentials: AuthCredentials,
    options: TokenRequestOptions = {},
  ): Promise<AuthTokens> {
    const payload = encodeGrant(credentials)
    // Refresh tokens are single-use; a lost response cannot safely be retried.
    const maxRetries = credentials.grantType === 'refresh_token' ? 0 : this.maxRetries
    const totalAttempts = maxRetries + 1

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        options.signal?.throwIfAborted()
        const tokens = await this.requestAccessTokenOnce(payload, options)
        if (attempt > 0) {
          emitLog(this.logger, 'info', 'ShotGrid auth succeeded after retry', {
            grantType: credentials.grantType,
            attempt: attempt + 1,
            totalAttempts,
          })
        }
        return tokens
      } catch (error) {
        options.signal?.throwIfAborted()
        const hasNextAttempt = attempt < maxRetries
        const retryable = AuthService.shouldRetry(error)
        if (!hasNextAttempt || !retryable) {
          emitLog(this.logger, 'error', 'ShotGrid auth request failed', {
            grantType: credentials.grantType,
            attempt: attempt + 1,
            totalAttempts,
            retryable,
            status: AuthService.getHttpStatus(error),
          })
          throw toAuthServiceError(error)
        }

        const delayMs = this.getRetryDelayMs(attempt)
        emitLog(this.logger, 'warn', 'ShotGrid auth request retry scheduled', {
          grantType: credentials.grantType,
          attempt: attempt + 1,
          nextAttempt: attempt + 2,
          totalAttempts,
          delayMs,
          status: AuthService.getHttpStatus(error),
        })

        await AuthService.sleep(delayMs, options.signal)
      }
    }

    throw new AuthServiceError('ShotGrid authentication failed after retries.')
  }

  private async requestAccessTokenOnce(
    payload: URLSearchParams,
    options: TokenRequestOptions,
  ): Promise<AuthTokens> {
    const response = await this.httpClient.post<AccessTokenResponse>(this.tokenUrl, payload, {
      ...this.limits,
      ...requestLimits(options),
      signal: options.signal,
      maxRedirects: 0,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    })

    if (!isAccessTokenResponse(response.data)) {
      throw new AuthServiceError('ShotGrid token response format is invalid.')
    }

    return toAuthTokens(response.data)
  }

  private getRetryDelayMs(attempt: number): number {
    const exponential = this.retryBaseDelayMs * 2 ** attempt
    const jitter = Math.floor(Math.random() * 100)
    return exponential + jitter
  }

  private static shouldRetry(error: unknown): boolean {
    if (!axios.isAxiosError(error)) {
      return false
    }

    if (!error.response) {
      if (error.code && NON_RETRYABLE_AXIOS_CODES.has(error.code)) return false
      if (
        error.code === 'ERR_BAD_RESPONSE' &&
        error.message.startsWith('maxContentLength size of ')
      ) {
        return false
      }
      return true
    }

    const status = error.response.status
    return status === 429 || status >= 500
  }

  private static getHttpStatus(error: unknown): number | undefined {
    if (axios.isAxiosError(error)) {
      return error.response?.status
    }
    return undefined
  }

  private static async sleep(ms: number, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer)
        reject(signal?.reason)
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort)
        resolve()
      }, ms)
      signal?.addEventListener('abort', abort, { once: true })
    })
  }
}
