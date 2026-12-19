/* eslint-env node, browser, jasmine */
import { readBlob } from 'isomorphic-git'
import { shasum } from 'isomorphic-git/internal-apis'
import pako from 'pako'

import { listpack } from '../src/utils/git-list-pack.js'
import { inflate } from '../src/utils/inflate.js'

import { makeFixture } from './__helpers__/FixtureFS.js'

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

  it('checks the limit across several output blocks', async () => {
    // pako hands output to onData in 16 KiB blocks.
    const bytes = Buffer.alloc(64 * 1024 + 1)
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) % 251
    const deflated = pako.deflate(bytes)
    expect(Buffer.from(await inflate(deflated, bytes.length))).toEqual(bytes)
    const error = await inflate(deflated, bytes.length - 1).catch(err => err)
    expect(error.code).toBe('DecompressionError')
  })

  it('ignores a null limit', async () => {
    const bytes = Uint8Array.from([0, 1, 127, 128, 255])
    expect(await inflate(pako.deflate(bytes), null)).toEqual(bytes)
  })

  describe('loose objects', () => {
    // Writes `wrapped` as a loose object under `oid` (by default its own hash).
    async function writeLoose(fs, gitdir, wrapped, oid) {
      oid = oid || (await shasum(wrapped))
      await fs.write(
        `${gitdir}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`,
        Buffer.from(pako.deflate(wrapped))
      )
      return oid
    }

    async function readError(fs, gitdir, oid) {
      try {
        await readBlob({ fs, gitdir, oid })
      } catch (err) {
        return err
      }
      return null
    }

    it('reads a loose object whose body matches the header', async () => {
      const { fs, gitdir } = await makeFixture('test-empty')
      const oid = await writeLoose(fs, gitdir, Buffer.from('blob 6\0hello\n'))
      const { blob } = await readBlob({ fs, gitdir, oid })
      expect(Buffer.from(blob).toString()).toBe('hello\n')
    })

    it('reads a loose object that spans several output blocks', async () => {
      const { fs, gitdir } = await makeFixture('test-empty')
      const content = Buffer.alloc(64 * 1024 + 1)
      for (let i = 0; i < content.length; i++) content[i] = (i * 7919) % 251
      const wrapped = Buffer.concat([
        Buffer.from(`blob ${content.length}\0`),
        content,
      ])
      const oid = await writeLoose(fs, gitdir, wrapped)
      const { blob } = await readBlob({ fs, gitdir, oid })
      expect(Buffer.from(blob)).toEqual(content)
    })

    it('stops a loose object whose body is larger than its header says', async () => {
      const { fs, gitdir } = await makeFixture('test-empty')
      const wrapped = Buffer.concat([
        Buffer.from('blob 6\0hello\n'),
        Buffer.alloc(8 * 1024 * 1024, 0),
      ])
      const oid = await writeLoose(
        fs,
        gitdir,
        wrapped,
        await shasum(Buffer.from('blob 6\0hello\n'))
      )
      const before = process.memoryUsage().external
      const error = await readError(fs, gitdir, oid)
      expect(error).not.toBe(null)
      expect(error.code).toBe('DecompressionError')
      expect(error.message).toMatch(
        `exceeds the expected size in loose object ${oid}`
      )
      const grewMB = (process.memoryUsage().external - before) / 1024 / 1024
      expect(grewMB).toBeLessThan(4)
    })

    it('rejects a loose object size that is not plain decimal', async () => {
      const { fs, gitdir } = await makeFixture('test-empty')
      for (const header of ['blob 06', 'blob 6abc']) {
        const oid = await writeLoose(
          fs,
          gitdir,
          Buffer.from(`${header}\0hello\n`)
        )
        const error = await readError(fs, gitdir, oid)
        expect(error).not.toBe(null)
        expect(error.code).toBe('InternalError')
        expect(error.message).toMatch(`Invalid header in loose object ${oid}`)
      }
    })
  })
})
