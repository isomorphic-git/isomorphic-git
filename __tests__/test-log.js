/* eslint-env node, browser, jasmine */
import * as path from 'path'

import { pgp } from '@isomorphic-git/pgp-plugin'
import {
  add,
  commit,
  hashBlob,
  init,
  log,
  remove,
  resolveRef,
  writeBlob,
  writeCommit,
  writeRef,
  writeTree,
} from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

describe('log', () => {
  it('does not emit shared ancestors twice in merge history (#2488)', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }
    const a = await commit({
      fs,
      dir,
      message: 'A\n',
      author,
      committer: author,
    })
    const b = await commit({
      fs,
      dir,
      message: 'B\n',
      parent: [a],
      author,
      committer: author,
    })
    const c = await commit({
      fs,
      dir,
      message: 'C\n',
      parent: [a],
      author,
      committer: author,
    })
    await commit({
      fs,
      dir,
      message: 'M\n',
      parent: [b, c],
      author,
      committer: author,
    })

    const commits = await log({ fs, dir, ref: 'main' })
    const messages = commits.map(x => x.commit.message.trim())
    expect(messages).toEqual(['M', 'B', 'C', 'A'])
  })

  it('processes equal-timestamp tips in arrival order matching git', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir, defaultBranch: 'main' })
    const authorT = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }
    const authorNewer = {
      ...authorT,
      timestamp: 1700000001,
    }
    const a = await commit({
      fs,
      dir,
      message: 'A\n',
      author: authorT,
      committer: authorT,
    })
    const y = await commit({
      fs,
      dir,
      message: 'Y\n',
      parent: [a],
      author: authorT,
      committer: authorT,
    })
    const x = await commit({
      fs,
      dir,
      message: 'X\n',
      parent: [y],
      author: authorT,
      committer: authorT,
    })
    const b = await commit({
      fs,
      dir,
      message: 'B\n',
      parent: [x],
      author: authorT,
      committer: authorT,
    })
    const c = await commit({
      fs,
      dir,
      message: 'C\n',
      parent: [a],
      author: authorNewer,
      committer: authorNewer,
    })
    await commit({
      fs,
      dir,
      message: 'M\n',
      parent: [b, c],
      author: authorNewer,
      committer: authorNewer,
    })

    const commits = await log({ fs, dir, ref: 'main' })
    const messages = commits.map(x => x.commit.message.trim())
    expect(messages).toEqual(['M', 'C', 'B', 'A', 'X', 'Y'])
  })

  it('retains the shared ancestor for file history under clock skew', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir, defaultBranch: 'main' })
    const blobOid = await writeBlob({ fs, dir, blob: Buffer.from('content') })
    const tree = await writeTree({
      fs,
      dir,
      tree: [{ mode: '100644', path: 'file.txt', oid: blobOid, type: 'blob' }],
    })
    const createCommit = (message, parent, age) => {
      const author = {
        name: 'Test',
        email: 'test@example.com',
        timestamp: 1700000000 + age,
        timezoneOffset: 0,
      }
      return writeCommit({
        fs,
        dir,
        commit: { message, tree, parent, author, committer: author },
      })
    }
    const ancestor = await createCommit('Ancestor', [], 4)
    const first = await createCommit('First parent', [ancestor], 3)
    const second = await createCommit('Second parent', [ancestor], 2)
    const merge = await createCommit('Merge', [first, second], 5)

    const commits = await log({ fs, dir, ref: merge })
    expect(commits.map(({ commit }) => commit.message.trim())).toEqual([
      'Merge',
      'First parent',
      'Ancestor',
      'Second parent',
    ])

    const fileHistory = await log({
      fs,
      dir,
      ref: merge,
      filepath: 'file.txt',
    })
    expect(fileHistory.map(({ oid }) => oid)).toEqual([ancestor])
  })

  it('emits a shared file-history ancestor only once', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const createTree = async content => {
      const oid = await writeBlob({ fs, dir, blob: Buffer.from(content) })
      return writeTree({
        fs,
        dir,
        tree: [{ mode: '100644', path: 'file.txt', oid, type: 'blob' }],
      })
    }
    const original = await createTree('original')
    const modified = await createTree('modified')
    const createCommit = (message, parent, tree, age) => {
      const author = {
        name: 'Test',
        email: 'test@example.com',
        timestamp: 1700000000 + age,
        timezoneOffset: 0,
      }
      return writeCommit({
        fs,
        dir,
        commit: { message, tree, parent, author, committer: author },
      })
    }
    const ancestor = await createCommit('Ancestor', [], original, 4)
    const first = await createCommit('First parent', [ancestor], original, 3)
    const second = await createCommit('Second parent', [ancestor], modified, 2)
    const merge = await createCommit('Merge', [first, second], original, 5)

    const commits = await log({ fs, dir, ref: merge, filepath: 'file.txt' })
    expect(commits.map(({ oid }) => oid)).toEqual([ancestor, second])
  })

  it('does not re-walk re-scheduled same-second merge ancestors for filepath', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir, defaultBranch: 'main' })
    const parentSpec = [
      [],
      [0],
      [0],
      [1, 0, 2],
      [0, 2, 3],
      [4],
      [5, 1],
      [6, 0, 2],
      [4, 6],
      [8, 6, 7],
      [9],
      [9, 10],
      [11, 9],
      [11, 9, 12],
      [9, 12, 13],
      [9, 10],
      [15, 14, 11],
      [16, 9],
      [10, 17],
      [16, 17, 9],
      [11, 15, 9],
      [9, 16, 19],
      [17, 9, 16],
      [20, 4],
      [22, 9, 21],
      [24, 9, 16],
      [5, 8, 13],
      [9, 16, 24],
      [27, 0, 2],
      [28, 6, 4],
    ]
    const fBlob = await writeBlob({ fs, dir, blob: Buffer.from('hello\n') })
    const fTree = await writeTree({
      fs,
      dir,
      tree: [{ mode: '100644', path: 'f.txt', oid: fBlob, type: 'blob' }],
    })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }
    const oids = []
    for (let i = 0; i < parentSpec.length; i++) {
      const b = await writeBlob({ fs, dir, blob: Buffer.from(`v${i}\n`) })
      const tree =
        i === 0
          ? fTree
          : await writeTree({
              fs,
              dir,
              tree: [
                { mode: '100644', path: `extra${i}.txt`, oid: b, type: 'blob' },
                { mode: '100644', path: 'f.txt', oid: fBlob, type: 'blob' },
              ],
            })
      const oid = await writeCommit({
        fs,
        dir,
        commit: {
          message: `c${i}\n`,
          tree,
          parent: parentSpec[i].map(p => oids[p]),
          author,
          committer: author,
        },
      })
      oids.push(oid)
    }

    let readCalls = 0
    const origRead = fs.read.bind(fs)
    fs.read = (...args) => {
      readCalls++
      return origRead(...args)
    }
    const commits = await log({ fs, dir, ref: oids[29], filepath: 'f.txt' })
    expect(commits.map(({ oid }) => oid)).toEqual([oids[0]])
    expect(readCalls).toBeLessThan(1000)
  })

  it('includes commits that only change a file mode', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const oid = await writeBlob({
      fs,
      dir,
      blob: Buffer.from('#!/bin/sh\n'),
    })
    const regularTree = await writeTree({
      fs,
      dir,
      tree: [{ mode: '100644', path: 'script.sh', oid, type: 'blob' }],
    })
    const regularCommit = await writeCommit({
      fs,
      dir,
      commit: {
        message: 'Add script\n',
        tree: regularTree,
        parent: [],
        author,
        committer: author,
      },
    })
    const executableTree = await writeTree({
      fs,
      dir,
      tree: [{ mode: '100755', path: 'script.sh', oid, type: 'blob' }],
    })
    const executableCommit = await writeCommit({
      fs,
      dir,
      commit: {
        message: 'Make script executable\n',
        tree: executableTree,
        parent: [regularCommit],
        author,
        committer: author,
      },
    })
    await writeRef({
      fs,
      dir,
      ref: 'refs/heads/main',
      value: executableCommit,
      force: true,
    })

    const commits = await log({ fs, dir, ref: 'main', filepath: 'script.sh' })

    expect(commits.map(({ commit }) => commit.message.trim())).toEqual([
      'Make script executable',
      'Add script',
    ])
  })

  it('includes changed file object ids when includeChanges is true', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const oldContent = 'old content'
    const newContent = 'new content'
    const addedContent = 'added content'
    const oldOid = (await hashBlob({ object: oldContent })).oid
    const newOid = (await hashBlob({ object: newContent })).oid
    const addedOid = (await hashBlob({ object: addedContent })).oid

    await init({ fs, dir })
    await fs.write(path.join(dir, 'a.txt'), oldContent)
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author, message: 'Add a.txt' })

    await fs.write(path.join(dir, 'a.txt'), newContent)
    await fs.write(path.join(dir, 'b.txt'), addedContent)
    await add({ fs, dir, filepath: 'a.txt' })
    await add({ fs, dir, filepath: 'b.txt' })
    await commit({ fs, dir, author, message: 'Update a.txt and add b.txt' })

    await remove({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author, message: 'Remove a.txt' })

    const commits = await log({ fs, dir, includeChanges: true })

    expect(commits.map(({ commit }) => commit.changes)).toEqual([
      [[null, newOid, 'a.txt']],
      [
        [newOid, oldOid, 'a.txt'],
        [addedOid, null, 'b.txt'],
      ],
      [[oldOid, null, 'a.txt']],
    ])
  })

  it('includes files within a directory that replaced a file', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const originalContent = 'original content'
    const nestedContent = 'nested content'
    const originalOid = (await hashBlob({ object: originalContent })).oid
    const nestedOid = (await hashBlob({ object: nestedContent })).oid

    await init({ fs, dir })
    await fs.write(path.join(dir, 'entry'), originalContent)
    await add({ fs, dir, filepath: 'entry' })
    await commit({ fs, dir, author, message: 'Add file' })

    await fs.rm(path.join(dir, 'entry'))
    await remove({ fs, dir, filepath: 'entry' })
    await fs.mkdir(path.join(dir, 'entry'))
    await fs.write(path.join(dir, 'entry', 'nested.txt'), nestedContent)
    await add({ fs, dir, filepath: 'entry/nested.txt' })
    await commit({ fs, dir, author, message: 'Replace file with directory' })

    const [latestCommit] = await log({
      fs,
      dir,
      depth: 1,
      includeChanges: true,
    })

    expect(latestCommit.commit.changes).toEqual([
      [null, originalOid, 'entry'],
      [nestedOid, null, 'entry/nested.txt'],
    ])
  })

  it('HEAD', async () => {
    const { fs, gitdir } = await makeFixture('test-log')
    const commits = await log({ fs, gitdir, ref: 'HEAD' })
    expect(commits.length).toBe(5)
    expect(commits).toMatchInlineSnapshot(`
      [
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501475810,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501475810,
              "timezoneOffset": 240,
            },
            "gpgsig": "-----BEGIN PGP SIGNATURE-----
      Version: GnuPG v1
      
      iQIcBAABAgAGBQJZfrPiAAoJEJYJuKWSi6a5r7AP/0iG5t9oO4OFkvxCbhUd5fra
      Q2Z/ujck0yJFW3xF/2/Rzi/4PZ93RPhwB/JUVa8I9zPi5mVJMV6+ZoqiRLmgMb8g
      RJyw5Umi2JxtkpssaVfd7RUzjPiXBl9fb0lYgZttGf/sUXoEAUtX0hCwFqN/jALZ
      R+x6DqQy4XPkRpLJtQ/ABIL6dpRWflQVsONE7a4M/PA/dON4JaoCl9NTEsOPDs+J
      uY/dus3C8DTa2cdeb5OCxpjG7uQEzhMF7PfO/j+uAMNh96HVLvZGQcomxDzfglph
      EbEYm21QnpfmYCddnrM2TM3CsYnLutnk85nfz8JcaO40H2uBoxXf6iJguTUDeDWx
      eUDoQNpegfWf2VqoHqsAPamqEDnKt5sWDfx5GLhM7tkbmCDZYKiCIc6YZX2lySlu
      plaAg/NuAETtnHknDABWlVz9TQUrW6VG+iseS/rN+ZvxFQHZQvX3pNLigAa5Ey4T
      bYTU2r/JAajb+e91tEV52+ZzF7QO5URhDBQkiSurFV830HfBFBel/TcOvzWvsW8l
      gaESl+Pz8194Z/fEfIVec8IeLPURpSfOKzRZRbu80qBwgE6IBbhbiveVKE5TmaLO
      OgA2QgYxLNoaP6fR0mzBa/XqVZeTTGUrgPpGprP/AktZdl+8hPT2s8TkeO9wAVL2
      PwpokxoC+HRjO+bEBAs5
      =n8ff
      -----END PGP SIGNATURE-----",
            "message": "Update gitignore
      ",
            "parent": [
              "ae054080bcfd04c84e0820e0cf74b31f4a422d7c",
            ],
            "tree": "24224c8f5d4cb40dc61f4210e7eb2c964f7e2407",
          },
          "oid": "3c945912219e6fc27a9100bf099687c69c88afed",
          "payload": "tree 24224c8f5d4cb40dc61f4210e7eb2c964f7e2407
      parent ae054080bcfd04c84e0820e0cf74b31f4a422d7c
      author Will Hilton <wmhilton@gmail.com> 1501475810 -0400
      committer Will Hilton <wmhilton@gmail.com> 1501475810 -0400
      
      Update gitignore
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501475755,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501475755,
              "timezoneOffset": 240,
            },
            "gpgsig": "-----BEGIN PGP SIGNATURE-----
      Version: GnuPG v1
      
      iQIcBAABAgAGBQJZfrOrAAoJEJYJuKWSi6a5VWMP/il3myaUFoxh2DaM/1+F5GFC
      OdS+jUheAMak+M8s87kGrH8Fhv+q46RpSIrrQoz9COYM0tBFDygn2xiIdoMgqwP+
      uSXVRWzawZS+0T0nYIVCZLAN41iniL6um3XopNExpOF6rzsgi5t4s+Ch2fksOhBz
      Ze7jVtFOrmd2O9QlofgM9ICXJDJcrFRd9tPSQO9Nu4sJPpZjcYUfIfOcSIvwrB6p
      ySR4Kyh9zrNRxxY8LEbcXZGvet2wvmhBV6oQo1Xh++E5xINvcHHNo0frZl+/wSSm
      QpVE4ErEOBKYnjFqrtsdra9fmAa30/gl0pC3kBbAYdqbB1k0LgWeBfZ08Lmw5qON
      ZEDzm2jV9PFCuDs6DTk20dguyhIQIvSetpM8LEWUpVSUiXMJkJs48TZ5nTry79me
      QHf3gGNTZ6TQ9Wnjj7QXplVHFMbUc/9TJkXwQ1yYiRCY4z6g9j75qEZmhmWcUg5G
      1wHb2xcx5uNysb8gFJT4Anb1GL9VdNAy82uaEt7OgpaFozLnqS/ZqZljnM4VUY+e
      A0/Fw1cirSCuVCboA3pPNFyD5vrQcYU+RYEyxdMCf9BBO1/Zuf2qfsVOcIr3hGB6
      EaqfZgz3hL/6DRoaira+wo6vQWDLDfbkKmJTSVTXO/p9gWhOGo2J1w75fJmmwbte
      DW9rcJWg376XhOdUJYjl
      =kq+d
      -----END PGP SIGNATURE-----",
            "message": "Finished implementing fetching trees and blobs from Github API, even if we can't push to it.
      ",
            "parent": [
              "3e80cede3c2a753a5272ed4d93496b67bb65cb0d",
            ],
            "tree": "6b858a95cc8e87677aff79a645ae178923caa5f5",
          },
          "oid": "ae054080bcfd04c84e0820e0cf74b31f4a422d7c",
          "payload": "tree 6b858a95cc8e87677aff79a645ae178923caa5f5
      parent 3e80cede3c2a753a5272ed4d93496b67bb65cb0d
      author Will Hilton <wmhilton@gmail.com> 1501475755 -0400
      committer Will Hilton <wmhilton@gmail.com> 1501475755 -0400
      
      Finished implementing fetching trees and blobs from Github API, even if we can't push to it.
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501462174,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501462174,
              "timezoneOffset": 240,
            },
            "gpgsig": "-----BEGIN PGP SIGNATURE-----
      Version: GnuPG v1
      
      iQIcBAABAgAGBQJZfn6eAAoJEJYJuKWSi6a5H/wP/0iG/chGZyd1b0ZIpI43saW9
      GzGZsKMgUmCmy+CWPIUDJ5p6p045xBDwRrMqdKPvDsJrpDmcUvV8usbL3nQWKvZj
      oeSeOvC4C6yw6k66Zr0YtCrcAjqfAUAsyEdiZ+7JNigDB9MqUufw2sYurlulYtBu
      2zv22QIep5AYG0pDhSWFbeNuzesL+uk1sxoGTqQN7ER/qnKPWPQwMBNezpA65a3O
      WgH2lnPpyDPc6S356Nkr8f9fvQMxx66vXdR07cIw9gsA6dzgW+aUC9w4rAZ9Afk2
      SPsARmm8DH1vwwQMbiVzcKuvZ5/yWpy2XJjR2v/IhtD8dtYZDAlUbq+5jIpS9eoa
      046xp7GJ5cawOXhoWJfpvmj9ozFkQA8yZvNQ/DmUX7mrknR3pvOuxKFd/WAHZ0R/
      M696r6MIbAWWmy6/g76qcj//oEhlTWiaoxqBL5HNxRIAJzhM8gGBmtv7L+mSxKtb
      b5foIdbQZ/s890Cnm632KxTQdPkVwInP7oratrYsvpXoe+X6/EOYvhPZYaFARm+C
      KS0bq7XbfGxgswD7/6rOjOL4G3WNs0eBBf4KTOZQ4HLM72cjgcMsSSgHMUarLfCo
      KLW+2DEuHJhzF4yBcR9uSUdT0t/BbqXpRwNL0QI8nOKmvbuZqMkDHJZHOCqbjn+8
      hkMXWZGGpdRSNcNY9Hw8
      =VFL/
      -----END PGP SIGNATURE-----",
            "message": "My oh shit moment
      ",
            "parent": [
              "1c04ba2c3b7c61cdfc0ddc3f9515116bc0e06863",
            ],
            "tree": "d1a3e8c5371d481b54e32916da162e08a87ad294",
          },
          "oid": "3e80cede3c2a753a5272ed4d93496b67bb65cb0d",
          "payload": "tree d1a3e8c5371d481b54e32916da162e08a87ad294
      parent 1c04ba2c3b7c61cdfc0ddc3f9515116bc0e06863
      author Will Hilton <wmhilton@gmail.com> 1501462174 -0400
      committer Will Hilton <wmhilton@gmail.com> 1501462174 -0400
      
      My oh shit moment
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501454660,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501454660,
              "timezoneOffset": 240,
            },
            "gpgsig": "-----BEGIN PGP SIGNATURE-----
      Version: GnuPG v1
      
      iQIcBAABAgAGBQJZfmFEAAoJEJYJuKWSi6a5UeUP/3H2AdaOG5g1awkyHSC7sax9
      ZAQZhHumcufXoe4jNlKNogk0SUNud7H9dbhG3D7pbpujrLfjPPQ5rrQ5k2RdbuzR
      /YRuPPv9fdukWSCX3tXp63BzeNF18i/scIODgX2tT3RmihRldSWopgGpfRnks9o1
      cTAhmhjEIOH2wNki7u0M9WT6ntSUw99kglZ2vQGlExp97NFuVS68LsGjdlOpL/Lx
      kYxZUap5NVU1CFQZRgeSKZYKGVanuAbSFrGp5dHdY33YXxUQ2POzzH/sZIRRvnFZ
      T11K4AN4O7NhO0nujJS9VDrNgU20Kxwxl9FsVMwjSDdlf8ZROVbkse1U/pGjchwN
      V+1j3wMzbu0AHCcqkMB5zny/6fLrZigclOTXgq/zFiwh4FjMYwraGIKIYpTWYQ65
      d+BfM3nb7j6otAQvrxiIyNe7dwWPI39OZeFk6krAQNg1Lm1cxWwqWiWgXpZAmQwd
      yNlgQ9WLjZqiKUI8uxYJB3IznpDjIvO7t8Fq2EmDF0L4/t2LTD4JIGPOlKBx0Abr
      5J9lI+2GLTk1ZRPpDk/7w/UJpSxoeGyo5+bI9RaWQRgzkpSLyPTlvipuBLgZefj2
      njEC13b2FdnupU2qhjTqptwh1t5qrOQ4COYehMFJyhHllu/S1gV53pdBQ3N1sw35
      R4YVFfBN+FJiRwiGq3vn
      =zxDV
      -----END PGP SIGNATURE-----",
            "message": "Git init, and parts of git fetch
      ",
            "parent": [
              "1e40fdfba1cf17f3c9f9f3d6b392b1865e5147b9",
            ],
            "tree": "dd92ed7e55ddc0c74f467a8899cc281d909c6bb9",
          },
          "oid": "1c04ba2c3b7c61cdfc0ddc3f9515116bc0e06863",
          "payload": "tree dd92ed7e55ddc0c74f467a8899cc281d909c6bb9
      parent 1e40fdfba1cf17f3c9f9f3d6b392b1865e5147b9
      author Will Hilton <wmhilton@gmail.com> 1501454660 -0400
      committer Will Hilton <wmhilton@gmail.com> 1501454660 -0400
      
      Git init, and parts of git fetch
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501381894,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1501381894,
              "timezoneOffset": 240,
            },
            "gpgsig": "-----BEGIN PGP SIGNATURE-----
      Version: GnuPG v1
      
      iQIcBAABAgAGBQJZfUUGAAoJEJYJuKWSi6a51VIQAJPwVk7bFWbNoLbi9Hi931k3
      E6kGW8JnWwcT6Y7fpm0oNpoXt+UzqJdUhVTi+79ws3yKc0u1cA23nVXDUQYmNBT7
      3YkzXP2b6OE8i7n0ffzWbOIwHqWPn7lm0RlssSEYMAwGzDTP4fj2isRCFBqQ2lb3
      dqp7ZbzikvkkQONs9AKpE7LpWYTVuyElBwO2RtlIcZQrs29fBxZg4q4fkF+mqOhp
      DMWMIvTNeCa35sjmWh4+iPXO2CtoYVKXfCzZStzleeCuwQGRhfCLxrxtcuXOREjG
      DilGnCZ0iM9+ClzD4wDUf/aY3F5exyq2oqktIq78EhFvIIozY+gUaTn6zXicr5ud
      30QQP063Tf8wC3Cy95aEq9QqLYkMXhOYBDym5fWawEWo7ssmOIW1o0ISfSI8pTVZ
      bZr5f9gQZETlTWhSPh5IGqqdHrI2fw5pkmO1N/OEn4L8D7R8josty28V4+wk2gsO
      wUSPyBv7EpVx2JtO+9Wu941fZK2qOBBmTjcTYys9PQeY9UHtrTQ3y/1r/qdLpdUH
      9HK/x5yNHqpnSATHpRiZnfkvKfaxxwIbaOLBPV8khPa/zu9dD+0WxDXStLVBWfXg
      MvYAu4q+mQSgON1Qu+kWg67lNhx//kRH0K+vUMJMIvc8M+yUgkJhRqH/HIEzEcJV
      ee4fN2IIWX0CTNr8Fs8a
      =0Txp
      -----END PGP SIGNATURE-----",
            "message": "Initial commit
      ",
            "parent": [],
            "tree": "421909592ea5e22c6dda69d1cc85118240478444",
          },
          "oid": "1e40fdfba1cf17f3c9f9f3d6b392b1865e5147b9",
          "payload": "tree 421909592ea5e22c6dda69d1cc85118240478444
      author Will Hilton <wmhilton@gmail.com> 1501381894 -0400
      committer Will Hilton <wmhilton@gmail.com> 1501381894 -0400
      
      Initial commit
      ",
        },
      ]
    `)
  })
  it('HEAD depth', async () => {
    const { fs, gitdir } = await makeFixture('test-log')
    const commits = await log({ fs, gitdir, ref: 'HEAD', depth: 1 })
    expect(commits.length).toBe(1)
  })
  it('HEAD since', async () => {
    const { fs, gitdir } = await makeFixture('test-log')
    const commits = await log({
      fs,
      gitdir,
      ref: 'HEAD',
      since: new Date(1501462174000),
    })
    expect(commits.length).toBe(2)
  })
  it('shallow branch', async () => {
    const { fs, gitdir } = await makeFixture('test-log')
    const commits = await log({ fs, gitdir, ref: 'origin/shallow-branch' })
    expect(commits).toMatchInlineSnapshot(`
      [
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1502484200,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "Will Hilton",
              "timestamp": 1502484200,
              "timezoneOffset": 240,
            },
            "gpgsig": "-----BEGIN PGP SIGNATURE-----
      Version: GnuPG v1
      
      iQIcBAABAgAGBQJZjhboAAoJEJYJuKWSi6a5V5UP/040SfemJ13PRBXst2eB59gs
      3hPx29DRKBhFtvk+uS+8523/hUfry2oeWWd6YRkcnkxxAUtBnfzVkI9AgRIc1NTM
      h5XtLMQubCAKw8JWvVvoXETzwVAODmdmvC4WSQCLu+opoe6/W7RvkrTD0pbkwH4E
      MXoha59sIWZ/FacZX6ByYqhFykfJL8gCFvRSzjiqBIbsP7Xq2Mh4jkAKYl5zxV3u
      qCk26hnhL++kwfXlu2YdGtB9+lj3pk1NeWqR379zRzh4P10FxXJ18qSxczbkAFOY
      6o5h7a/Mql1KqWB9EFBupCpjydmpAtPo6l1Us4a3liB5LJvCh9xgR2HtShR4b97O
      nIpXP4ngy4z9UyrXXxxpiQQn/kVn/uKgtvGp8nOFioo61PCi9js2QmQxcsuBOeO+
      DdFq5k2PMNZLwizt4P8EGfVJoPbLhdYP4oWiMCuYV/2fNh0ozl/q176HGszlfrke
      332Z0maJ3A5xIRj0b7vRNHV8AAl9Dheo3LspjeovP2iycCHFP03gSpCKdLRBRC4T
      X10BBFD8noCMXJxb5qenrf+eKRd8d4g7JtcyzqVgkBQ68GIG844VWRBolOzx4By5
      cAaw/SYIZG3RorAc11iZ7sva0jFISejmEzIebuChSzdWO2OOWRVvMdhyZwDLUgAb
      Qixh2bmPgr3h9nxq2Dmn
      =4+DN
      -----END PGP SIGNATURE-----",
            "message": "Improve resolveRef to handle more kinds of refs. Add tests
      ",
            "parent": [
              "b4f8206d9e359416b0f34238cbeb400f7da889a8",
            ],
            "tree": "e0b8f3574060ee24e03e4af3896f65dd208a60cc",
          },
          "oid": "e10ebb90d03eaacca84de1af0a59b444232da99e",
          "payload": "tree e0b8f3574060ee24e03e4af3896f65dd208a60cc
      parent b4f8206d9e359416b0f34238cbeb400f7da889a8
      author Will Hilton <wmhilton@gmail.com> 1502484200 -0400
      committer Will Hilton <wmhilton@gmail.com> 1502484200 -0400
      
      Improve resolveRef to handle more kinds of refs. Add tests
      ",
        },
      ]
    `)
  })

  it('includes changes for a shallow boundary', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const gitdir = path.join(dir, '.git')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const originalContent = 'original content'
    const updatedContent = 'updated content'
    const updatedOid = (await hashBlob({ object: updatedContent })).oid

    await init({ fs, dir })
    await fs.write(path.join(dir, 'a.txt'), originalContent)
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author, message: 'Initial commit' })
    await fs.write(path.join(dir, 'a.txt'), updatedContent)
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author, message: 'Update a.txt' })

    const head = await resolveRef({ fs, dir, ref: 'HEAD' })
    await fs.write(path.join(gitdir, 'shallow'), `${head}\n`)

    const commits = await log({ fs, dir, includeChanges: true })

    expect(commits).toHaveLength(1)
    expect(commits[0].commit.changes).toEqual([[updatedOid, null, 'a.txt']])
  })
  it('has correct payloads and gpgsig', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-log')
    // Test
    const commits = await log({ fs, gitdir, ref: 'HEAD' })
    expect(commits.length).toBe(5)
    // Verify
    for (const commit of commits) {
      const { valid } = await pgp.verify({
        payload: commit.payload,
        publicKey: `-----BEGIN PGP PUBLIC KEY BLOCK-----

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
dGs=
=QSo+
-----END PGP PUBLIC KEY BLOCK-----`,
        signature: commit.commit.gpgsig,
      })
      expect(valid).toEqual(['9609b8a5928ba6b9'])
    }
  })
  it('with complex merging history', async () => {
    const { fs, gitdir } = await makeFixture('test-log-complex')
    const commits = await log({ fs, gitdir, ref: 'master' })
    expect(commits).toMatchInlineSnapshot(`
      [
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605340,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605340,
              "timezoneOffset": 240,
            },
            "message": "Merge branches 'foo' and 'baz'
      ",
            "parent": [
              "8bb702b66d8def74b2a9642309eb23a5f76779dc",
              "ccc9ef071f1b27210fa0df2f8665f4ad550358e8",
              "1ce759dd468c1ea830e8befbbdcf79e591346153",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "9eeab5143ea4a6dde4ede004e4882e2467dde340",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent 8bb702b66d8def74b2a9642309eb23a5f76779dc
      parent ccc9ef071f1b27210fa0df2f8665f4ad550358e8
      parent 1ce759dd468c1ea830e8befbbdcf79e591346153
      author William Hilton <wmhilton@gmail.com> 1528605340 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605340 -0400
      
      Merge branches 'foo' and 'baz'
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605325,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605325,
              "timezoneOffset": 240,
            },
            "message": "Other sixth commit
      ",
            "parent": [
              "f1eca35203ee2b578f23e0e7c8b8c2c48927d597",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "8bb702b66d8def74b2a9642309eb23a5f76779dc",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent f1eca35203ee2b578f23e0e7c8b8c2c48927d597
      author William Hilton <wmhilton@gmail.com> 1528605325 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605325 -0400
      
      Other sixth commit
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605315,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605315,
              "timezoneOffset": 240,
            },
            "message": "Sixth commit
      ",
            "parent": [
              "f1eca35203ee2b578f23e0e7c8b8c2c48927d597",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "1ce759dd468c1ea830e8befbbdcf79e591346153",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent f1eca35203ee2b578f23e0e7c8b8c2c48927d597
      author William Hilton <wmhilton@gmail.com> 1528605315 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605315 -0400
      
      Sixth commit
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605295,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605295,
              "timezoneOffset": 240,
            },
            "message": "Fifth commit
      ",
            "parent": [
              "6cabb8ab77d3fc40858db84416dfd1a41fe1c2fd",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "f1eca35203ee2b578f23e0e7c8b8c2c48927d597",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent 6cabb8ab77d3fc40858db84416dfd1a41fe1c2fd
      author William Hilton <wmhilton@gmail.com> 1528605295 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605295 -0400
      
      Fifth commit
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605245,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605245,
              "timezoneOffset": 240,
            },
            "message": "Merge branch 'bar' into foo
      ",
            "parent": [
              "ad5f1992b8ff758bc9fe457acf905093dd75b7b1",
              "ec2db34cd04249ea6c31ed6d367656b0f2ab25c6",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "ccc9ef071f1b27210fa0df2f8665f4ad550358e8",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent ad5f1992b8ff758bc9fe457acf905093dd75b7b1
      parent ec2db34cd04249ea6c31ed6d367656b0f2ab25c6
      author William Hilton <wmhilton@gmail.com> 1528605245 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605245 -0400
      
      Merge branch 'bar' into foo
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605228,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605228,
              "timezoneOffset": 240,
            },
            "message": "Other fourth commit
      ",
            "parent": [
              "b5129e2726d68c93ed09a3eaec9dda5e76fd4a87",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "ec2db34cd04249ea6c31ed6d367656b0f2ab25c6",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent b5129e2726d68c93ed09a3eaec9dda5e76fd4a87
      author William Hilton <wmhilton@gmail.com> 1528605228 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605228 -0400
      
      Other fourth commit
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605214,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605214,
              "timezoneOffset": 240,
            },
            "message": "Fourth commit
      ",
            "parent": [
              "c4e447f61fcaf49032265bfe3dea32383339d910",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "ad5f1992b8ff758bc9fe457acf905093dd75b7b1",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent c4e447f61fcaf49032265bfe3dea32383339d910
      author William Hilton <wmhilton@gmail.com> 1528605214 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605214 -0400
      
      Fourth commit
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605200,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605200,
              "timezoneOffset": 240,
            },
            "message": "Other third commit
      ",
            "parent": [
              "6cabb8ab77d3fc40858db84416dfd1a41fe1c2fd",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "b5129e2726d68c93ed09a3eaec9dda5e76fd4a87",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent 6cabb8ab77d3fc40858db84416dfd1a41fe1c2fd
      author William Hilton <wmhilton@gmail.com> 1528605200 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605200 -0400
      
      Other third commit
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605169,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605169,
              "timezoneOffset": 240,
            },
            "message": "Third commit
      ",
            "parent": [
              "6cabb8ab77d3fc40858db84416dfd1a41fe1c2fd",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "c4e447f61fcaf49032265bfe3dea32383339d910",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent 6cabb8ab77d3fc40858db84416dfd1a41fe1c2fd
      author William Hilton <wmhilton@gmail.com> 1528605169 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605169 -0400
      
      Third commit
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605133,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605133,
              "timezoneOffset": 240,
            },
            "message": "Second commit
      ",
            "parent": [
              "4acc58cd881f48c4662c4554ab268e77bcd34b71",
            ],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "6cabb8ab77d3fc40858db84416dfd1a41fe1c2fd",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      parent 4acc58cd881f48c4662c4554ab268e77bcd34b71
      author William Hilton <wmhilton@gmail.com> 1528605133 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605133 -0400
      
      Second commit
      ",
        },
        {
          "commit": {
            "author": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605128,
              "timezoneOffset": 240,
            },
            "committer": {
              "email": "wmhilton@gmail.com",
              "name": "William Hilton",
              "timestamp": 1528605128,
              "timezoneOffset": 240,
            },
            "message": "Initial commit
      ",
            "parent": [],
            "tree": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
          },
          "oid": "4acc58cd881f48c4662c4554ab268e77bcd34b71",
          "payload": "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
      author William Hilton <wmhilton@gmail.com> 1528605128 -0400
      committer William Hilton <wmhilton@gmail.com> 1528605128 -0400
      
      Initial commit
      ",
        },
      ]
    `)
  })

  it('filters commits by author', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const alice = {
      name: 'Alice',
      email: 'alice@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const bob = {
      name: 'Bob',
      email: 'bob@example.com',
      timestamp: 1262356980,
      timezoneOffset: 0,
    }
    await init({ fs, dir })
    await fs.write(path.join(dir, 'a.txt'), 'a')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author: alice, message: 'Alice first' })
    await fs.write(path.join(dir, 'a.txt'), 'b')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author: bob, message: 'Bob only' })
    await fs.write(path.join(dir, 'a.txt'), 'c')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author: alice, message: 'Alice second' })

    const all = await log({ fs, dir })
    expect(all.map(({ commit }) => commit.message.trim())).toEqual([
      'Alice second',
      'Bob only',
      'Alice first',
    ])

    // Match by author name.
    const byName = await log({ fs, dir, author: 'Alice' })
    expect(byName.map(({ commit }) => commit.message.trim())).toEqual([
      'Alice second',
      'Alice first',
    ])

    // The pattern is case-insensitive and matches the "Name <email>" string.
    const byEmail = await log({ fs, dir, author: 'BOB@EXAMPLE' })
    expect(byEmail.map(({ commit }) => commit.message.trim())).toEqual([
      'Bob only',
    ])

    // The pattern is a regular expression, so metacharacters are active:
    // the "." in the pattern matches the "." in the email address.
    const byRegex = await log({ fs, dir, author: 'alice.example' })
    expect(byRegex.map(({ commit }) => commit.message.trim())).toEqual([
      'Alice second',
      'Alice first',
    ])

    // A pattern that matches nothing resolves to an empty array.
    await expect(log({ fs, dir, author: 'nobody' })).resolves.toEqual([])

    // An invalid regular expression rejects.
    await expect(log({ fs, dir, author: '(' })).rejects.toThrow(
      /Invalid regular expression/
    )
  })

  it('author filter matches the author, not the committer', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const alice = {
      name: 'Alice',
      email: 'alice@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const bob = {
      name: 'Bob',
      email: 'bob@example.com',
      timestamp: 1262356980,
      timezoneOffset: 0,
    }
    await init({ fs, dir })
    await fs.write(path.join(dir, 'a.txt'), 'a')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({
      fs,
      dir,
      author: alice,
      committer: bob,
      message: 'Alice authored, Bob committed',
    })

    const byAuthor = await log({ fs, dir, author: 'Alice' })
    expect(byAuthor.map(({ commit }) => commit.message.trim())).toEqual([
      'Alice authored, Bob committed',
    ])

    // Bob only appears as the committer, so the filter must not match him.
    await expect(log({ fs, dir, author: 'Bob' })).resolves.toEqual([])
  })

  it('author filter counts depth against matching commits', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const alice = {
      name: 'Alice',
      email: 'alice@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const bob = {
      name: 'Bob',
      email: 'bob@example.com',
      timestamp: 1262356980,
      timezoneOffset: 0,
    }
    await init({ fs, dir })
    for (let i = 0; i < 5; i++) {
      await fs.write(path.join(dir, 'a.txt'), `content ${i}`)
      await add({ fs, dir, filepath: 'a.txt' })
      // Commits are listed newest-first, so alternate authors with i.
      await commit({
        fs,
        dir,
        author: i % 2 === 0 ? alice : bob,
        message: `Commit ${i}`,
      })
    }

    // Like `git log --author --max-count`, `depth` limits the number of
    // *matching* commits, so the walk continues past commits by Bob.
    const commits = await log({ fs, dir, author: 'Alice', depth: 2 })
    expect(commits.map(({ commit }) => commit.message.trim())).toEqual([
      'Commit 4',
      'Commit 2',
    ])
  })

  it('author filter combines with filepath', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const alice = {
      name: 'Alice',
      email: 'alice@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const bob = {
      name: 'Bob',
      email: 'bob@example.com',
      timestamp: 1262356980,
      timezoneOffset: 0,
    }
    await init({ fs, dir })
    await fs.write(path.join(dir, 'a.txt'), 'a')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author: alice, message: 'Alice first' })
    await fs.write(path.join(dir, 'a.txt'), 'b')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author: bob, message: 'Bob only' })
    await fs.write(path.join(dir, 'a.txt'), 'c')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({ fs, dir, author: alice, message: 'Alice second' })

    const all = await log({ fs, dir, filepath: 'a.txt' })
    expect(all.map(({ commit }) => commit.message.trim())).toEqual([
      'Alice second',
      'Bob only',
      'Alice first',
    ])

    // File tracking still sees every content change, but only Alice's
    // commits are listed.
    const byAuthor = await log({ fs, dir, filepath: 'a.txt', author: 'Alice' })
    expect(byAuthor.map(({ commit }) => commit.message.trim())).toEqual([
      'Alice second',
      'Alice first',
    ])
  })

  function stamp(timestamp) {
    return {
      name: 'Test',
      email: 'test@example.com',
      timestamp,
      timezoneOffset: 0,
    }
  }

  it('filepath history follows a rename back to the adding commit', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir })
    await fs.write(path.join(dir, 'old.txt'), 'same\n')
    await add({ fs, dir, filepath: 'old.txt' })
    await commit({
      fs,
      dir,
      message: 'add old',
      author: stamp(1000),
      committer: stamp(1000),
    })
    await remove({ fs, dir, filepath: 'old.txt' })
    await fs.rm(path.join(dir, 'old.txt'))
    await fs.write(path.join(dir, 'new.txt'), 'same\n')
    await add({ fs, dir, filepath: 'new.txt' })
    await commit({
      fs,
      dir,
      message: 'rename to new',
      author: stamp(2000),
      committer: stamp(2000),
    })
    await fs.write(path.join(dir, 'new.txt'), 'edited\n')
    await add({ fs, dir, filepath: 'new.txt' })
    await commit({
      fs,
      dir,
      message: 'edit new',
      author: stamp(3000),
      committer: stamp(3000),
    })

    const commits = await log({
      fs,
      dir,
      filepath: 'new.txt',
      follow: true,
    })
    expect(commits.map(({ commit }) => commit.message.trim())).toEqual([
      'edit new',
      'rename to new',
      'add old',
    ])
  })

  it('filepath follow keeps the add across a merge rename', async () => {
    const { fs, dir } = await makeFixture('test-init')
    const blob = await writeBlob({ fs, dir, blob: Buffer.from('same\n') })
    const note = await writeBlob({ fs, dir, blob: Buffer.from('note\n') })
    const other = await writeBlob({ fs, dir, blob: Buffer.from('other\n') })
    const empty = await writeTree({ fs, dir, tree: [] })
    const added = await writeTree({
      fs,
      dir,
      tree: [{ mode: '100644', path: 'old.txt', oid: blob, type: 'blob' }],
    })
    const changed = await writeTree({
      fs,
      dir,
      tree: [
        { mode: '100644', path: 'old.txt', oid: blob, type: 'blob' },
        { mode: '100644', path: 'note.txt', oid: note, type: 'blob' },
      ],
    })
    const side = await writeTree({
      fs,
      dir,
      tree: [{ mode: '100644', path: 'other.txt', oid: other, type: 'blob' }],
    })
    const renamed = await writeTree({
      fs,
      dir,
      tree: [
        { mode: '100644', path: 'new.txt', oid: blob, type: 'blob' },
        { mode: '100644', path: 'note.txt', oid: note, type: 'blob' },
      ],
    })
    const make = (message, parent, tree, timestamp) => {
      const person = {
        name: 'Test',
        email: 'test@example.com',
        timestamp,
        timezoneOffset: 0,
      }
      return writeCommit({
        fs,
        dir,
        commit: {
          message,
          tree,
          parent,
          author: person,
          committer: person,
        },
      })
    }
    const root = await make('R', [], empty, 500)
    const add = await make('A', [root], added, 1000)
    const sideCommit = await make('B', [root], side, 1900)
    const parent = await make('P', [add], changed, 2000)
    const merge = await make('M', [parent, sideCommit], renamed, 3000)

    const commits = await log({
      fs,
      dir,
      ref: merge,
      filepath: 'new.txt',
      follow: true,
    })
    expect(commits.map(({ commit }) => commit.message.trim())).toEqual([
      'M',
      'A',
    ])
  })

  it('filepath history since keeps the commit inside the window', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir })
    await fs.write(path.join(dir, 'a.txt'), 'base\n')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({
      fs,
      dir,
      message: 'base',
      author: stamp(2000),
      committer: stamp(2000),
    })
    await fs.write(path.join(dir, 'a.txt'), 'edited\n')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({
      fs,
      dir,
      message: 'edit',
      author: stamp(3000),
      committer: stamp(3000),
    })

    const commits = await log({
      fs,
      dir,
      filepath: 'a.txt',
      since: new Date(2500 * 1000),
    })
    expect(commits.map(({ commit }) => commit.message.trim())).toEqual(['edit'])
  })

  it('filepath history since skips a commit that did not change the file', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir })
    await fs.write(path.join(dir, 'a.txt'), 'base\n')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({
      fs,
      dir,
      message: 'base',
      author: stamp(2000),
      committer: stamp(2000),
    })
    await fs.write(path.join(dir, 'other.txt'), 'note\n')
    await add({ fs, dir, filepath: 'other.txt' })
    await commit({
      fs,
      dir,
      message: 'untouched',
      author: stamp(2800),
      committer: stamp(2800),
    })
    await fs.write(path.join(dir, 'a.txt'), 'edited\n')
    await add({ fs, dir, filepath: 'a.txt' })
    await commit({
      fs,
      dir,
      message: 'edit',
      author: stamp(3000),
      committer: stamp(3000),
    })

    const commits = await log({
      fs,
      dir,
      filepath: 'a.txt',
      since: new Date(2500 * 1000),
    })
    expect(commits.map(({ commit }) => commit.message.trim())).toEqual(['edit'])
  })

  it('filepath history depth counts file commits', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir })
    const steps = [
      { message: 'first', body: '1\n', timestamp: 1000 },
      { message: 'second', body: '2\n', timestamp: 2000 },
      { message: 'third', body: '3\n', timestamp: 3000 },
    ]
    for (const step of steps) {
      await fs.write(path.join(dir, 'a.txt'), step.body)
      await add({ fs, dir, filepath: 'a.txt' })
      await commit({
        fs,
        dir,
        message: step.message,
        author: stamp(step.timestamp),
        committer: stamp(step.timestamp),
      })
    }

    const commits = await log({ fs, dir, filepath: 'a.txt', depth: 1 })
    expect(commits.map(({ commit }) => commit.message.trim())).toEqual([
      'third',
    ])
  })
})
