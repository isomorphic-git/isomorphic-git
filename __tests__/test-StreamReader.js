/* eslint-env node, browser, jasmine */
import { StreamReader } from '../src/utils/StreamReader.js'

describe('StreamReader', () => {
  it('reads an in-memory pack without copying or exposing adjacent bytes', async () => {
    const pack = Buffer.from('!PACKdata!').slice(1, -1)
    const reader = new StreamReader(pack)
    const header = await reader.read(4)
    expect(header.toString()).toBe('PACK')
    expect(header.buffer).toBe(pack.buffer)
    expect(header.byteOffset).toBe(pack.byteOffset)
    expect(reader.tell()).toBe(4)

    expect((await reader.chunk()).toString()).toBe('data')
    expect(reader.eof()).toBe(true)
    await reader.undo()
    expect((await reader.read(6)).toString()).toBe('data')
    expect(reader.tell()).toBe(pack.length)
    expect(reader.eof()).toBe(true)
  })

  it('ends immediately for an empty buffer', async () => {
    const reader = new StreamReader(Buffer.alloc(0))
    expect(await reader.byte()).toBeUndefined()
    expect(reader.eof()).toBe(true)
  })

  it('still accumulates fragmented byte streams', async () => {
    const reader = new StreamReader([Buffer.from('PA'), Uint8Array.of(67, 75)])
    expect((await reader.read(4)).toString()).toBe('PACK')
    expect(reader.tell()).toBe(4)
  })
})
