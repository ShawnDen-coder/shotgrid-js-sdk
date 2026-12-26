import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'

function derLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len])
  const bytes: number[] = []
  let n = len
  while (n > 0) {
    bytes.unshift(n & 0xff)
    n >>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function tlv(tag: number, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body])
}

const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items))
const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items))
const oct = (buf: Buffer) => tlv(0x04, buf)
const bit = (buf: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0x00]), buf]))
const oid = (hex: string) => tlv(0x06, Buffer.from(hex, 'hex'))
const utf8 = (str: string) => tlv(0x0c, Buffer.from(str, 'utf8'))
const utc = (str: string) => tlv(0x17, Buffer.from(str, 'ascii'))

/**
 * Generate a self-signed X.509 v3 CA/server certificate for 127.0.0.1 using
 * only Node.js built-in `node:crypto` (no external `openssl` binary needed).
 */
export function generateLoopbackCert(): { certPem: string; keyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const spki = publicKey.export({ type: 'spki', format: 'der' })
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string

  // sha256WithRSAEncryption (1.2.840.113549.1.1.11) + NULL
  const sigAlg = seq(oid('2a864886f70d01010b'), Buffer.from([0x05, 0x00]))
  const version = tlv(0xa0, Buffer.from([0x02, 0x01, 0x02]))
  const serialRaw = randomBytes(12)
  serialRaw[0] &= 0x7f
  if (serialRaw[0] === 0) serialRaw[0] = 1
  const serial = tlv(0x02, serialRaw)

  const name = seq(set(seq(oid('550403'), utf8('localhost'))))
  const validity = seq(utc('240101000000Z'), utc('491231235959Z'))

  // Extensions: basicConstraints (CA:TRUE, critical) + subjectAltName (IP:127.0.0.1)
  const basicConstraints = seq(
    oid('551d13'),
    Buffer.from([0x01, 0x01, 0xff]),
    oct(seq(Buffer.from([0x01, 0x01, 0xff]))),
  )
  const subjectAltName = seq(oid('551d11'), oct(seq(tlv(0x87, Buffer.from([127, 0, 0, 1])))))
  const extensions = tlv(0xa3, seq(basicConstraints, subjectAltName))

  const tbs = seq(version, serial, sigAlg, name, validity, name, spki, extensions)
  const signature = sign('sha256', tbs, privateKey)
  const certDer = seq(tbs, sigAlg, bit(signature))
  const lines = certDer.toString('base64').match(/.{1,64}/g) ?? []
  const certPem = `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`

  return { certPem, keyPem }
}
