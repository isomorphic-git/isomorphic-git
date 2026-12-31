/* eslint-env node, browser, jasmine */

import * as path from 'path'

import { GitIndex, GitIndexManager, shasum } from 'isomorphic-git/internal-apis'

import { makeFixture } from './__helpers__/FixtureFS.js'

describe('GitIndex', () => {
  it('GitIndex.from(buffer) - Simple', async () => {
    const { fs, dir } = await makeFixture('test-GitIndex')
    const buffer = await fs.read(path.join(dir, 'simple-index'))
    const index = await GitIndex.from(buffer)
    const rendering = index.render()
    expect(rendering).toMatchInlineSnapshot(
      '"100644 323fae03f4606ea9991df8befbb2fca795e648fa    world.txt"'
    )
    const buffer2 = await index.toObject()
    expect(buffer.slice(0, buffer2.length - 20)).toEqual(buffer2.slice(0, -20))
  })

  it('GitIndex.from(buffer)', async () => {
    const { fs, dir } = await makeFixture('test-GitIndex')
    const buffer = await fs.read(path.join(dir, 'index'))
    const index = await GitIndex.from(buffer)
    const rendering = index.render()
    expect(rendering).toMatchInlineSnapshot(`
      "100644 1db939d41956405f755e69ab570296c7ed3cec99    .babelrc
      100644 bbf3e21f43fa4fe25eb925bfcb7c0434f7c2dc7d    .editorconfig
      100644 4a58bdcdef3eb91264dfca0279959d98c16568d5    .flowconfig
      100644 48447164fc125691a3e77899190fcb8ab296b20a    .gitignore
      100644 47967151a5ff9366ca5d86e261c9ceb835d7b722    .travis.yml
      100644 c675a17ccb1578bca836decf90205fdad743827d    LICENSE.md
      100644 f5825f0700bc629db62fc2a2a3cc401095c38011    README.md
      100644 2856b7159ac064d8855da2089f342a785db99aec    package-lock.json
      100644 9784b15bb0d4610b633e1ebb7a6529e900ed1da0    package.json
      100644 6e9d67f2a308ca3d580b78c9f5894dde12fe981d    shrinkwrap.yaml
      100644 3a75c9b6600114dd88ff47bfd4c5e1f8f76be6db    src/commands/checkout.js
      100644 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391    src/commands/config.js
      100644 5121e993645da48c428acfdd1970fbfe8bb9a6cc    src/commands/fetch.js
      100644 b439f8a7e95cd1c180238b1f2d1593ee329448ee    src/commands/init.js
      100644 ba6641a796752918bdfa2d3d1da8ccb5ec424b6c    src/index.js
      100644 cd2d01a0fe75d9e736ca623d124082225c97ec62    src/models/GitBlob.js
      100644 f598792ec4380d544ee0f7504e1a30d0ed0abebc    src/models/GitCommit.js
      100644 8657d296d07b4d76302519ac608752397c38cd39    src/models/GitConfig.js
      100644 1104999fec32f7a906cc64cb85c4de23daef7746    src/models/GitObject.js
      100644 467b38e29857cfc863a7be480ca739ef1edd553b    src/models/GitTree.js
      100644 4187b0591eb99fe023a5ead08af217901b938d72    src/utils/exists.js
      100644 1dbbf594d09fbc0fe257a0ed2fecca95b65bebe9    src/utils/mkdirs.js
      100644 b3f16d527a5d80b8893da03e1bf397689ebc06c3    src/utils/read.js
      100644 333191f116d625ba492527ce790fcabe12af33e5    src/utils/resolveRef.js
      100644 38f2a3e9a690581e249b789f2fbed5975d0b11e8    src/utils/write.js
      100644 72ed82e1d1ddb86e6577c80b8a4dfeb4f99c1975    test/_helpers.js
      100644 af8ac5cdb1dfe9415d75e08238c7f820d417fdee    test/snapshots/test-resolveRef.js.md
      100644 d0c8afd043a8887396f949240564fb3bc2a23798    test/snapshots/test-resolveRef.js.snap
      100644 7cc6aba8971d86ec3d306e80e3848b4fd8414ee3    test/test-clone.js
      100644 93f0002a2c0d2156aa15df908a984b2b2144b877    test/test-config.js
      100644 5345ffa5937c2591f96f4213934709b229a48b02    test/test-init.js
      100644 80708a513b7808becff0acfd70dbd3b66a4fb537    test/test-resolveRef.js"
    `)
    const buffer2 = await index.toObject()
    expect(buffer.slice(0, buffer2.length - 20)).toEqual(buffer2.slice(0, -20))
  })

  it('GitIndex round trip', async () => {
    const { fs, dir } = await makeFixture('test-GitIndex')
    const buffer = await fs.read(path.join(dir, 'index'))
    const index = await GitIndex.from(buffer)
    const buffer2 = await index.toObject()
    const index2 = await GitIndex.from(buffer2)
    const buffer3 = await index2.toObject()
    expect(buffer2.buffer).toEqual(buffer3.buffer)
  })

  it('write unmerged index to disk and read it back', async () => {
    const { gitdir, fs } = await makeFixture('test-GitIndex')
    await GitIndexManager.acquire(
      { fs, gitdir, cache: {} },
      async function (index) {
        expect(index.entries.length).toBe(0)
        expect(index.entriesFlat.length).toBe(0)
        index.insert({ filepath: 'a', oid: '01', stage: 1 })
        index.insert({ filepath: 'a', oid: '10', stage: 2 })
        index.insert({ filepath: 'a', oid: '11', stage: 3 })
        expect(index.unmergedPaths).toContain('a')
      }
    )
    await GitIndexManager.acquire(
      { fs, gitdir, cache: {} },
      async function (index) {
        expect(index.entries.length).toBe(1)
        expect(index.entriesFlat.length).toBe(3)
        expect(index.unmergedPaths).toContain('a')

        const entryA = index.entriesMap.get('a')

        expect(entryA.stages.length).toBe(4)
        expect(entryA.stages[1]).toBe(index.entriesFlat[0])
        expect(entryA.stages[2]).toBe(index.entriesFlat[1])
        expect(entryA.stages[3]).toBe(index.entriesFlat[2])
      }
    )
  })

  it('read existing unmerged index', async () => {
    // Setup
    const { gitdir, fs } = await makeFixture('test-GitIndex-unmerged')

    // Test
    await GitIndexManager.acquire(
      { fs, gitdir, cache: {} },
      async function (index) {
        expect(index.unmergedPaths.length).toEqual(2)
        expect(index.entriesFlat.length).toBe(7)
        expect(index.unmergedPaths).toContain('a')
        expect(index.unmergedPaths).toContain('b')
        expect(index.entriesMap.get('a').stages.length).toBe(4)
        expect(index.entriesMap.get('b').stages.length).toBe(4)
        expect(index.entriesMap.get('c').stages.length).toBe(1)
      }
    )
  })

  it('notices an index rewritten by another cache in the same second', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-GitIndex')
    const indexPath = `${gitdir}/index`
    const oid1 = 'e965047ad7c57865823c7d992b1d046ea66edf78'
    const oid2 = 'c944ebc28f05731ef588ac6298485ba5e8bf3704'
    // Give each version of the index file a timestamp in the same second, one
    // millisecond apart, so the test does not depend on how fast it runs.
    let version = 0
    const write = fs.write.bind(fs)
    fs.write = (filepath, ...args) => {
      if (filepath === indexPath) version++
      return write(filepath, ...args)
    }
    const lstat = fs.lstat.bind(fs)
    fs.lstat = async filepath => {
      const stats = await lstat(filepath)
      if (stats && filepath === indexPath) {
        stats.mtimeMs = stats.ctimeMs = 1700000000000 + version
      }
      return stats
    }
    const cacheA = {}
    // Test
    await GitIndexManager.acquire(
      { fs, gitdir, cache: cacheA },
      async index => {
        index.insert({ filepath: 'a.txt', oid: oid1 })
      }
    )
    // Another cache rewrites the index. The file keeps its size, so only the
    // sub-second part of the timestamps tells the two versions apart.
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      index.insert({ filepath: 'a.txt', oid: oid2 })
    })
    await GitIndexManager.acquire(
      { fs, gitdir, cache: cacheA },
      async index => {
        expect(index.entriesMap.get('a.txt').oid).toBe(oid2)
      }
    )
  })

  it('discards cached index changes when the closure throws', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-GitIndex')
    const oid = 'e965047ad7c57865823c7d992b1d046ea66edf78'
    const cache = {}
    let before
    await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
      before = index.render()
    })
    // Test
    const failure = new Error('closure failed')
    await expect(
      GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
        index.insert({ filepath: 'ghost.txt', oid })
        throw failure
      })
    ).rejects.toBe(failure)
    // The insert was never written to disk, so it must not survive in the
    // cache either - otherwise the next write flushes a half-applied change.
    await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
      expect(index.render()).toEqual(before)
      expect(index.entriesMap.has('ghost.txt')).toBe(false)
    })
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      expect(index.entriesMap.has('ghost.txt')).toBe(false)
    })
  })

  it('discards cached index changes when writing the index fails', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-GitIndex')
    const indexPath = `${gitdir}/index`
    const oid = 'e965047ad7c57865823c7d992b1d046ea66edf78'
    const cache = {}
    let before
    await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
      before = index.render()
    })
    const failure = new Error('ENOSPC: no space left on device')
    let failing = true
    let writes = 0
    const write = fs.write.bind(fs)
    fs.write = async (filepath, ...args) => {
      if (filepath === indexPath) {
        if (failing) throw failure
        writes++
      }
      return write(filepath, ...args)
    }
    // Test
    await expect(
      GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
        index.insert({ filepath: 'ghost.txt', oid })
      })
    ).rejects.toBe(failure)
    // The insert was never written to disk, so it must not survive in the
    // cache either - otherwise the next acquire tries to write it, even one
    // that only reads, and fails for as long as the index cannot be written.
    await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
      expect(index.render()).toEqual(before)
    })
    failing = false
    await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
      expect(index.entriesMap.has('ghost.txt')).toBe(false)
    })
    expect(writes).toBe(0)
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      expect(index.entriesMap.has('ghost.txt')).toBe(false)
    })
  })

  it('discards cached index changes when serializing the index fails', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-GitIndex')
    const oid = 'e965047ad7c57865823c7d992b1d046ea66edf78'
    const cache = {}
    let before
    await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
      before = index.render()
    })
    // Test
    const failure = new Error('cannot serialize the index')
    await expect(
      GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
        index.insert({ filepath: 'ghost.txt', oid })
        index.toObject = async () => {
          throw failure
        }
      })
    ).rejects.toBe(failure)
    // An index that cannot be serialized must not stay in the cache -
    // otherwise every later acquire fails on it too.
    await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
      expect(index.render()).toEqual(before)
    })
  })

  it('GitIndex.from(buffer) - version 3 extended flags', async () => {
    // Setup: an index written by canonical git after
    // `git update-index --skip-worktree c.txt` and `git add -N b.txt`
    const { fs, gitdir } = await makeFixture('test-GitIndex-v3')
    const buffer = await fs.read(path.join(gitdir, 'index'))
    // Test
    const index = await GitIndex.from(buffer)
    expect(index.render()).toMatchInlineSnapshot(`
      "100644 78981922613b2afb6025042ff6bd878ac1994e85    a.txt
      100644 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391    b.txt
      100644 f2ad6c76f0115a6ba5b00456a849810e7ec0af20    c.txt"
    `)
    const flags = filepath => index.entriesMap.get(filepath).flags
    expect(flags('a.txt')).toMatchObject({
      extended: false,
      skipWorktree: false,
      intentToAdd: false,
    })
    expect(flags('b.txt')).toMatchObject({
      extended: true,
      skipWorktree: false,
      intentToAdd: true,
    })
    expect(flags('c.txt')).toMatchObject({
      extended: true,
      skipWorktree: true,
      intentToAdd: false,
    })
    // Writing it back keeps version 3 and the extended flags
    const buffer2 = await index.toObject()
    expect(buffer.slice(0, buffer2.length - 20)).toEqual(buffer2.slice(0, -20))
  })

  it('GitIndex.insert keeps skip-worktree and clears intent-to-add', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-GitIndex-v3')
    const buffer = await fs.read(path.join(gitdir, 'index'))
    const index = await GitIndex.from(buffer)
    // Test
    index.insert({
      filepath: 'b.txt',
      oid: '61780798228d17af2d34fce4cfbdf35556832472',
    })
    index.insert({
      filepath: 'c.txt',
      oid: '61780798228d17af2d34fce4cfbdf35556832472',
    })
    const buffer2 = await index.toObject()
    expect(buffer2.readUInt32BE(4)).toBe(3)
    const index2 = await GitIndex.from(buffer2)
    const flags = filepath => index2.entriesMap.get(filepath).flags
    expect(flags('b.txt')).toMatchObject({
      extended: false,
      skipWorktree: false,
      intentToAdd: false,
    })
    expect(flags('c.txt')).toMatchObject({
      extended: true,
      skipWorktree: true,
      intentToAdd: false,
    })
  })

  it('GitIndex writes version 2 when no entry needs extended flags', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-GitIndex-v3')
    const buffer = await fs.read(path.join(gitdir, 'index'))
    const index = await GitIndex.from(buffer)
    // Test
    index.insert({
      filepath: 'b.txt',
      oid: '61780798228d17af2d34fce4cfbdf35556832472',
    })
    index.entriesMap.get('c.txt').flags.skipWorktree = false
    const buffer2 = await index.toObject()
    expect(buffer2.readUInt32BE(4)).toBe(2)
    const index2 = await GitIndex.from(buffer2)
    for (const entry of index2.entries) {
      expect(entry.flags).toMatchObject({
        extended: false,
        skipWorktree: false,
        intentToAdd: false,
      })
    }
  })

  it('GitIndex.from(buffer) - version 4', async () => {
    // Setup: an index written by canonical git with `index.version = 4`,
    // with `git add -N b.txt`, `git update-index --skip-worktree c.txt`
    // and a conflict in conflict.txt
    const { fs, gitdir } = await makeFixture('test-GitIndex-v4')
    const buffer = await fs.read(path.join(gitdir, 'index'))
    // Test
    const index = await GitIndex.from(buffer)
    expect(index.render()).toMatchInlineSnapshot(`
      "100644 78981922613b2afb6025042ff6bd878ac1994e85    a.txt
      100644 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391    b.txt
      100644 f2ad6c76f0115a6ba5b00456a849810e7ec0af20    c.txt
      100644 78981922613b2afb6025042ff6bd878ac1994e85    conflict.txt
      100644 78981922613b2afb6025042ff6bd878ac1994e85    docs/cafè.md
      100644 78981922613b2afb6025042ff6bd878ac1994e85    docs/café.md
      100644 78981922613b2afb6025042ff6bd878ac1994e85    long/directory-name-directory-name-directory-name-directory-name-directory-name-directory-name-directory-name-directory-name-directory-name-directory-name-directory-name-directory-name-file.txt
      100644 78981922613b2afb6025042ff6bd878ac1994e85    src/components/very/long/directory/name/Button.js
      100644 78981922613b2afb6025042ff6bd878ac1994e85    src/components/very/long/directory/name/Buttons.js
      100644 78981922613b2afb6025042ff6bd878ac1994e85    src/components/very/long/directory/name/Card.js
      100644 78981922613b2afb6025042ff6bd878ac1994e85    src/components/very/long/directory/other/x.js
      100644 78981922613b2afb6025042ff6bd878ac1994e85    zzz.txt
      100644 78981922613b2afb6025042ff6bd878ac1994e85    日本語/ファイル.txt"
    `)
    expect(index.unmergedPaths).toEqual(['conflict.txt'])
    expect(
      index.entriesFlat
        .filter(entry => entry.path === 'conflict.txt')
        .map(entry => [entry.flags.stage, entry.oid])
    ).toEqual([
      [1, '78981922613b2afb6025042ff6bd878ac1994e85'],
      [2, 'f2ad6c76f0115a6ba5b00456a849810e7ec0af20'],
      [3, '78981922613b2afb6025042ff6bd878ac1994e85'],
    ])
    const flags = filepath => index.entriesMap.get(filepath).flags
    expect(flags('b.txt')).toMatchObject({
      extended: true,
      skipWorktree: false,
      intentToAdd: true,
    })
    expect(flags('c.txt')).toMatchObject({
      extended: true,
      skipWorktree: true,
      intentToAdd: false,
    })
    // Writing it back gives the same entries, byte for byte
    const buffer2 = await index.toObject()
    expect(buffer2.readUInt32BE(4)).toBe(4)
    expect(buffer.slice(0, buffer2.length - 20)).toEqual(buffer2.slice(0, -20))
  })

  it('GitIndex keeps version 4 when entries change', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-GitIndex-v4')
    const buffer = await fs.read(path.join(gitdir, 'index'))
    const index = await GitIndex.from(buffer)
    // Test
    index.insert({
      filepath: 'b.txt',
      oid: '61780798228d17af2d34fce4cfbdf35556832472',
    })
    index.entriesMap.get('c.txt').flags.skipWorktree = false
    index.insert({
      filepath: 'src/components/very/long/directory/name/Buttons.jsx',
      oid: '61780798228d17af2d34fce4cfbdf35556832472',
    })
    index.delete({ filepath: 'docs/cafè.md' })
    const buffer2 = await index.toObject()
    expect(buffer2.readUInt32BE(4)).toBe(4)
    const index2 = await GitIndex.from(buffer2)
    expect(index2.entriesFlat.map(entry => [entry.path, entry.oid])).toEqual(
      index.entriesFlat.map(entry => [entry.path, entry.oid])
    )
    for (const entry of index2.entries) {
      expect(entry.flags).toMatchObject({
        skipWorktree: false,
        intentToAdd: false,
      })
    }
  })

  it('GitIndex.from(buffer) - all zero checksum', async () => {
    // Setup: an index written by canonical git with `index.skipHash = true`
    const { fs, gitdir } = await makeFixture('test-GitIndex-skipHash')
    const buffer = await fs.read(path.join(gitdir, 'index'))
    expect(buffer.slice(-20)).toEqual(Buffer.alloc(20))
    // Test
    const index = await GitIndex.from(buffer)
    expect(index.render()).toMatchInlineSnapshot(`
      "100644 78981922613b2afb6025042ff6bd878ac1994e85    a.txt
      100644 61780798228d17af2d34fce4cfbdf35556832472    b.txt"
    `)
    // Written back with a real checksum, which git reads as well
    const buffer2 = await index.toObject()
    expect(buffer2.slice(-20)).not.toEqual(Buffer.alloc(20))
    expect(buffer.slice(0, buffer2.length - 20)).toEqual(buffer2.slice(0, -20))
    await GitIndex.from(buffer2)
  })

  it('GitIndex.from(buffer) - feature.manyFiles', async () => {
    // Setup: an index written by canonical git with `feature.manyFiles = true`,
    // which means version 4, an all zero checksum and the untracked cache
    const { fs, gitdir } = await makeFixture('test-GitIndex-manyFiles')
    const buffer = await fs.read(path.join(gitdir, 'index'))
    // Test
    const index = await GitIndex.from(buffer)
    expect(index.render()).toMatchInlineSnapshot(`
      "100644 78981922613b2afb6025042ff6bd878ac1994e85    a.txt
      100644 61780798228d17af2d34fce4cfbdf35556832472    dir/b.txt
      100644 f2ad6c76f0115a6ba5b00456a849810e7ec0af20    dir/sub/c.txt"
    `)
    const buffer2 = await index.toObject()
    expect(buffer2.readUInt32BE(4)).toBe(4)
    expect(buffer.slice(0, buffer2.length - 20)).toEqual(buffer2.slice(0, -20))
  })

  it('GitIndex.from(buffer) - unsupported extension', async () => {
    // Setup: append the empty `sdir` extension that git writes for a sparse
    // index
    const { fs, gitdir } = await makeFixture('test-GitIndex-v3')
    const buffer = await fs.read(path.join(gitdir, 'index'))
    const body = Buffer.concat([
      buffer.slice(0, -20),
      Buffer.from('sdir\0\0\0\0', 'latin1'),
    ])
    const sha = Buffer.from(await shasum(body), 'hex')
    // Test
    let error = null
    try {
      await GitIndex.from(Buffer.concat([body, sha]))
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.data.message).toBe('Unsupported index extension: sdir')
  })
})
