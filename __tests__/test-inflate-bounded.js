/* eslint-env node, browser, jasmine */
import pako from 'pako'

import { listpack } from '../src/utils/git-list-pack.js'
import { inflate } from '../src/utils/inflate.js'

function packObjectHeader(type, size) {
  const bytes = []
  let byte = (type << 4) | (size & 0x0f)
  size >>= 4
  if (size > 0) byte |= 0x80
  bytes.push(byte)
  while (size > 0) {
    byte = size & 0x7f
    size >>= 7
    if (size > 0) byte |= 0x80
    bytes.push(byte)
  }
  return Buffer.from(bytes)
}

function packWithBlob(payload, claimedSize) {
  return Buffer.concat([
    Buffer.from('PACK'),
    Buffer.from([0, 0, 0, 2]),
    Buffer.from([0, 0, 0, 1]),
    packObjectHeader(3, claimedSize),
    Buffer.from(pako.deflate(payload)),
    Buffer.alloc(20),
  ])
}

describe('bounded inflate', () => {
  it('reads a pack object whose body matches the header', async () => {
    const payload = Buffer.from('hello')
    const pack = packWithBlob(payload, payload.length)
    const seen = []
    await listpack([pack], async ({ data }) => {
      seen.push(Buffer.from(data).toString())
    })
    expect(seen).toEqual(['hello'])
  })

  it('returns output that fits the declared size', async () => {
    const bytes = Uint8Array.from([0, 1, 127, 128, 255])
    expect(await inflate(pako.deflate(bytes), bytes.length)).toEqual(bytes)
  })

  it('stops a pack object whose body is larger than its header says', async () => {
    const payload = Buffer.alloc(8 * 1024 * 1024, 0)
    const pack = packWithBlob(payload, 10)
    const before = process.memoryUsage().external
    let error = null
    try {
      await listpack([pack], async () => {})
    } catch (err) {
      error = err
    }
    expect(error).not.toBe(null)
    expect(error.message).toMatch(/Inflated object size/)
    const grewMB = (process.memoryUsage().external - before) / 1024 / 1024
    expect(grewMB).toBeLessThan(4)
  })

  it('stops inflate past the caller limit', async () => {
    const payload = Buffer.alloc(1024, 1)
    let error = null
    try {
      await inflate(pako.deflate(payload), 10)
    } catch (err) {
      error = err
    }
    expect(error).not.toBe(null)
    expect(error.name).toBe('DecompressionError')
    expect(error.code).toBe('DecompressionError')
  })
})
