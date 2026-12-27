import type { RequestLimits } from '../types'

export function requestLimits(defaults: RequestLimits, options: RequestLimits = {}) {
  const timeout = options.timeoutMs ?? defaults.timeoutMs
  const maxContentLength = options.maxResponseBytes ?? defaults.maxResponseBytes
  const maxBodyLength = options.maxRequestBytes ?? defaults.maxRequestBytes
  for (const limit of [timeout, maxContentLength, maxBodyLength]) {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0))
      throw new TypeError('Request limits must be non-negative safe integers.')
  }
  return {
    ...(timeout === undefined ? {} : { timeout }),
    ...(maxContentLength === undefined ? {} : { maxContentLength }),
    ...(maxBodyLength === undefined ? {} : { maxBodyLength }),
  }
}

// Only cancel this waiter, never the exchange shared with another request.
export async function waitForAuth<T>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  if (!signal) return start()
  let abort: () => void = () => {}
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    const pending = start()
    // Prevent unhandledRejection if signal aborts before pending settles and no other caller awaits it.
    void pending.catch(() => {})
    return await Promise.race([pending, cancelled])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
