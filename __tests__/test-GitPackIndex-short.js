/* eslint-env node, browser, jasmine */
import { GitPackIndex } from '../src/models/GitPackIndex.js'

// IDX v2: magic, version, 256 fanout words, then hashes, CRCs, offsets, and
// the pack checksum. `count` is the last fanout word.
function idxWithCount(count, trailer) {
  const buf = Buffer.alloc(8 + 256 * 4 + trailer)
  buf.write('ff744f63', 0, 'hex')
  buf.writeUInt32BE(2, 4)
  buf.writeUInt32BE(count, 8 + 255 * 4)
  return buf
}

describe('GitPackIndex.fromIdx bounds', () => {
  it('reads an empty index', async () => {
    const idx = idxWithCount(0, 20)
    const pack = await GitPackIndex.fromIdx({ idx })
    expect(pack.hashes).toEqual([])
    expect(pack.offsets.size).toBe(0)
  })

  it('rejects a count the file is too short to hold', async () => {
    const idx = idxWithCount(0xffffffff, 0)
    const started = Date.now()
    let error = null
    try {
      await GitPackIndex.fromIdx({ idx })
    } catch (err) {
      error = err
    }
    expect(error).not.toBe(null)
    expect(error.name).toBe('InternalError')
    expect(error.code).toBe('InternalError')
    expect(Date.now() - started).toBeLessThan(1000)
  })
})
