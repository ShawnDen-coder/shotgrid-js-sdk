import assert from 'node:assert/strict'
import { onTestFinished, test, vi } from 'vitest'
import { fixture } from './helpers'

const path = '/entity/human_users/2/image/_upload'
const signed = `https://example.com/api/v1.1${path}?signature=example`
const bytes = Uint8Array.of(0, 1, 255)
const options = { filename: 'avatar.png', contentType: 'image/png' }

for (const storage of ['sg', 's3']) {
  test(`single-part ${storage} transfer separates signed PUT from authenticated completion`, async () => {
    const url =
      storage === 'sg' ? signed : 'https://bucket.s3.us-west-2.amazonaws.com/key?signature=example'
    const data = { storage_service: storage, multipart_upload: false, upload_id: null }
    const { sg, calls } = fixture((config) =>
      config.method === 'get' ? { data, links: { upload: url } } : { data: { id: 2 } },
    )
    const put = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      assert.equal((input as URL).href, url)
      assert.equal(init?.method, 'PUT')
      assert.equal(init?.redirect, 'error')
      assert.equal(init?.credentials, 'omit')
      assert.deepEqual(init?.headers, { 'Content-Type': 'image/png' })
      assert.deepEqual(init?.body, bytes)
      return storage === 'sg'
        ? Response.json({ data: { upload_id: 'example' } })
        : new Response(null)
    })
    onTestFinished(() => put.mockRestore())
    await sg.files.uploadThumbnail('HumanUser', 2, bytes, options)
    assert.equal(put.mock.calls.length, 1)
    assert.deepEqual(
      calls.map((c) => [c.method, c.url]),
      [
        ['get', path],
        ['post', path],
      ],
    )
    assert.equal(calls[1].headers.Authorization, 'Bearer access')
    assert.deepEqual(JSON.parse(calls[1].data), {
      upload_info: { ...data, upload_id: storage === 'sg' ? 'example' : null },
      upload_data: {},
    })
  })
}

test('invalid destinations, multipart and oversized uploads never start a transfer', async () => {
  const put = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null))
  onTestFinished(() => put.mockRestore())
  for (const [storage, url, multipart] of [
    ['sg', 'https://example.com/api/v1.1/other', false],
    ['sg', signed, true],
    ['s3', 'https://bucket.s3.amazonaws.com.example.com/key', false],
    ['s3', 'http://bucket.s3.amazonaws.com/key', false],
  ]) {
    const { sg, calls } = fixture(() => ({
      data: { storage_service: storage, multipart_upload: multipart },
      links: { upload: url },
    }))
    await assert.rejects(
      sg.files.uploadThumbnail('HumanUser', 2, bytes, { ...options, maxRequestBytes: 2 }),
      RangeError,
    )
    await assert.rejects(sg.files.uploadThumbnail('HumanUser', 2, bytes, options), TypeError)
    assert.equal(calls.length, 1)
  }
  assert.equal(put.mock.calls.length, 0)
})

test('failed signed upload does not link an attachment', async () => {
  const { sg, calls } = fixture(() => ({
    data: { storage_service: 's3', multipart_upload: false },
    links: { upload: 'https://bucket.s3.amazonaws.com/key' },
  }))
  const put = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(null, { status: 403 }))
  onTestFinished(() => put.mockRestore())
  await assert.rejects(
    sg.files.upload('Version', 7, 'sg_uploaded_movie', bytes, { filename: 'video.mov' }),
    { status: 403 },
  )
  assert.equal(calls.length, 1)
})

test('downloads request the field representation and preserve binary bytes', async () => {
  const { sg, calls } = fixture(() => bytes.buffer)
  assert.deepEqual(await sg.files.downloadThumbnail('Asset', 2), bytes)
  assert.deepEqual(await sg.files.download('Version', 3, 'sg_uploaded_movie'), bytes)
  assert.equal(calls[0].url, '/entity/assets/2/image')
  assert.equal(calls[0].params.alt, 'thumbnail')
  assert.equal(calls[1].params.alt, 'original')
  assert.equal(calls[1].responseType, 'arraybuffer')
  assert.equal(calls[1].maxRedirects, 0)
})
