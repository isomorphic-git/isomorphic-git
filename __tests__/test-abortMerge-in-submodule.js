/* eslint-env node, browser, jasmine */
import {
  Errors,
  merge,
  readBlob,
  resolveRef,
  abortMerge,
  add,
  listFiles,
  STAGE,
  TREE,
  WORKDIR,
  walk,
  init,
  commit,
  branch,
  checkout,
  statusMatrix,
  remove,
  writeBlob,
  readTree,
  writeTree,
  updateIndex,
  annotatedTag,
} from 'isomorphic-git'
import {
  GitIndex,
  GitIndexManager,
  modified,
} from 'isomorphic-git/internal-apis'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'
import { caseInsensitive } from './__helpers__/caseInsensitive.js'

const author = { name: 't', email: 't@t', timestamp: 1000, timezoneOffset: 0 }

// From the call on, listing a folder above `dir` fails, as without the
// permission to read it.
function denyListingAbove(fs, dir) {
  const readdir = fs._readdir
  fs._readdir = async (filepath, ...args) => {
    const at = filepath.replace(/[\\/]+$/, '')
    const above =
      at.length < dir.length &&
      dir.startsWith(at) &&
      /^[\\/]/.test(dir.slice(at.length))
    if (above) {
      throw Object.assign(
        new Error(`EACCES: permission denied, scandir '${filepath}'`),
        { code: 'EACCES' }
      )
    }
    return readdir(filepath, ...args)
  }
}

// From the call on, `fs` reports stats the way Studio Web's File System
// Access fs does: no inode, device or mode. Here every file also has the same
// times, so two files of the same size have the same stats.
function statsLikeFileSystemAccess(fs) {
  for (const command of ['_lstat', '_stat']) {
    const original = fs[command]
    fs[command] = async (...args) => {
      const st = await original(...args)
      return {
        isFile: () => st.isFile(),
        isDirectory: () => st.isDirectory(),
        isSymbolicLink: () => st.isSymbolicLink(),
        ino: 0,
        dev: 0,
        mode: 0,
        uid: 0,
        gid: 0,
        size: st.isDirectory() ? 0 : st.size,
        mtimeMs: 0,
        ctimeMs: 0,
      }
    }
  }
}

describe('abortMerge', () => {
  it('write conflicted files to index at different stages', async () => {
    // Setup
    const { gitdir, gitdirsmfullpath, dir, fs } =
      await makeFixtureAsSubmodule('test-abortMerge')

    const branchA = await resolveRef({ fs, gitdir, ref: 'a' })
    const branchB = await resolveRef({ fs, gitdir, ref: 'b' })
    const ancestor = '2d7b1a9b82e52bd8648cf156aa559eff3a27a678' // common ancestor, hard coded, not ideal

    const fileAVersions = [
      await readBlob({ fs, gitdir, oid: ancestor, filepath: 'a' }),
      await readBlob({ fs, gitdir, oid: branchA, filepath: 'a' }),
      await readBlob({ fs, gitdir, oid: branchB, filepath: 'a' }),
    ]

    const fileBVersions = [
      await readBlob({ fs, gitdir, oid: ancestor, filepath: 'b' }),
      await readBlob({ fs, gitdir, oid: branchA, filepath: 'b' }),
      await readBlob({ fs, gitdir, oid: branchB, filepath: 'b' }),
    ]

    // Test
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'b',
        abortOnConflict: false,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)

    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async function (index) {
        expect(index.unmergedPaths.length).toEqual(2)
        expect(index.entriesFlat.length).toBe(7)
        expect(index.unmergedPaths).toContain('a')
        expect(index.unmergedPaths).toContain('b')
        expect(index.entriesMap.get('a').stages.length).toBe(4)
        expect(index.entriesMap.get('b').stages.length).toBe(4)
        expect(index.entriesMap.get('c').stages.length).toBe(1)
        const fileAStages = [
          await readBlob({
            fs,
            gitdir,
            oid: index.entriesMap.get('a').stages[1].oid,
          }),
          await readBlob({
            fs,
            gitdir,
            oid: index.entriesMap.get('a').stages[2].oid,
          }),
          await readBlob({
            fs,
            gitdir,
            oid: index.entriesMap.get('a').stages[3].oid,
          }),
        ]
        const fileBStages = [
          await readBlob({
            fs,
            gitdir,
            oid: index.entriesMap.get('b').stages[1].oid,
          }),
          await readBlob({
            fs,
            gitdir,
            oid: index.entriesMap.get('b').stages[2].oid,
          }),
          await readBlob({
            fs,
            gitdir,
            oid: index.entriesMap.get('b').stages[3].oid,
          }),
        ]
        expect(fileAVersions).toEqual(fileAStages)
        expect(fileBVersions).toEqual(fileBStages)
      }
    )
  })

  it('abort merge without touching anything', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-abortMerge')

    // Test
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'b',
        abortOnConflict: false,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
      })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)

    await abortMerge({ fs, dir, gitdir })

    const trees = [TREE({ ref: 'HEAD' }), WORKDIR(), STAGE()]
    await walk({
      fs,
      dir,
      gitdir,
      trees,
      map: async function (path, [head, workdir, index]) {
        if (path === '.') return

        if (head && index) {
          expect([path, await head.mode()]).toEqual([path, await index.mode()])
          expect([path, await head.oid()]).toEqual([path, await index.oid()])
        }

        expect(await modified(index, head)).toBe(false)

        // Original comment: only since we didn't touch anything
        // expect(await modified(workdir, head)).toBe(false)
        // 2025 comment: The above test is not valid now because something was added during the test. Namely a .git file for a submodule.
        // GitIgnoreManager already ignores .git, and GitIgnoreManager is often used by isometric-git.
        // Yet a .git file appears to be detected in a workdir. That implies workdir hasn't yet filtered out ignored files.
        // So a difference is a detected. This may be fine. Or, is it an insight into a problem.
        // Where is there an explanation of how "walk" interacts with "ignore"?

        // expect(await modified(index, workdir)).toBe(false)
        // 2025 comment: See above comment.
      },
    })
  })

  it('abort merge after modifying files in a directory', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-abortMerge')

    // Test
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'c',
        theirs: 'd',
        abortOnConflict: false,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
      })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)

    await fs.rm(`${dir}/a/a`)
    await fs.rmdir(`${dir}/a`)
    await fs.write(`${dir}/b/b`, 'new text for file b')
    await fs.write(`${dir}/c/c`, 'new text for file c')

    await abortMerge({ fs, dir, gitdir, commit: 'c' })

    const trees = [TREE({ ref: 'c' }), WORKDIR(), STAGE()]
    await walk({
      fs,
      dir,
      gitdir,
      trees,
      map: async function (path, [head, workdir, index]) {
        if (head && (await head.type()) === 'tree') return

        if (path === 'b') {
          expect(await modified(workdir, head)).toBe(false)
          expect(await modified(workdir, index)).toBe(false)
        }

        if (head && index) {
          expect([path, await head.mode()]).toEqual([path, await index.mode()])
          expect([path, await head.oid()]).toEqual([path, await index.oid()])
        }

        expect(await modified(index, head)).toBe(false)
      },
    })
    const fileCContent = new TextDecoder().decode(await fs.read(`${dir}/c/c`))
    const fileBContent = new TextDecoder().decode(await fs.read(`${dir}/b/b`))
    expect(fileCContent).toEqual('new text for file c')
    expect(fileBContent).not.toEqual('new text for file b')
  })

  it('abort merge after modifying files', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-abortMerge')

    // Test
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'b',
        abortOnConflict: false,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
      })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)

    await fs.rm(`${dir}/a`)
    await fs.write(`${dir}/b`, 'new text for file b')
    await fs.write(`${dir}/c`, 'new text for file c')

    await abortMerge({ fs, dir, gitdir })

    const trees = [TREE({ ref: 'HEAD' }), WORKDIR(), STAGE()]
    await walk({
      fs,
      dir,
      gitdir,
      trees,
      map: async function (path, [head, workdir, index]) {
        if (path === '.') return

        if (path === 'b') {
          expect(await modified(workdir, head)).toBe(false)
          expect(await modified(workdir, index)).toBe(false)
        }

        if (head && index) {
          expect([path, await head.mode()]).toEqual([path, await index.mode()])
          expect([path, await head.oid()]).toEqual([path, await index.oid()])
        }

        expect(await modified(index, head)).toBe(false)
      },
    })
    const fileCContent = new TextDecoder().decode(await fs.read(`${dir}/c`))
    const fileBContent = new TextDecoder().decode(await fs.read(`${dir}/b`))
    expect(fileCContent).toEqual('new text for file c')
    expect(fileBContent).not.toEqual('new text for file b')
  })

  it('uncache a file that has changes in the workdir (throw an error)', async () => {
    // Setup
    const { fs, gitdir, gitdirsmfullpath, dir } =
      await makeFixtureAsSubmodule('test-abortMerge')

    // Test
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'b',
        abortOnConflict: false,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
      })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)

    fs.write(`${dir}/c`, 'new changes to file c')
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async function (index) {
        index.delete({ filepath: 'c' })
      }
    )

    const fileAWorkdirVersion = await fs.read(`${dir}/a`).then(buffer => {
      return buffer.toString()
    })
    const fileBWorkdirVersion = await fs.read(`${dir}/b`).then(buffer => {
      return buffer.toString()
    })
    const fileCWorkdirVersion = await fs.read(`${dir}/c`).then(buffer => {
      return buffer.toString()
    })

    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.IndexResetError.code)

    const fileAContent = await fs.read(`${dir}/a`).then(buffer => {
      return buffer.toString()
    })
    const fileBContent = await fs.read(`${dir}/b`).then(buffer => {
      return buffer.toString()
    })
    const fileCContent = await fs.read(`${dir}/c`).then(buffer => {
      return buffer.toString()
    })

    const dirContents = await fs.readdir(dir)

    expect(dirContents.length).toBe(4)
    expect(fileAContent).toEqual(fileAWorkdirVersion)
    expect(fileBContent).toEqual(fileBWorkdirVersion)
    expect(fileCContent).toEqual(fileCWorkdirVersion)
  })

  it('workdir != index && index != head [stage a file and them modify in workdir] (throw an error)', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-abortMerge')

    // Test
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'b',
        abortOnConflict: false,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
      })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)

    await fs.write(`${dir}/a`, 'text that is in the index')
    await add({ fs, dir, gitdir, filepath: 'a' })
    await fs.write(`${dir}/a`, 'text that is in the workdir')

    const fileBWorkdirVersion = await fs.read(`${dir}/b`).then(buffer => {
      return buffer.toString()
    })
    const fileCWorkdirVersion = await fs.read(`${dir}/c`).then(buffer => {
      return buffer.toString()
    })

    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.IndexResetError.code)

    const fileAContent = await fs.read(`${dir}/a`).then(buffer => {
      return buffer.toString()
    })
    const fileBContent = await fs.read(`${dir}/b`).then(buffer => {
      return buffer.toString()
    })
    const fileCContent = await fs.read(`${dir}/c`).then(buffer => {
      return buffer.toString()
    })

    const dirContents = await fs.readdir(dir)

    expect(dirContents.length).toBe(4)
    expect(fileAContent).toEqual('text that is in the workdir')
    expect(fileBContent).toEqual(fileBWorkdirVersion)
    expect(fileCContent).toEqual(fileCWorkdirVersion)
  })

  it('workdir != index && index === head (keep our changes)', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-abortMerge')

    const head = await resolveRef({ fs, gitdir, ref: 'HEAD' })

    const fileAHeadVersion = await readBlob({
      fs,
      gitdir,
      oid: head,
      filepath: 'a',
    }).then(result => {
      return new TextDecoder().decode(result.blob)
    })
    const fileBHeadVersion = await readBlob({
      fs,
      gitdir,
      oid: head,
      filepath: 'b',
    }).then(result => {
      return new TextDecoder().decode(result.blob)
    })

    // Test
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'b',
        abortOnConflict: false,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
      })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)

    await fs.write(`${dir}/c`, 'new text for file c')
    await abortMerge({ fs, dir, gitdir })

    const fileAContent = await fs.read(`${dir}/a`).then(buffer => {
      return buffer.toString()
    })
    const fileBContent = await fs.read(`${dir}/b`).then(buffer => {
      return buffer.toString()
    })
    const fileCContent = await fs.read(`${dir}/c`).then(buffer => {
      return buffer.toString()
    })

    const dirContents = await fs.readdir(dir)

    expect(dirContents.length).toBe(4)
    expect(fileAContent).toEqual(fileAHeadVersion)
    expect(fileBContent).toEqual(fileBHeadVersion)
    expect(fileCContent).toEqual('new text for file c')
  })

  it('deletes new files staged during the merge, as git does', async () => {
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-abortMerge')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'b',
        abortOnConflict: false,
        author,
      })
    } catch (e) {
      error = e
    }
    expect(error.code).toBe(Errors.MergeConflictError.code)

    // A file staged during the merge, and one left only in the index.
    await fs.write(`${dir}/added`, 'added during the merge')
    await add({ fs, dir, gitdir, filepath: 'added' })
    await fs.write(`${dir}/index-only`, 'only in the index')
    await add({ fs, dir, gitdir, filepath: 'index-only' })
    await fs.rm(`${dir}/index-only`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.exists(`${dir}/added`)).toBe(false)
    expect(await fs.exists(`${dir}/index-only`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a', 'b', 'c'])
    expect(await fs.read(`${dir}/a`, 'utf8')).not.toContain('<<<<<<<')
  })
  it('removes the files the merge added and the folders left empty', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-merge-added'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // An octopus merge of two commits: one adds o.txt, the other two files.
    await fs.write(`${dir}/o.txt`, 'o\n')
    await add({ fs, dir, gitdir, filepath: 'o.txt' })
    const other = await commit({
      fs,
      dir,
      gitdir,
      message: 'other',
      author,
      noUpdateBranch: true,
    })
    await remove({ fs, dir, gitdir, filepath: 'o.txt' })
    await fs.write(`${dir}/new/dir/f.txt`, 'f\n')
    await fs.write(`${dir}/t.txt`, 't\n')
    await add({ fs, dir, gitdir, filepath: ['new', 't.txt'] })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    // The merge left all three staged, as git does, and recorded the merge
    // in progress. The user then changed one and staged a file of their own.
    await add({ fs, dir, gitdir, filepath: 'o.txt' })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n${other}\n`)
    for (const file of [
      'MERGE_MSG',
      'MERGE_MODE',
      'MERGE_LABELS',
      'AUTO_MERGE',
      'MERGE_RR',
    ]) {
      await fs.write(`${gitdirsmfullpath}/${file}`, '\n')
    }
    await fs.write(`${dir}/t.txt`, 'edited\n')
    await fs.write(`${dir}/mine.txt`, 'mine\n')
    await add({ fs, dir, gitdir, filepath: ['t.txt', 'mine.txt'] })

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.exists(`${dir}/new`)).toBe(false)
    expect(await fs.exists(`${dir}/o.txt`)).toBe(false)
    // Staged as they are on disk: deleted, as git does.
    expect(await fs.exists(`${dir}/t.txt`)).toBe(false)
    expect(await fs.exists(`${dir}/mine.txt`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
    // The merge is forgotten, as `git merge --abort` does.
    for (const file of [
      'MERGE_HEAD',
      'MERGE_MSG',
      'MERGE_MODE',
      'MERGE_LABELS',
      'AUTO_MERGE',
      'MERGE_RR',
    ]) {
      expect(await fs.exists(`${gitdirsmfullpath}/${file}`)).toBe(false)
    }
  })
  it('keeps a folder that still holds an untracked file', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-keep-folder'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.write(`${dir}/new/f.txt`, 'f\n')
    await add({ fs, dir, gitdir, filepath: 'new' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.write(`${dir}/new/untracked.txt`, 'u\n')

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.exists(`${dir}/new/f.txt`)).toBe(false)
    expect(await fs.read(`${dir}/new/untracked.txt`, 'utf8')).toBe('u\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('skips what in MERGE_HEAD is not a commit stored locally', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-missing-merge-head'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.write(`${dir}/a.txt`, 'changed\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    // A commit that is not here, and a blob.
    const blob = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('b\n') })
    await fs.write(
      `${gitdirsmfullpath}/MERGE_HEAD`,
      `${'1'.repeat(40)}\n${blob}\n`
    )

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('a\n')
    expect(await fs.exists(`${gitdirsmfullpath}/MERGE_HEAD`)).toBe(false)
  })
  it('does not scan the index for files only in the merged commit', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-theirs-only'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await fs.write(`${dir}/gone/g.txt`, 'g\n')
    await add({ fs, dir, gitdir, filepath: '.' })
    const theirs = await commit({ fs, dir, gitdir, message: 'base', author })
    // Ours deleted gone/g.txt, which the merged commit still has.
    await remove({ fs, dir, gitdir, filepath: 'gone/g.txt' })
    await fs.rm(`${dir}/gone/g.txt`)
    await commit({ fs, dir, gitdir, message: 'ours', author })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    // Removing a path that is not in the index loops over every entry.
    const original = GitIndex.prototype.delete
    let deletes = 0
    GitIndex.prototype.delete = function (...args) {
      deletes++
      return original.apply(this, args)
    }
    try {
      await abortMerge({ fs, dir, gitdir })
    } finally {
      GitIndex.prototype.delete = original
    }

    expect(deletes).toBe(0)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('restores a file replaced with a folder that holds a staged new file, as git does', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-folder-new-file'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: '.' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // x/d/y is the user's own new file, two folders down, staged during the merge.
    await remove({ fs, dir, gitdir, filepath: 'x' })
    await fs.rm(`${dir}/x`)
    await fs.write(`${dir}/x/d/y`, 'mine\n')
    await add({ fs, dir, gitdir, filepath: 'x/d/y' })
    await fs.write(`${dir}/a.txt`, 'changed\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).toBe(null)
    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('x\n')
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('a\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt', 'x'])
  })
  it('refuses to restore a file replaced with a folder that holds an untracked file', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-folder-untracked'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The commit being merged replaces x with x/y, and the merge left that
    // staged; then the user added an untracked file to the folder.
    await remove({ fs, dir, gitdir, filepath: 'x' })
    await fs.rm(`${dir}/x`)
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.write(`${dir}/x/u.txt`, 'u\n')

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('x/u.txt')
    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
    expect(await fs.read(`${dir}/x/u.txt`, 'utf8')).toBe('u\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x/y'])
    // The merge is still in progress.
    expect(await fs.exists(`${gitdirsmfullpath}/MERGE_HEAD`)).toBe(true)
  })
  it('restores a file whose name the merge changed only in case', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-rename'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/Foo.txt`, 'F\n')
    await add({ fs, dir, gitdir, filepath: 'Foo.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The commit being merged renames Foo.txt to foo.txt, and the merge
    // left that staged.
    await remove({ fs, dir, gitdir, filepath: 'Foo.txt' })
    await fs.rm(`${dir}/Foo.txt`)
    await fs.write(`${dir}/foo.txt`, 'F\n')
    await add({ fs, dir, gitdir, filepath: 'foo.txt' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    caseInsensitive(fs)

    await abortMerge({ fs, dir, gitdir })

    const names = await fs._readdir(dir)
    expect(names.filter(name => name !== '.git')).toEqual(['Foo.txt'])
    expect(await fs.read(`${dir}/Foo.txt`, 'utf8')).toBe('F\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['Foo.txt'])
  })
  it('restores a file the merge replaced with a folder', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-file-to-folder'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The commit being merged replaces the file x with x/y, and the merge
    // left that staged.
    await remove({ fs, dir, gitdir, filepath: 'x' })
    await fs.rm(`${dir}/x`)
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('x\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x'])
  })
  it('restores a folder the merge replaced with a file', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-folder-to-file'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The commit being merged replaces x/y with the file x, and the merge
    // left that staged.
    await remove({ fs, dir, gitdir, filepath: 'x/y' })
    await fs.rm(`${dir}/x/y`)
    await fs.rmdir(`${dir}/x`)
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x/y'])
  })
  it('restores a folder replaced with a staged file, as git does', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-folder-to-user-file'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: '.' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The file x is the user's own, staged during the merge.
    await remove({ fs, dir, gitdir, filepath: 'x/y' })
    await fs.rm(`${dir}/x/y`)
    await fs.rmdir(`${dir}/x`)
    await fs.write(`${dir}/x`, 'mine\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await fs.write(`${dir}/a.txt`, 'changed\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).toBe(null)
    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('a\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt', 'x/y'])
  })
  it('restores a file replaced with a folder that also holds empty folders', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-folder-empty-sub'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await remove({ fs, dir, gitdir, filepath: 'x' })
    await fs.rm(`${dir}/x`)
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.mkdir(`${dir}/x/e/f`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('x\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x'])
  })
  it('does not take a submodule for a file replaced with a folder', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-submodule'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    // HEAD has a submodule `sub` (here pointing at a commit stored in this
    // repository), checked out as a folder, and the merge left it conflicted.
    const withSub = await writeTree({
      fs,
      dir,
      gitdir,
      tree: [
        ...(await readTree({ fs, dir, gitdir, oid: base })).tree,
        { mode: '160000', path: 'sub', oid: base, type: 'commit' },
      ],
    })
    await commit({ fs, dir, gitdir, message: 'sub', author, tree: withSub })
    await fs.write(`${dir}/sub/f.txt`, 'f\n')
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        for (const stage of [1, 2, 3]) {
          index.insert({ filepath: 'sub', oid: base, stage })
        }
      }
    )

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/sub/f.txt`, 'utf8')).toBe('f\n')
  })
  it('restores a file replaced with a folder named in another case that holds a staged new file, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-folder-new-file'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/X`, 'X\n')
    await add({ fs, dir, gitdir, filepath: 'X' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The commit being merged replaces X with x/y, the merge left that
    // staged, and the user staged a file of their own in x.
    await remove({ fs, dir, gitdir, filepath: 'X' })
    await fs.rm(`${dir}/X`)
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.write(`${dir}/x/n`, 'mine\n')
    await add({ fs, dir, gitdir, filepath: 'x/n' })
    caseInsensitive(fs)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).toBe(null)
    expect(await fs.read(`${dir}/X`, 'utf8')).toBe('X\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['X'])
  })
  it('restores a file replaced with a folder named in another case that holds an empty folder', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-folder-empty-sub'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/X`, 'X\n')
    await add({ fs, dir, gitdir, filepath: 'X' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await remove({ fs, dir, gitdir, filepath: 'X' })
    await fs.rm(`${dir}/X`)
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.mkdir(`${dir}/x/e`)
    caseInsensitive(fs)

    await abortMerge({ fs, dir, gitdir })

    const names = await fs._readdir(dir)
    expect(names.filter(name => name !== '.git')).toEqual(['X'])
    expect(await fs.read(`${dir}/X`, 'utf8')).toBe('X\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['X'])
  })
  it('restores a file replaced with a folder named in another case that holds a staged new file, in any walk order', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-folder-order'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The commit being merged replaces x with X/y, the merge left that
    // staged, and the user staged a file of their own in X.
    await remove({ fs, dir, gitdir, filepath: 'x' })
    await fs.rm(`${dir}/x`)
    await fs.write(`${dir}/X/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'X/y' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.write(`${dir}/X/n`, 'mine\n')
    await add({ fs, dir, gitdir, filepath: 'X/n' })
    caseInsensitive(fs)
    // X sorts before x, and finding the folder under the name x is slow.
    const lstat = fs._lstat
    fs._lstat = async (filepath, ...args) => {
      if (filepath === `${dir}/x`)
        await new Promise(resolve => setTimeout(resolve, 100))
      return lstat(filepath, ...args)
    }

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).toBe(null)
    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('x\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x'])
  })
  it('restores a folder whose place a conflicted file took', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-folder-conflicted-file'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The merge left a conflicted file x where HEAD has the folder x, and
    // wrote it with conflict markers.
    await remove({ fs, dir, gitdir, filepath: 'x/y' })
    await fs.rm(`${dir}/x/y`)
    await fs.rmdir(`${dir}/x`)
    await fs.write(`${dir}/x`, '<<<<<<< ours\no\n=======\nt\n>>>>>>> theirs\n')
    const ours = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('o\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'x', oid: ours, stage: 2 })
        index.insert({ filepath: 'x', oid: theirs, stage: 3 })
      }
    )

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x/y'])
  })
  it('restores executable files with their mode', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } =
      await makeFixtureAsSubmodule('tmp-abort-exec')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/c.txt`, '1\n2\n3\n')
    await fs.write(`${dir}/run.sh`, 'a\n', { mode: 0o777 })
    await add({ fs, dir, gitdir, filepath: '.' })
    // Staged as executable directly: Windows has no executable bit to add.
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'run.sh',
      oid: await writeBlob({ fs, dir, gitdir, blob: Buffer.from('a\n') }),
      mode: 0o100755,
    })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
    await fs.write(`${dir}/c.txt`, '1\nfeature\n3\n')
    await fs.rm(`${dir}/run.sh`)
    await fs.write(`${dir}/run.sh`, 'b\n', { mode: 0o777 })
    await add({ fs, dir, gitdir, filepath: '.' })
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'run.sh',
      oid: await writeBlob({ fs, dir, gitdir, blob: Buffer.from('b\n') }),
      mode: 0o100755,
    })
    await commit({ fs, dir, gitdir, message: 'feature', author })
    await checkout({ fs, dir, gitdir, ref: 'master' })
    await fs.write(`${dir}/c.txt`, '1\nmaster\n3\n')
    await add({ fs, dir, gitdir, filepath: 'c.txt' })
    await commit({ fs, dir, gitdir, message: 'master', author })
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        theirs: 'feature',
        abortOnConflict: false,
        author,
      })
    } catch (e) {
      error = e
    }
    expect(error.code).toBe(Errors.MergeConflictError.code)
    // git's merge stages the files it changed; this merge leaves them
    // unstaged, where they would count as local edits
    await add({ fs, dir, gitdir, filepath: 'run.sh' })

    await abortMerge({ fs, dir, gitdir })

    // Read before statusMatrix, which refreshes index entries from disk:
    // the index itself must have the mode.
    const mode = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => index.entriesMap.get('run.sh').mode
    )
    expect(mode).toBe(0o100755)
    expect(await fs.read(`${dir}/run.sh`, 'utf8')).toBe('a\n')
    const matrix = await statusMatrix({ fs, dir, gitdir })
    expect(matrix.every(row => row.slice(1).join() === '1,1,1')).toBe(true)
  })
  it('restores the executable bit on disk', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } =
      await makeFixtureAsSubmodule('tmp-abort-exec-bit')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/run.sh`, 'r\n', { mode: 0o777 })
    await fs.write(`${dir}/plain.sh`, 'p\n')
    await add({ fs, dir, gitdir, filepath: '.' })
    // Staged as executable directly: Windows has no executable bit to add.
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'run.sh',
      oid: await writeBlob({ fs, dir, gitdir, blob: Buffer.from('r\n') }),
      mode: 0o100755,
    })
    await commit({ fs, dir, gitdir, message: 'base', author })
    const execMode = (await fs.lstat(`${dir}/run.sh`)).mode
    const plainMode = (await fs.lstat(`${dir}/plain.sh`)).mode
    // Staged executable-bit flips, as a merge leaves them.
    await fs.rm(`${dir}/run.sh`)
    await fs.write(`${dir}/run.sh`, 'r\n')
    await fs.rm(`${dir}/plain.sh`)
    await fs.write(`${dir}/plain.sh`, 'p\n', { mode: 0o777 })
    await add({ fs, dir, gitdir, filepath: ['run.sh', 'plain.sh'] })

    // A merge in progress, as git leaves it.
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    // Only the executable bit: the rest depends on the umask.
    expect((await fs.lstat(`${dir}/run.sh`)).mode & 0o111).toBe(
      execMode & 0o111
    )
    expect((await fs.lstat(`${dir}/plain.sh`)).mode & 0o111).toBe(
      plainMode & 0o111
    )
    const modes = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => ({
        run: index.entriesMap.get('run.sh').mode,
        plain: index.entriesMap.get('plain.sh').mode,
      })
    )
    expect(modes).toEqual({ run: 0o100755, plain: 0o100644 })
  })
  it('records the real stats of a restored file', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } =
      await makeFixtureAsSubmodule('tmp-abort-stats')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.write(`${dir}/a.txt`, 'changed\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })

    // A merge in progress, as git leaves it.
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    const stat = await fs.lstat(`${dir}/a.txt`)
    const entry = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => index.entriesMap.get('a.txt')
    )
    expect(entry.size).toBe(stat.size)
    expect(entry.mtimeSeconds).toBe(Math.floor(stat.mtimeMs / 1000))
    expect(entry.ctimeSeconds).toBe(Math.floor(stat.ctimeMs / 1000))
  })
  it('removes conflicted files that are not in HEAD', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-conflict-new'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // A modify/delete conflict (deleted by ours), as a merge leaves it.
    await fs.write(`${dir}/m.txt`, 'theirs\n')
    const base = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('m\n') })
    // An add/add conflict whose file the user then deleted: it is in neither
    // HEAD nor the working tree.
    const ours = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('ours\n'),
    })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('theirs\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'both.txt', oid: ours, stage: 2 })
        index.insert({ filepath: 'both.txt', oid: theirs, stage: 3 })
        index.insert({ filepath: 'm.txt', oid: base, stage: 1 })
        index.insert({ filepath: 'm.txt', oid: theirs, stage: 3 })
      }
    )

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.exists(`${dir}/m.txt`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('drops a conflicted file not in HEAD whose folder is now a file', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-conflict-below-file'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x/a`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // A modify/delete conflict on x/n (deleted by ours), as a merge leaves
    // it; then the user replaced the folder with a file.
    const base = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('n\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'x/n', oid: base, stage: 1 })
        index.insert({ filepath: 'x/n', oid: theirs, stage: 3 })
      }
    )
    await fs.rm(`${dir}/x/a`)
    await fs.rmdir(`${dir}/x`)
    await fs.write(`${dir}/x`, 'user\n')

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('user\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x/a'])
  })
  it('restores the index entry of a conflicted submodule', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } =
      await makeFixtureAsSubmodule('tmp-abort-gitlink')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    // Commits of the submodule, which are not in this repository.
    const [base, ours, theirs] = ['1', '2', '3'].map(n => n.repeat(40))
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'sub',
      oid: ours,
      mode: 0o160000,
      add: true,
    })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Both sides moved the submodule, as a merge leaves it.
    const stats = {
      ctimeSeconds: 0,
      ctimeNanoseconds: 0,
      mtimeSeconds: 0,
      mtimeNanoseconds: 0,
      dev: 0,
      ino: 0,
      mode: 0o160000,
      uid: 0,
      gid: 0,
      size: 0,
    }
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'sub', oid: base, stage: 1, stats })
        index.insert({ filepath: 'sub', oid: ours, stage: 2, stats })
        index.insert({ filepath: 'sub', oid: theirs, stage: 3, stats })
      }
    )

    await abortMerge({ fs, dir, gitdir })

    const entry = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => index.entriesMap.get('sub')
    )
    expect([entry.oid, entry.mode, entry.flags.stage]).toEqual([
      ours,
      0o160000,
      0,
    ])
    expect((await fs.lstat(`${dir}/sub`)).isDirectory()).toBe(true)
  })
  it('restores a file whose staged replacement is named in another case, as git does', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-case-kept'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/Foo.txt`, 'F\n')
    await add({ fs, dir, gitdir, filepath: 'Foo.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The user's own foo.txt, staged in Foo.txt's place.
    await remove({ fs, dir, gitdir, filepath: 'Foo.txt' })
    await fs.rm(`${dir}/Foo.txt`)
    await fs.write(`${dir}/foo.txt`, 'mine\n')
    await add({ fs, dir, gitdir, filepath: 'foo.txt' })
    caseInsensitive(fs)

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).toBe(null)
    expect(await fs.read(`${dir}/Foo.txt`, 'utf8')).toBe('F\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['Foo.txt'])
  })
  it('restores the index entry of a submodule the merge moved', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-gitlink-staged'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    // Commits of the submodule, which are not in this repository.
    const [ours, theirs] = ['1', '2'].map(n => n.repeat(40))
    const stage = oid =>
      updateIndex({
        fs,
        dir,
        gitdir,
        filepath: 'sub',
        oid,
        mode: 0o160000,
        add: true,
      })
    await stage(ours)
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The merge staged the submodule's new commit; its folder is on disk.
    await stage(theirs)
    await fs.mkdir(`${dir}/sub`)
    await fs.write(`${dir}/sub/s`, 'submodule file\n')

    // A merge in progress, as git leaves it.
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    const entry = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => index.entriesMap.get('sub')
    )
    expect([entry.oid, entry.mode]).toEqual([ours, 0o160000])
    expect(await fs.read(`${dir}/sub/s`, 'utf8')).toBe('submodule file\n')
  })
  it('refuses to drop a conflicted file whose place a folder with an untracked file took, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-conflict-now-folder'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // An add/add conflict on x; then the user put a folder there.
    const ours = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('o\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'x', oid: ours, stage: 2 })
        index.insert({ filepath: 'x', oid: theirs, stage: 3 })
      }
    )
    await fs.write(`${dir}/x/u`, 'untracked\n')

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('x/u')
    expect(await fs.read(`${dir}/x/u`, 'utf8')).toBe('untracked\n')
  })
  it('restores a folder whose place a conflicted file took, gone from disk', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-folder-file-gone'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The merge put a conflicted file x in the folder's place; then that
    // file was deleted (by the user, or by an abort that stopped early).
    const ours = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('o\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await remove({ fs, dir, gitdir, filepath: 'x/y' })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'x', oid: ours, stage: 2 })
        index.insert({ filepath: 'x', oid: theirs, stage: 3 })
      }
    )
    await fs.rm(`${dir}/x/y`)
    await fs.rmdir(`${dir}/x`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x/y'])
  })
  it('deletes the file at a conflicted path also when named in another case, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-untracked'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // A modify/delete conflict on N.txt (deleted by ours), whose file is
    // gone; the user's own n.txt is there.
    const base = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('n\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'N.txt', oid: base, stage: 1 })
        index.insert({ filepath: 'N.txt', oid: theirs, stage: 3 })
      }
    )
    await fs.write(`${dir}/n.txt`, 'mine\n')
    caseInsensitive(fs)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.exists(`${dir}/n.txt`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('restores a file and deletes a new staged file named in another case, where names differ', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-kept-distinct'
    )
    await init({ fs, dir, gitdir })
    // Only on a file system where Foo.txt and foo.txt are two files.
    await fs.write(`${dir}/Foo.txt`, 'F\n')
    if (await fs.exists(`${dir}/foo.txt`)) return
    await add({ fs, dir, gitdir, filepath: 'Foo.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await remove({ fs, dir, gitdir, filepath: 'Foo.txt' })
    await fs.rm(`${dir}/Foo.txt`)
    await fs.write(`${dir}/foo.txt`, 'mine\n')
    await add({ fs, dir, gitdir, filepath: 'foo.txt' })

    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/Foo.txt`, 'utf8')).toBe('F\n')
    // A new staged file is deleted, as git does.
    expect(await fs.exists(`${dir}/foo.txt`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['Foo.txt'])
  })
  it('restores a file replaced with a folder whose added files are gone', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-replaced-files-gone'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The merge staged x/d/y in the file's place; then y was deleted,
    // leaving the empty folder x/d.
    await remove({ fs, dir, gitdir, filepath: 'x' })
    await fs.rm(`${dir}/x`)
    await fs.write(`${dir}/x/d/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/d/y' })
    await fs.rm(`${dir}/x/d/y`)

    // A merge in progress, as git leaves it.
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('x\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x'])
  })
  it('restores a conflicted file over an untracked file named in another case, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-untracked-restore'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/Foo.txt`, 'F\n')
    await add({ fs, dir, gitdir, filepath: 'Foo.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Foo.txt conflicted; then the user replaced it with an untracked
    // foo.txt.
    const ours = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('o\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'Foo.txt', oid: ours, stage: 2 })
        index.insert({ filepath: 'Foo.txt', oid: theirs, stage: 3 })
      }
    )
    await fs.rm(`${dir}/Foo.txt`)
    await fs.write(`${dir}/foo.txt`, 'mine\n')
    caseInsensitive(fs)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).toBe(null)
    expect(await fs.read(`${dir}/Foo.txt`, 'utf8')).toBe('F\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['Foo.txt'])
  })
  it('accepts an annotated tag as the commit to reset to', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-annotated-tag'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await annotatedTag({
      fs,
      dir,
      gitdir,
      ref: 'v1',
      message: 'v1',
      tagger: author,
    })
    await fs.write(`${dir}/a.txt`, 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)

    await abortMerge({ fs, dir, gitdir, commit: 'v1' })

    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('a\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('refuses to restore a file replaced with a folder that holds conflicted files, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-replaced-conflict-dir'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The merge put a folder in x's place: x/y and x/d conflicted, and
    // x/d is now an empty folder on disk.
    await remove({ fs, dir, gitdir, filepath: 'x' })
    await fs.rm(`${dir}/x`)
    const ours = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('o\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        for (const filepath of ['x/d', 'x/y']) {
          index.insert({ filepath, oid: ours, stage: 2 })
          index.insert({ filepath, oid: theirs, stage: 3 })
        }
      }
    )
    await fs.write(`${dir}/x/y`, 'y\n')
    await fs.mkdir(`${dir}/x/d`)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('x/y')
    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
  })

  it('compares a staged file by content, not by its stats', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-stats-only'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // A change staged during the merge, whose file was then only touched:
    // its cached stats no longer match, its content still does.
    await fs.write(`${dir}/a.txt`, 'staged\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        const { oid } = index.entriesMap.get('a.txt')
        const stats = {
          ctimeSeconds: 0,
          ctimeNanoseconds: 0,
          mtimeSeconds: 0,
          mtimeNanoseconds: 0,
          dev: 0,
          ino: 0,
          mode: 0o100644,
          uid: 0,
          gid: 0,
          size: 0,
        }
        index.insert({ filepath: 'a.txt', oid, stage: 0, stats })
      }
    )

    // A merge in progress, as git leaves it.
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('a\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('does not write the index when it refuses', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-refuse-no-refresh'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/Foo.txt`, 'F\n')
    await fs.write(`${dir}/b.txt`, 'b\n')
    await add({ fs, dir, gitdir, filepath: '.' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The user's own foo.txt, staged in Foo.txt's place and then edited,
    // and b.txt's cached stats out of date.
    await remove({ fs, dir, gitdir, filepath: 'Foo.txt' })
    await fs.rm(`${dir}/Foo.txt`)
    await fs.write(`${dir}/foo.txt`, 'mine\n')
    await add({ fs, dir, gitdir, filepath: 'foo.txt' })
    await fs.write(`${dir}/foo.txt`, 'edited\n')
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        const { oid } = index.entriesMap.get('b.txt')
        const stats = {
          ctimeSeconds: 0,
          ctimeNanoseconds: 0,
          mtimeSeconds: 0,
          mtimeNanoseconds: 0,
          dev: 0,
          ino: 0,
          mode: 0o100644,
          uid: 0,
          gid: 0,
          size: 0,
        }
        index.insert({ filepath: 'b.txt', oid, stage: 0, stats })
      }
    )
    const before = await fs.read(`${gitdirsmfullpath}/index`)
    caseInsensitive(fs)

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect((await fs.read(`${gitdirsmfullpath}/index`)).equals(before)).toBe(
      true
    )
  })
  it('restores a file and a submodule whose names differ only in case as git does: the submodule folder is made last', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-case-file-submodule'
    )
    await init({ fs, dir, gitdir })
    // A commit made on a case-sensitive file system, with a file Sub and
    // a submodule sub; neither is in the index or on disk.
    const blob = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('s\n') })
    const tree = await writeTree({
      fs,
      dir,
      gitdir,
      tree: [
        { mode: '100644', path: 'Sub', oid: blob, type: 'blob' },
        { mode: '160000', path: 'sub', oid: '1'.repeat(40), type: 'commit' },
      ],
    })
    await commit({ fs, dir, gitdir, message: 'base', author, tree })
    caseInsensitive(fs)

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).toBe(null)
    expect((await fs.lstat(`${dir}/sub`)).isDirectory()).toBe(true)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['Sub', 'sub'])
  })
  it('refuses to replace a staged file with the submodule of HEAD when the file is now a folder', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-gitlink-staged-file-dir'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'sub',
      oid: '1'.repeat(40),
      mode: 0o160000,
      add: true,
    })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // A file staged in the submodule's place, then replaced on disk with a
    // folder.
    await remove({ fs, dir, gitdir, filepath: 'sub' })
    await fs.write(`${dir}/sub`, 'file\n')
    await add({ fs, dir, gitdir, filepath: 'sub' })
    await fs.rm(`${dir}/sub`)
    await fs.mkdir(`${dir}/sub`)

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('sub')
    const mode = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => index.entriesMap.get('sub').mode
    )
    expect(mode).toBe(0o100644)
  })
  it('keeps a file of the user in the place of a conflicted submodule', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-gitlink-conflict-user-file'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // An add/add conflict of submodules at sub; then the user put a file
    // there.
    const stats = {
      ctimeSeconds: 0,
      ctimeNanoseconds: 0,
      mtimeSeconds: 0,
      mtimeNanoseconds: 0,
      dev: 0,
      ino: 0,
      mode: 0o160000,
      uid: 0,
      gid: 0,
      size: 0,
    }
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'sub', oid: '2'.repeat(40), stage: 2, stats })
        index.insert({ filepath: 'sub', oid: '3'.repeat(40), stage: 3, stats })
      }
    )
    await fs.write(`${dir}/sub`, 'mine\n')

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/sub`, 'utf8')).toBe('mine\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('drops a submodule entry the merge put in the place of a folder', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-gitlink-over-folder'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The merge staged a submodule at x; its folder is empty.
    await remove({ fs, dir, gitdir, filepath: 'x/y' })
    await fs.rm(`${dir}/x/y`)
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'x',
      oid: '1'.repeat(40),
      mode: 0o160000,
      add: true,
    })

    // A merge in progress, as git leaves it.
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x/y'])
  })
  it('refuses to restore files into a checked out submodule the merge put in the place of a folder', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-gitlink-over-folder-active'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The merge staged a submodule at x, and it is checked out there.
    await remove({ fs, dir, gitdir, filepath: 'x/y' })
    await fs.rm(`${dir}/x/y`)
    await fs.write(`${dir}/x/.git`, 'gitdir: ../.git/modules/x\n')
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'x',
      oid: '1'.repeat(40),
      mode: 0o160000,
      add: true,
    })

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('x/y')
    expect(await fs.exists(`${dir}/x/y`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['x'])
  })
  it('refuses to drop a staged file below a file of the user, as git does', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-user-file-over-new-folder'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // x/y staged, then the user replaced the folder x with a file.
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    await fs.rm(`${dir}/x/y`)
    await fs.rmdir(`${dir}/x`)
    await fs.write(`${dir}/x`, 'mine\n')

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('x/y')
    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('mine\n')
  })
  it('deletes the file at a conflicted path not in HEAD, also when a side is a submodule, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-base-file-gitlink-conflict'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // A conflict at sub: a file in the merge base, deleted by ours and
    // replaced with a submodule by theirs; then the user put a file there.
    const blob = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('b\n') })
    const stats = {
      ctimeSeconds: 0,
      ctimeNanoseconds: 0,
      mtimeSeconds: 0,
      mtimeNanoseconds: 0,
      dev: 0,
      ino: 0,
      mode: 0o160000,
      uid: 0,
      gid: 0,
      size: 0,
    }
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'sub', oid: blob, stage: 1 })
        index.insert({ filepath: 'sub', oid: '3'.repeat(40), stage: 3, stats })
      }
    )
    await fs.write(`${dir}/sub`, 'mine\n')

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.exists(`${dir}/sub`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('refuses to restore files into a checked out submodule named in another case', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-gitlink-over-folder-case'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/X/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'X/y' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The merge staged a submodule at x, and it is checked out there.
    await remove({ fs, dir, gitdir, filepath: 'X/y' })
    await fs.rm(`${dir}/X/y`)
    await fs.rmdir(`${dir}/X`)
    await fs.write(`${dir}/x/.git`, 'gitdir: ../.git/modules/x\n')
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'x',
      oid: '1'.repeat(40),
      mode: 0o160000,
      add: true,
    })
    caseInsensitive(fs)

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('X/y')
    expect(await fs.readdir(`${dir}/x`)).toEqual(['.git'])
  })
  it('refuses to delete files inside a checked out submodule whose place the merge gave to a folder', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-folder-over-active-gitlink'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'sub',
      oid: '1'.repeat(40),
      mode: 0o160000,
      add: true,
    })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // The submodule is checked out at sub; the merge put a folder there
    // and left sub/f conflicted, the same path as a file of the submodule.
    await fs.write(`${dir}/sub/.git`, 'gitdir: ../.git/modules/sub\n')
    await fs.write(`${dir}/sub/f`, 'submodule\n')
    const ours = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('o\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.delete({ filepath: 'sub' })
        index.insert({ filepath: 'sub/f', oid: ours, stage: 2 })
        index.insert({ filepath: 'sub/f', oid: theirs, stage: 3 })
      }
    )

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('sub/f')
    expect(await fs.read(`${dir}/sub/f`, 'utf8')).toBe('submodule\n')
  })
  it('refuses to delete files inside a checked out submodule named in another case than in HEAD', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-active-gitlink-case'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'Sub',
      oid: '1'.repeat(40),
      mode: 0o160000,
      add: true,
    })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // HEAD's submodule Sub is checked out at sub; the merge put a folder
    // there and left sub/f conflicted, a file of the submodule.
    await fs.write(`${dir}/sub/.git`, 'gitdir: ../.git/modules/Sub\n')
    await fs.write(`${dir}/sub/f`, 'submodule\n')
    const ours = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('o\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.delete({ filepath: 'Sub' })
        index.insert({ filepath: 'sub/f', oid: ours, stage: 2 })
        index.insert({ filepath: 'sub/f', oid: theirs, stage: 3 })
      }
    )
    caseInsensitive(fs)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('sub/f')
    expect(await fs.read(`${dir}/sub/f`, 'utf8')).toBe('submodule\n')
  })
  it('restores a submodule whose place the merge gave to a conflicted file', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-file-over-gitlink'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    const ours = '1'.repeat(40)
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'sub',
      oid: ours,
      mode: 0o160000,
      add: true,
    })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs replaced the submodule with a file; the merge left the
    // conflict and wrote their file.
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    const stats = {
      ctimeSeconds: 0,
      ctimeNanoseconds: 0,
      mtimeSeconds: 0,
      mtimeNanoseconds: 0,
      dev: 0,
      ino: 0,
      mode: 0o160000,
      uid: 0,
      gid: 0,
      size: 0,
    }
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.delete({ filepath: 'sub' })
        index.insert({ filepath: 'sub', oid: ours, stage: 2, stats })
        index.insert({ filepath: 'sub', oid: theirs, stage: 3 })
      }
    )
    await fs.write(`${dir}/sub`, 't\n')

    await abortMerge({ fs, dir, gitdir })

    expect((await fs.lstat(`${dir}/sub`)).isDirectory()).toBe(true)
    const entry = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => index.entriesMap.get('sub')
    )
    expect([entry.oid, entry.mode, entry.flags.stage]).toEqual([
      ours,
      0o160000,
      0,
    ])
  })
  it('restores a file and a submodule whose names differ only in case on a case-sensitive file system', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-file-submodule-sensitive'
    )
    await init({ fs, dir, gitdir })
    // Only meaningful where names that differ in case are distinct.
    if (await fs.exists(dir.toUpperCase())) return
    const blob = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('s\n') })
    const tree = await writeTree({
      fs,
      dir,
      gitdir,
      tree: [
        { mode: '100644', path: 'Sub', oid: blob, type: 'blob' },
        { mode: '160000', path: 'sub', oid: '1'.repeat(40), type: 'commit' },
      ],
    })
    await commit({ fs, dir, gitdir, message: 'base', author, tree })

    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/Sub`, 'utf8')).toBe('s\n')
    expect((await fs.lstat(`${dir}/sub`)).isDirectory()).toBe(true)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['Sub', 'sub'])
  })
  it('restores a submodule whose place the merge gave to a file now gone from disk', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-file-over-gitlink-gone'
    )
    await init({ fs, dir, gitdir })
    const a = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('a\n') })
    const ours = '1'.repeat(40)
    const base = await commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          { mode: '100644', path: 'a.txt', oid: a, type: 'blob' },
          { mode: '160000', path: 'sub', oid: ours, type: 'commit' },
        ],
      }),
    })
    // Theirs replaced the submodule with a file; the merge staged it, and
    // the user deleted it.
    const file = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('t\n') })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      parent: [base],
      noUpdateBranch: true,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          { mode: '100644', path: 'a.txt', oid: a, type: 'blob' },
          { mode: '100644', path: 'sub', oid: file, type: 'blob' },
        ],
      }),
    })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'sub',
      oid: file,
      add: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect((await fs.lstat(`${dir}/sub`)).isDirectory()).toBe(true)
    const entry = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => index.entriesMap.get('sub')
    )
    expect([entry.oid, entry.mode, entry.flags.stage]).toEqual([
      ours,
      0o160000,
      0,
    ])
  })
  it('restores a file the merge changed that is now gone from disk', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-merged-file-gone'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/t.txt`, 't\n')
    await add({ fs, dir, gitdir, filepath: 't.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs changed t.txt; the merge staged it, and the user deleted it.
    await fs.write(`${dir}/t.txt`, 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 't.txt' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.rm(`${dir}/t.txt`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/t.txt`, 'utf8')).toBe('t\n')
    const matrix = await statusMatrix({ fs, dir, gitdir })
    expect(matrix).toEqual([['t.txt', 1, 1, 1]])
  })
  it('refuses to restore a file named in another case than a file with unstaged changes', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-case-unstaged'
    )
    await init({ fs, dir, gitdir })
    // A commit made on a case-sensitive file system, with Foo and foo; only
    // foo is in the index, and it has changes that are not staged.
    const upper = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('U\n') })
    const lower = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('l\n') })
    const tree = await writeTree({
      fs,
      dir,
      gitdir,
      tree: [
        { mode: '100644', path: 'Foo', oid: upper, type: 'blob' },
        { mode: '100644', path: 'foo', oid: lower, type: 'blob' },
      ],
    })
    await commit({ fs, dir, gitdir, message: 'base', author, tree })
    await fs.write(`${dir}/foo`, 'l\n')
    await add({ fs, dir, gitdir, filepath: 'foo' })
    await fs.write(`${dir}/foo`, 'edited\n')
    caseInsensitive(fs)

    let error = null
    try {
      // A merge in progress, as git leaves it.
      await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('Foo')
    expect(await fs.read(`${dir}/foo`, 'utf8')).toBe('edited\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['foo'])
  })
  it('restores files when the folders above an empty working tree cannot be listed', async () => {
    const { fs, gitdir, dir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-abort-case-probe-denied'
    )
    await init({ fs, dir, gitdir })
    const blob = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('a\n') })
    const tree = await writeTree({
      fs,
      dir,
      gitdir,
      tree: [{ mode: '100644', path: 'a.txt', oid: blob, type: 'blob' }],
    })
    await commit({ fs, dir, gitdir, message: 'base', author, tree })
    denyListingAbove(fs, dir)

    // A merge in progress, as git leaves it.
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('a\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('refuses to restore a file of the merge gone from disk where a file is under another case of its name', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-gone-case-alias'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/d/Foo.txt`, 'head\n')
    await add({ fs, dir, gitdir, filepath: 'd/Foo.txt' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs changed d/Foo.txt and the merge staged it; the user deleted it
    // and wrote d/foo.txt, untracked.
    await fs.write(`${dir}/d/Foo.txt`, 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 'd/Foo.txt' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      parent: [base],
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.rm(`${dir}/d/Foo.txt`)
    await fs.write(`${dir}/d/foo.txt`, 'mine\n')
    // The folder d folds case, but the top of the working tree tells D
    // from d.
    caseInsensitive(fs)
    const lstat = fs._lstat
    fs._lstat = async (filepath, ...args) => {
      if (filepath === `${dir}/D`) {
        throw Object.assign(new Error(`ENOENT: ${filepath}`), {
          code: 'ENOENT',
        })
      }
      return lstat(filepath, ...args)
    }

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('d/Foo.txt')
    expect(await fs.read(`${dir}/d/foo.txt`, 'utf8')).toBe('mine\n')
  })
  it('refuses to restore files into a checked out submodule that is a side of a conflict', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-conflict-gitlink-side'
    )
    await init({ fs, dir, gitdir })
    const y = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('y\n') })
    const x = await writeTree({
      fs,
      dir,
      gitdir,
      tree: [{ mode: '100644', path: 'y', oid: y, type: 'blob' }],
    })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [{ mode: '040000', path: 'x', oid: x, type: 'tree' }],
      }),
    })
    // A conflict at x whose base is a file and whose side is a submodule,
    // checked out at x.
    const file = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('f\n') })
    const stats = {
      ctimeSeconds: 0,
      ctimeNanoseconds: 0,
      mtimeSeconds: 0,
      mtimeNanoseconds: 0,
      dev: 0,
      ino: 0,
      mode: 0o160000,
      uid: 0,
      gid: 0,
      size: 0,
    }
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'x', oid: file, stage: 1 })
        index.insert({ filepath: 'x', oid: '1'.repeat(40), stage: 3, stats })
      }
    )
    await fs.write(`${dir}/x/.git`, 'gitdir: ../.git/modules/x\n')

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x', reason: 'nested' })
    expect(await fs.exists(`${dir}/x/y`)).toBe(false)
  })
  it('refuses to reset a staged file whose disk copy, found under another case, differs, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-gone-case-alias-deleted'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/Foo`, 'head\n')
    await add({ fs, dir, gitdir, filepath: 'Foo' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs changed Foo and added foo; the merge staged both, and on a
    // case-insensitive file system only foo is on disk.
    const theirsFoo = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('theirs\n'),
    })
    const foo = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('new\n') })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      parent: [base],
      noUpdateBranch: true,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          { mode: '100644', path: 'Foo', oid: theirsFoo, type: 'blob' },
          { mode: '100644', path: 'foo', oid: foo, type: 'blob' },
        ],
      }),
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.rm(`${dir}/Foo`)
    await fs.write(`${dir}/foo`, 'new\n')
    await updateIndex({ fs, dir, gitdir, filepath: 'Foo', oid: theirsFoo })
    await updateIndex({ fs, dir, gitdir, filepath: 'foo', oid: foo, add: true })
    caseInsensitive(fs)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('Foo')
    expect(await fs.read(`${dir}/foo`, 'utf8')).toBe('new\n')
  })
  it('resets to a given commit when HEAD cannot be read', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-head-unreadable'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.write(`${dir}/c.txt`, 'c\n')
    await add({ fs, dir, gitdir, filepath: 'c.txt' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      parent: [base],
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.write(`${dir}/a.txt`, 'staged\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    // HEAD is there but can't be read.
    const readFile = fs._readFile
    fs._readFile = async (filepath, ...args) => {
      if (/[\\/]HEAD$/.test(filepath)) {
        throw Object.assign(new Error(`EACCES: ${filepath}`), {
          code: 'EACCES',
        })
      }
      return readFile(filepath, ...args)
    }

    await abortMerge({ fs, dir, gitdir, commit: base })

    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('a\n')
    expect(await fs.exists(`${dir}/c.txt`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
  it('refuses to delete files inside a submodule checked out from HEAD when resetting to an older commit', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-older-commit-submodule'
    )
    await init({ fs, dir, gitdir })
    const a = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('a\n') })
    const older = await commit({
      fs,
      dir,
      gitdir,
      message: 'older',
      author,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [{ mode: '100644', path: 'a.txt', oid: a, type: 'blob' }],
      }),
    })
    // HEAD adds the submodule sub, checked out.
    await commit({
      fs,
      dir,
      gitdir,
      message: 'sub',
      author,
      parent: [older],
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          { mode: '100644', path: 'a.txt', oid: a, type: 'blob' },
          { mode: '160000', path: 'sub', oid: '1'.repeat(40), type: 'commit' },
        ],
      }),
    })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await fs.write(`${dir}/sub/.git`, 'gitdir: ../.git/modules/sub\n')
    await fs.write(`${dir}/sub/f`, 'submodule\n')
    // A conflict at sub/f in the index of the superproject.
    const ours = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('o\n') })
    const theirs = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('t\n'),
    })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.insert({ filepath: 'sub/f', oid: ours, stage: 2 })
        index.insert({ filepath: 'sub/f', oid: theirs, stage: 3 })
      }
    )

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir, commit: older })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('sub/f')
    expect(await fs.read(`${dir}/sub/f`, 'utf8')).toBe('submodule\n')
  })
  it('refuses to restore a file of the merge gone from disk when the file deleted in its place is in another folder', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-gone-alias-other-folder'
    )
    await init({ fs, dir, gitdir })
    // Only meaningful where the top of the working tree can hold A and a.
    if (await fs.exists(dir.toUpperCase())) return
    await fs.write(`${dir}/A/Foo`, 'head\n')
    await add({ fs, dir, gitdir, filepath: 'A/Foo' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs changed A/Foo and added a/foo; the merge staged both. On disk:
    // a/foo, and the user's A/foo in place of A/Foo.
    await fs.write(`${dir}/A/Foo`, 'theirs\n')
    await fs.write(`${dir}/a/foo`, 'new\n')
    await add({ fs, dir, gitdir, filepath: ['A/Foo', 'a/foo'] })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      parent: [base],
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.rm(`${dir}/A/Foo`)
    await fs.write(`${dir}/A/foo`, 'mine\n')
    // Names in A differ only in case are one; A and a are not.
    caseInsensitive(fs)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('A/Foo')
    expect(await fs.read(`${dir}/A/foo`, 'utf8')).toBe('mine\n')
  })

  it('keeps an untracked copy of a deleted file in a folder HEAD turns back into a file, with no inode', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-fsa-copy-in-folder'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/x`, 'x\n')
    await add({ fs, dir, gitdir, filepath: 'x' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs replaced x with x/y; the merge staged that.
    await remove({ fs, dir, gitdir, filepath: 'x' })
    await fs.rm(`${dir}/x`)
    await fs.write(`${dir}/x/y`, 'y\n')
    await add({ fs, dir, gitdir, filepath: 'x/y' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    // The user's copy of x/y: with no inode, it has the same stats.
    await fs.write(`${dir}/x/y copy`, 'y\n')
    statsLikeFileSystemAccess(fs)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    // git: "Updating 'x' would lose untracked files in it"
    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/y copy', reason: 'untracked' })
    expect(error.message).toContain("untracked file 'x/y copy'")
    expect(await fs.read(`${dir}/x/y copy`, 'utf8')).toBe('y\n')
  })

  it('keeps an untracked file where HEAD has a folder, with no inode', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-fsa-copy-as-lead'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/d/f`, 'f\n')
    await add({ fs, dir, gitdir, filepath: 'd/f' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs deleted d/f and added e; the merge staged that.
    await remove({ fs, dir, gitdir, filepath: 'd/f' })
    await fs.rm(`${dir}/d/f`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/e`, 'e\n')
    await add({ fs, dir, gitdir, filepath: 'e' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    // The user's file d, a copy of e.
    await fs.write(`${dir}/d`, 'e\n')
    statsLikeFileSystemAccess(fs)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    // git: "Untracked working tree file 'd' would be overwritten"
    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'd', reason: 'untracked' })
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('e\n')
  })

  it('keeps an untracked file named in another case than a file of HEAD, with no inode', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-fsa-copy-other-case'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/Gone.txt`, 'g\n')
    await add({ fs, dir, gitdir, filepath: 'Gone.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs deleted Gone.txt and added e.txt; the merge staged that.
    await remove({ fs, dir, gitdir, filepath: 'Gone.txt' })
    await fs.rm(`${dir}/Gone.txt`)
    await fs.write(`${dir}/e.txt`, 'e\n')
    await add({ fs, dir, gitdir, filepath: 'e.txt' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    // The user's gone.txt, a copy of e.txt.
    await fs.write(`${dir}/gone.txt`, 'e\n')
    caseInsensitive(fs)
    statsLikeFileSystemAccess(fs)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    // git: "Untracked working tree file 'Gone.txt' would be overwritten"
    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'Gone.txt', reason: 'untracked' })
    expect(await fs._readdir(dir)).toContain('gone.txt')
    expect(await fs.read(`${dir}/gone.txt`, 'utf8')).toBe('e\n')
  })

  it('resets the staged changes to files of HEAD, and keeps new files, with no MERGE_HEAD and no conflict', async () => {
    // isomorphic-git's merge writes no MERGE_HEAD: this may be one whose
    // conflicts are all resolved, or no merge at all.
    const { fs, gitdir, dir } =
      await makeFixtureAsSubmodule('tmp-abort-no-merge')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.write(`${dir}/mine.txt`, 'mine\n')
    await fs.write(`${dir}/a.txt`, 'staged\n')
    await add({ fs, dir, gitdir, filepath: ['mine.txt', 'a.txt'] })

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/mine.txt`, 'utf8')).toBe('mine\n')
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('a\n')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt', 'mine.txt'])
  })

  it('refuses during a cherry-pick that stopped on a conflict, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-cherry-pick'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/c.txt`, 'base\n')
    await add({ fs, dir, gitdir, filepath: 'c.txt' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        index.delete({ filepath: 'c.txt' })
        index.insert({ filepath: 'c.txt', oid: base, stage: 1 })
        index.insert({ filepath: 'c.txt', oid: base, stage: 2 })
      }
    )
    await fs.write(`${gitdirsmfullpath}/CHERRY_PICK_HEAD`, `${base}\n`)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.NotFoundError.code)
    expect(await fs.exists(`${gitdirsmfullpath}/CHERRY_PICK_HEAD`)).toBe(true)
  })

  it('takes a file whose stats match its index entry as unchanged, as status does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-stats-match'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/t.txt`, 'a\nb\n')
    await add({ fs, dir, gitdir, filepath: 't.txt' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs changed t.txt; the merge staged it. Like git with
    // `* text eol=crlf` (or a smudge filter), it wrote other bytes than the
    // blob, and recorded the stats of that file in the index.
    await fs.write(`${dir}/t.txt`, 'a\nB\n')
    await add({ fs, dir, gitdir, filepath: 't.txt' })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    await fs.write(`${dir}/t.txt`, 'a\r\nB\r\n')
    const stats = await fs.lstat(`${dir}/t.txt`)
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => {
        const { oid } = index.entriesMap.get('t.txt')
        index.insert({ filepath: 't.txt', oid, stage: 0, stats })
      }
    )

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.read(`${dir}/t.txt`, 'utf8')).toBe('a\nb\n')
  })

  it('restores a file of a folder the merge renamed only in part, in case only', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-case-dir-part'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/Dir/a.txt`, 'a\n')
    await fs.write(`${dir}/Dir/b.txt`, 'b\n')
    await add({ fs, dir, gitdir, filepath: 'Dir' })
    await commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs moved Dir/a.txt to dir/a.txt and kept Dir/b.txt; the merge
    // staged that. A case-insensitive disk keeps the folder Dir.
    const oid = await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async index => index.entriesMap.get('Dir/a.txt').oid
    )
    await remove({ fs, dir, gitdir, filepath: 'Dir/a.txt' })
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'dir/a.txt',
      oid,
      add: true,
    })
    const theirs = await commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${theirs}\n`)
    caseInsensitive(fs)

    await abortMerge({ fs, dir, gitdir })

    expect(await listFiles({ fs, dir, gitdir })).toEqual([
      'Dir/a.txt',
      'Dir/b.txt',
    ])
    expect(await fs._readdir(`${dir}/Dir`)).toEqual(['a.txt', 'b.txt'])
    expect(await fs.read(`${dir}/Dir/a.txt`, 'utf8')).toBe('a\n')
  })

  it('refuses a merge started with --autostash before changing anything', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-autostash'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.write(`${dir}/a.txt`, 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${base}\n`)
    // git stashed the user's changes there before the merge.
    await fs.write(`${gitdirsmfullpath}/MERGE_AUTOSTASH`, `${base}\n`)

    let error = null
    try {
      await abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error.code).toBe(Errors.IndexResetError.code)
    expect(error.data.reason).toBe('autostash')
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('theirs\n')
    expect(await fs.exists(`${gitdirsmfullpath}/MERGE_HEAD`)).toBe(true)
    expect(await fs.exists(`${gitdirsmfullpath}/MERGE_AUTOSTASH`)).toBe(true)
  })

  it('removes the folders of a staged new file that is already gone, as git does', async () => {
    const { fs, gitdir, gitdirsmfullpath, dir } = await makeFixtureAsSubmodule(
      'tmp-abort-gone-new-file-dirs'
    )
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.write(`${gitdirsmfullpath}/MERGE_HEAD`, `${base}\n`)
    // Staged during the merge, then deleted; its folders stay.
    await fs.write(`${dir}/n/m/new.txt`, 'n\n')
    await add({ fs, dir, gitdir, filepath: 'n/m/new.txt' })
    await fs.rm(`${dir}/n/m/new.txt`)

    await abortMerge({ fs, dir, gitdir })

    expect(await fs.exists(`${dir}/n`)).toBe(false)
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
  })
})
