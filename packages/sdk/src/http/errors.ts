import axios from 'axios'
import { ShotGridClientError } from '../types/client-error'
import type { ShotGridErrorResponse } from '../types/shotgrid-error'

export interface ExtractedShotGridError {
  message: string
  status?: number
  code?: number
  title?: string
  detail?: string
}

function parseErrorPayload(data: unknown, contentType: unknown): ShotGridErrorResponse | undefined {
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    const mime = typeof contentType === 'string' ? contentType.toLowerCase() : ''
    if (mime && !mime.includes('json')) return undefined
    try {
      const bytes =
        data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      return JSON.parse(new TextDecoder('utf-8').decode(bytes)) as ShotGridErrorResponse
    } catch {
      return undefined
    }
  }
  return data as ShotGridErrorResponse | undefined
}

export function extractShotGridError(
  error: unknown,
  fallbackMessage: string,
): ExtractedShotGridError | null {
  if (!axios.isAxiosError(error)) return null
  const status = error.response?.status
  const errorPayload = parseErrorPayload(
    error.response?.data,
    error.response?.headers?.['content-type'],
  )
  const firstError = Array.isArray(errorPayload?.errors) ? errorPayload.errors[0] : undefined
  const detail = firstError?.detail
  const title = firstError?.title
  const code = firstError?.code
  return {
    message: detail || title || error.message || fallbackMessage,
    status,
    code,
    title,
    detail,
  }
}

export function toClientError(error: unknown): ShotGridClientError {
  const extracted = extractShotGridError(error, 'ShotGrid request failed.')
  if (extracted) {
    return new ShotGridClientError(extracted.message, {
      kind: 'http_error',
      status: extracted.status,
      code: extracted.code,
      title: extracted.title,
      detail: extracted.detail,
      cause: error,
    })
  }

  return new ShotGridClientError(error instanceof Error ? error.message : 'Unknown error', {
    kind: 'unexpected',
    cause: error,
  })
}
