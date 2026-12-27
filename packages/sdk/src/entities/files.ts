import { requestLimits } from '../http/options'
import { entityPath } from '../http/paths'
import type { RestClient } from '../http/rest-client'
import type { OperationOptions } from '../types'
import { ShotGridClientError } from '../types/client-error'
import { restEntityName } from './names'
import { validateEntityId } from './records'

export interface UploadOptions extends OperationOptions {
  filename: string
  contentType?: string
  uploadData?: Record<string, unknown>
}
export interface DownloadOptions extends OperationOptions {
  alt?: 'original' | 'thumbnail'
}
interface Ticket {
  data: { storage_service: 'sg' | 's3'; multipart_upload: boolean }
  links: { upload: string }
}

function fieldPath(entity: string, id: number, field: string) {
  validateEntityId(id)
  if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(field)) throw new TypeError('Invalid file field.')
  return `${entityPath(restEntityName(entity), id)}/${field}`
}

function uploadUrl(ticket: Ticket, endpoint: string) {
  if (ticket?.data?.multipart_upload !== false || typeof ticket.links?.upload !== 'string')
    throw new TypeError('Expected a single-part upload ticket.')
  const expected = new URL(endpoint)
  const url = new URL(ticket.links.upload, expected)
  const allowed =
    ticket.data.storage_service === 'sg'
      ? url.origin === expected.origin && url.pathname === expected.pathname
      : ticket.data.storage_service === 's3' &&
        !url.port &&
        /\.s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com(?:\.cn)?$/.test(url.hostname)
  if (!allowed || url.username || url.password || url.hash || url.protocol !== 'https:')
    throw new TypeError('Invalid upload destination.')
  return url
}

async function readReceipt(response: Response, maxBytes: number) {
  const reader = response.body?.getReader()
  if (!reader) throw new TypeError('Missing upload receipt.')
  const decoder = new TextDecoder()
  let json = ''
  let size = 0
  let completed = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        completed = true
        break
      }
      size += value.byteLength
      if (size > maxBytes) throw new RangeError('Upload receipt exceeds response limit.')
      json += decoder.decode(value, { stream: true })
    }
  } finally {
    if (!completed) await reader.cancel().catch(() => {})
  }
  const data = JSON.parse(json + decoder.decode())?.data
  if (typeof data?.upload_id !== 'string' || !data.upload_id)
    throw new TypeError('Invalid upload receipt.')
  return data as Record<string, unknown>
}

/** Single-part image and attachment fields. Signed transfers never use the site client. */
export class FileService {
  private readonly rest: RestClient
  private readonly apiUrl: string
  private readonly defaults: OperationOptions
  constructor(rest: RestClient, apiUrl: string, defaults: OperationOptions) {
    this.rest = rest
    this.apiUrl = apiUrl
    this.defaults = defaults
  }

  async upload(
    entity: string,
    id: number,
    field: string,
    bytes: Uint8Array,
    options: UploadOptions,
  ): Promise<unknown> {
    const path = `${fieldPath(entity, id, field)}/_upload`
    const { filename, contentType, uploadData, ...operation } = options
    const limits = requestLimits(this.defaults, operation)
    if (!filename) throw new TypeError('A filename is required.')
    if (limits.maxBodyLength !== undefined && bytes.byteLength > limits.maxBodyLength)
      throw new RangeError('Upload exceeds request limit.')
    const ticket = await this.rest.get<Ticket>(
      path,
      { filename, multipart_upload: false },
      operation,
    )
    const url = uploadUrl(ticket, this.apiUrl + path)
    const timeout = limits.timeout ?? 15000
    const signals = operation.signal ? [operation.signal] : []
    if (timeout) signals.push(AbortSignal.timeout(timeout))
    const response = await fetch(url, {
      method: 'PUT',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': contentType ?? 'application/octet-stream' },
      // Copy isolates async uploads from caller mutation and narrows to Uint8Array<ArrayBuffer> for BodyInit.
      body: new Uint8Array(bytes),
      signal: AbortSignal.any(signals),
    })
    if (!response.ok || ticket.data.storage_service === 's3') await response.body?.cancel()
    if (!response.ok)
      throw new ShotGridClientError('Signed upload failed.', {
        kind: 'http_error',
        status: response.status,
      })
    const receipt =
      ticket.data.storage_service === 'sg'
        ? await readReceipt(response, limits.maxContentLength ?? 1024 * 1024)
        : {}
    return this.rest.post(
      path,
      { upload_info: { ...ticket.data, ...receipt }, upload_data: uploadData ?? {} },
      { filename },
      operation,
    )
  }

  uploadThumbnail(
    entity: string,
    id: number,
    bytes: Uint8Array,
    options: Omit<UploadOptions, 'uploadData'>,
  ) {
    return this.upload(entity, id, 'image', bytes, { ...options, uploadData: {} })
  }

  async download(
    entity: string,
    id: number,
    field: string,
    options: DownloadOptions = {},
  ): Promise<Uint8Array> {
    const data = await this.rest.request<ArrayBuffer | Uint8Array>(
      'GET',
      fieldPath(entity, id, field),
      {
        ...options,
        params: { alt: options.alt ?? 'original' },
        responseType: 'arraybuffer',
      },
    )
    if (!(data instanceof ArrayBuffer || data instanceof Uint8Array))
      throw new TypeError('Expected binary file data.')
    return new Uint8Array(data)
  }

  downloadThumbnail(entity: string, id: number, options: OperationOptions = {}) {
    return this.download(entity, id, 'image', { ...options, alt: 'thumbnail' })
  }
}
