import axios, { type AxiosInstance } from 'axios'
import type { TokenManager } from '../auth/token-manager'
import type { OperationOptions } from '../types'
import { ShotGridClientError } from '../types/client-error'
import { toClientError } from './errors'
import { requestLimits, waitForAuth } from './options'
import { validateApiPath } from './paths'

export interface RequestOptions extends OperationOptions {
  data?: unknown
  params?: Record<string, unknown>
  contentType?: string
  responseType?: 'arraybuffer' | 'json'
}

/** Authorized transport. Never retries ambiguous write/network failures. */
export class Transport {
  private readonly httpClient: AxiosInstance
  private readonly tokens: TokenManager

  private readonly defaults: OperationOptions

  constructor(httpClient: AxiosInstance, tokens: TokenManager, defaults: OperationOptions = {}) {
    this.defaults = defaults
    this.httpClient = httpClient
    this.tokens = tokens
  }

  private async acquireTokens(
    signal?: AbortSignal,
    rejectedToken?: string,
  ): Promise<Awaited<ReturnType<TokenManager['getTokens']>>> {
    try {
      return await waitForAuth(() => this.tokens.getTokens(rejectedToken), signal)
    } catch (error) {
      if (error instanceof ShotGridClientError)
        throw new ShotGridClientError(error.message, {
          kind: error.kind,
          status: error.status,
          code: error.code,
          title: error.title,
          detail: error.detail,
          outcome: 'not_sent',
          cause: error.cause,
        })
      throw error
    }
  }

  async request<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
    validateApiPath(path)
    const limits = requestLimits(this.defaults, options)
    const replay = options?.authReplay ?? this.defaults.authReplay ?? 'always'
    const read =
      ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) ||
      (method.toUpperCase() === 'POST' && /^\/entity\/[^/]+\/_(search|summarize)$/.test(path))
    const canReplay = replay === 'always' || (replay === 'read-only' && read)
    const signal = options?.signal
    let tokens = await this.acquireTokens(signal)
    for (let attempt = 0; attempt < 2; attempt++) {
      // Check abort before entering try so pre-send aborts are never misclassified as outcome: 'unknown'.
      signal?.throwIfAborted()
      try {
        const response = await this.httpClient.request<T>({
          ...limits,
          ...(options?.responseType ? { responseType: options.responseType } : {}),
          method,
          signal: options?.signal,
          url: path,
          params: options?.params,
          data: options?.data,
          maxRedirects: 0,
          headers: {
            Authorization: `${tokens.tokenType} ${tokens.accessToken}`,
            ...(options?.contentType ? { 'Content-Type': options.contentType } : {}),
          },
        })
        return response.data
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 401) {
          const rejected: string = tokens.accessToken
          this.tokens.rejectToken(rejected)
          if (attempt === 0 && canReplay) {
            tokens = await this.acquireTokens(signal, rejected)
            continue
          }
        }
        throw toClientError(error)
      }
    }
    throw new ShotGridClientError('Request failed.', { kind: 'unexpected' })
  }
}
