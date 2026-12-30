/* eslint-env node, browser, jasmine */

import diff3Merge from 'diff3'
import {
  Errors,
  merge,
  add,
  branch,
  checkout,
  init,
  resolveRef,
  log,
  statusMatrix,
  commit as gitCommit,
  annotatedTag,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

describe('merge', () => {
  it('prevent merge if index has unmerged paths', async () => {
    // Setup
    const { gitdir, dir, fs } = await makeFixtureAsSubmodule(
      'test-GitIndex-unmerged'
    )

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
    expect(error.code).toBe(Errors.UnmergedPathsError.code)
  })
  it('merge master into master', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    const desiredOid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    const m = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'master',
      fastForwardOnly: true,
    })
    expect(m.oid).toEqual(desiredOid)
    expect(m.alreadyMerged).toBeTruthy()
    expect(m.fastForward).toBeFalsy()
    const oid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    expect(oid).toEqual(desiredOid)
  })

  it('merge medium into master', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    const desiredOid = await resolveRef({
      fs,
      gitdir,
      ref: 'medium',
    })
    const m = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'medium',
      fastForwardOnly: true,
    })
    expect(m.oid).toEqual(desiredOid)
    expect(m.alreadyMerged).toBeTruthy()
    expect(m.fastForward).toBeFalsy()
    const oid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    expect(oid).toEqual(desiredOid)
  })

  it('merge oldest into master', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    const desiredOid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    const m = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'oldest',
      fastForwardOnly: true,
    })
    expect(m.oid).toEqual(desiredOid)
    expect(m.alreadyMerged).toBeTruthy()
    expect(m.fastForward).toBeFalsy()
    const oid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    expect(oid).toEqual(desiredOid)
  })

  it('merge newest into master', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    const desiredOid = await resolveRef({
      fs,
      gitdir,
      ref: 'newest',
    })
    const m = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'newest',
      fastForwardOnly: true,
    })
    expect(m.oid).toEqual(desiredOid)
    expect(m.alreadyMerged).toBeFalsy()
    expect(m.fastForward).toBeTruthy()
    const oid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    expect(oid).toEqual(desiredOid)
  })

  it('merge annotated tag of newest into master', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    await annotatedTag({
      fs,
      gitdir,
      ref: 'newest-tag',
      object: 'newest',
      message: 'annotated tag',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    // Test
    const desiredOid = await resolveRef({
      fs,
      gitdir,
      ref: 'newest',
    })
    const m = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'newest-tag',
      fastForwardOnly: true,
    })
    expect(m.oid).toEqual(desiredOid)
    expect(m.fastForward).toBeTruthy()
    const oid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    expect(oid).toEqual(desiredOid)
  })

  it('merge annotated tag oid of newest into master', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    await annotatedTag({
      fs,
      gitdir,
      ref: 'newest-tag',
      object: 'newest',
      message: 'annotated tag',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const tagOid = await resolveRef({ fs, gitdir, ref: 'newest-tag' })
    // Test
    const desiredOid = await resolveRef({
      fs,
      gitdir,
      ref: 'newest',
    })
    const m = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: tagOid,
      fastForwardOnly: true,
    })
    expect(m.oid).toEqual(desiredOid)
    expect(m.fastForward).toBeTruthy()
    const oid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    expect(oid).toEqual(desiredOid)
  })

  it('merge no fast-forward', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge-no-ff')
    // Test
    const m = await merge({
      fs,
      gitdir,
      ours: 'main',
      theirs: 'add-files',
      fastForward: false,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    expect(m.oid).toBeTruthy()
    expect(m.tree).toBeTruthy()
    expect(m.alreadyMerged).toBeFalsy()
    expect(m.fastForward).toBeFalsy()
    expect(m.mergeCommit).toBeTruthy()
  })

  it('merge newest into master --dryRun (no author needed since fastForward)', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    const originalOid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    const desiredOid = await resolveRef({
      fs,
      gitdir,
      ref: 'newest',
    })
    const m = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'newest',
      fastForwardOnly: true,
      dryRun: true,
    })
    expect(m.oid).toEqual(desiredOid)
    expect(m.alreadyMerged).toBeFalsy()
    expect(m.fastForward).toBeTruthy()
    const oid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    expect(oid).toEqual(originalOid)
  })

  it('merge newest into master --noUpdateBranch', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    const originalOid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    const desiredOid = await resolveRef({
      fs,
      gitdir,
      ref: 'newest',
    })
    const m = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'newest',
      fastForwardOnly: true,
      dryRun: true,
    })
    expect(m.oid).toEqual(desiredOid)
    expect(m.alreadyMerged).toBeFalsy()
    expect(m.fastForward).toBeTruthy()
    const oid = await resolveRef({
      fs,
      gitdir,
      ref: 'master',
    })
    expect(oid).toEqual(originalOid)
  })

  it("merge 'add-files' and 'remove-files'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'add-files-merge-remove-files',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'add-files',
      theirs: 'remove-files',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'add-files',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })

  it("merge 'remove-files' and 'add-files'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'remove-files-merge-add-files',
      })
    )[0].commit
    // TestTest
    const report = await merge({
      fs,
      gitdir,
      ours: 'remove-files',
      theirs: 'add-files',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'remove-files',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })

  it("merge 'delete-first-half' and 'delete-second-half' (dryRun, missing author)", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    let error = null
    try {
      await merge({
        fs,
        gitdir,
        ours: 'delete-first-half',
        theirs: 'delete-second-half',
        dryRun: true,
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBe(null)
    expect(error.code).toBe(Errors.MissingNameError.code)
  })

  it("merge 'delete-first-half' and 'delete-second-half' (dryRun)", async () => {
    // Setup
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-merge')
    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'delete-first-half-merge-delete-second-half',
      })
    )[0]
    const originalCommit = (
      await log({
        fs,
        gitdir,
        ref: 'delete-first-half',
        depth: 1,
      })
    )[0]
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'delete-first-half',
      theirs: 'delete-second-half',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      dryRun: true,
    })
    expect(report.tree).toBe(commit.commit.tree)
    // make sure branch hasn't been moved
    const notMergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'delete-first-half',
        depth: 1,
      })
    )[0]
    expect(notMergeCommit.oid).toEqual(originalCommit.oid)
    if (!report.oid) throw new Error('type error')

    // make sure no commit object was created
    expect(
      await fs.exists(
        `${gitdirsmfullpath}/objects/${report.oid.slice(
          0,
          2
        )}/${report.oid.slice(2)}`
      )
    ).toBe(false)
  })

  it("merge 'delete-first-half' and 'delete-second-half' (noUpdateBranch)", async () => {
    // Setup
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-merge')
    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'delete-first-half-merge-delete-second-half',
      })
    )[0]
    const originalCommit = (
      await log({
        fs,
        gitdir,
        ref: 'delete-first-half',
        depth: 1,
      })
    )[0]
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'delete-first-half',
      theirs: 'delete-second-half',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      noUpdateBranch: true,
    })
    expect(report.tree).toBe(commit.commit.tree)
    // make sure branch hasn't been moved
    const notMergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'delete-first-half',
        depth: 1,
      })
    )[0]
    expect(notMergeCommit.oid).toEqual(originalCommit.oid)
    if (!report.oid) throw new Error('type error')
    // but make sure the commit object exists
    expect(
      await fs.exists(
        `${gitdirsmfullpath}/objects/${report.oid.slice(0, 2)}/${report.oid.slice(2)}`
      )
    ).toBe(true)
  })

  it("merge 'delete-first-half' and 'delete-second-half'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'delete-first-half-merge-delete-second-half',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'delete-first-half',
      theirs: 'delete-second-half',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'delete-first-half',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })

  it("merge 'a-file' and 'a-folder'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    let error = null
    try {
      await merge({
        fs,
        gitdir,
        ours: 'a-file',
        theirs: 'a-folder',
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
    expect(error.code).toBe(Errors.MergeNotSupportedError.code)
    expect(error.data).toEqual({ what: 'conflicts' })
    expect(error.message).toBe('Merges with conflicts are not supported yet.')
  })

  it("merge 'g' and 'g-delete-file' (delete by theirs)", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    let error = null
    try {
      await merge({
        fs,
        gitdir,
        ours: 'g',
        theirs: 'g-delete-file',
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
  })

  it("merge 'g-delete-file' and 'g' (delete by us)", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    let error = null
    try {
      await merge({
        fs,
        gitdir,
        ours: 'g-delete-file',
        theirs: 'g',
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
  })

  it("merge 'i' and 'i-delete-both' (delete by both)", async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-merge')
    const deletedFile = `${dir}/o.txt`
    // Test
    const mergeResult = await merge({
      fs,
      gitdir,
      ours: 'i',
      theirs: 'i-delete-both',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    expect(mergeResult).toBeTruthy()
    expect(await fs.exists(deletedFile)).toBeFalsy()
  })

  it("merge two branches that modified the same file (no conflict)'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-b',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'a',
      theirs: 'b',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })

  it("merge two branches where one modified file and the other modified file mode'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')
    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-d',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'a',
      theirs: 'd',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })

  it("merge two branches that modified the same file, no conflict resolver (should conflict)'", async () => {
    // Setup
    const { fs, gitdir, dir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-merge')
    // Test
    const testFile = `${gitdirsmfullpath}/o.conflict.example`
    const outFile = `${dir}/o.txt`
    const cache = {}

    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'c',
        abortOnConflict: false,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
        cache,
      })
    } catch (e) {
      error = e
    }

    expect(await fs.read(outFile, 'utf-8')).toBe(
      await fs.read(testFile, 'utf-8')
    )
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)
  })

  it("merge two branches that modified the same file, no conflict resolver, don't update worktree'", async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-merge')
    // Test
    const outFile = `${dir}/o.txt`

    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'a',
        theirs: 'c',
        abortOnConflict: true,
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
    expect(await fs.read(outFile, 'utf-8')).toBeNull()
    let testfiles = await fs.readdir(dir)
    testfiles = testfiles.filter(e => e !== '.git')
    expect(testfiles).toEqual([])
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)
  })

  it("merge two branches that modified the same file, custom conflict resolver (prefer our changes)'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-c-recursive-ours',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'a',
      theirs: 'c',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      mergeDriver: ({ branches, contents }) => {
        const baseContent = contents[0]
        const ourContent = contents[1]
        const theirContent = contents[2]

        const LINEBREAKS = /^.*(\r?\n|$)/gm
        const ours = ourContent.match(LINEBREAKS)
        const base = baseContent.match(LINEBREAKS)
        const theirs = theirContent.match(LINEBREAKS)
        const result = diff3Merge(ours, base, theirs)
        let mergedText = ''
        for (const item of result) {
          if (item.ok) {
            mergedText += item.ok.join('')
          }
          if (item.conflict) {
            mergedText += item.conflict.a.join('')
          }
        }
        return { cleanMerge: true, mergedText }
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it("merge two branches that modified the same file, custom conflict resolver (prefer their changes)'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-c-recursive-theirs',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'a',
      theirs: 'c',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      mergeDriver: ({ branches, contents }) => {
        const baseContent = contents[0]
        const ourContent = contents[1]
        const theirContent = contents[2]

        const LINEBREAKS = /^.*(\r?\n|$)/gm
        const ours = ourContent.match(LINEBREAKS)
        const base = baseContent.match(LINEBREAKS)
        const theirs = theirContent.match(LINEBREAKS)
        const result = diff3Merge(ours, base, theirs)
        let mergedText = ''
        for (const item of result) {
          if (item.ok) {
            mergedText += item.ok.join('')
          }
          if (item.conflict) {
            mergedText += item.conflict.b.join('')
          }
        }
        return { cleanMerge: true, mergedText }
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it("merge two branches that modified the same file, custom conflict resolver (prefer our file)'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-c-use-ours',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'a',
      theirs: 'c',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      mergeDriver: ({ branches, contents }) => {
        const mergedText = contents[1]
        return { cleanMerge: true, mergedText }
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it("merge two branches that modified the same file, custom conflict resolver (prefer their file)'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-c-use-theirs',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'a',
      theirs: 'c',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      mergeDriver: ({ branches, contents }) => {
        const mergedText = contents[2]
        return { cleanMerge: true, mergedText }
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it("merge two branches that modified the same file, custom conflict resolver (prefer base file)'", async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-merge')

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-c-use-base',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'a',
      theirs: 'c',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      mergeDriver: ({ branches, contents }) => {
        const baseContent = contents[0]
        const ourContent = contents[1]
        const theirContent = contents[2]
        const mergedText = baseContent || ourContent || theirContent
        return { cleanMerge: true, mergedText }
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit
    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it("merge two branches that modified the same file, manual conflict resolution'", async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-merge')

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-c-manual-resolve',
      })
    )[0].commit
    // Test
    await merge({
      fs,
      dir,
      gitdir,
      ours: 'a',
      theirs: 'c',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      abortOnConflict: false,
    }).catch(e => {
      if (!(e instanceof Errors.MergeConflictError)) throw e
    })
    await add({
      fs,
      dir,
      gitdir,
      filepath: '.',
    })
    await gitCommit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      ref: 'a',
      message: "Merge branch 'c' into a",
      parent: ['a', 'c'],
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit

    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it('merge two branches where ours adds a new file and theirs deletes a file', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule(
      'test-merge-file-deletion'
    )

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'a-merge-b-reference',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'a',
      theirs: 'b',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'a',
        depth: 1,
      })
    )[0].commit

    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it('merge two branches where ours deletes a file and theirs adds a new file', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule(
      'test-merge-file-deletion'
    )

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'c-merge-d-reference',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'c',
      theirs: 'd',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'c',
        depth: 1,
      })
    )[0].commit

    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it('merge preserves nested directory structure when combining unrelated changes', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule(
      'test-merge-file-deletion'
    )

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'e-merge-f-reference',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'e',
      theirs: 'f',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'e',
        depth: 1,
      })
    )[0].commit

    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it('merge two branches where both ours and theirs delete the same file', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule(
      'test-merge-file-deletion'
    )

    const commit = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'g-merge-h-reference',
      })
    )[0].commit
    // Test
    const report = await merge({
      fs,
      gitdir,
      ours: 'g',
      theirs: 'h',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const mergeCommit = (
      await log({
        fs,
        gitdir,
        ref: 'g',
        depth: 1,
      })
    )[0].commit

    expect(report.tree).toBe(commit.tree)
    expect(mergeCommit.tree).toEqual(commit.tree)
    expect(mergeCommit.message).toEqual(commit.message)
    expect(mergeCommit.parent).toEqual(commit.parent)
  })
  it('merge two branches with unrelated histories where they add 2 files having different name', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-empty')

    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    // First root commit on 'master'
    await fs.write(`${dir}/a.txt`, 'hello a')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'master',
      message: 'Add a.txt',
      author,
    })

    // Second root commit on unrelated branch 'other'
    await fs.write(`${dir}/b.txt`, 'hello b')
    await add({ fs, dir, gitdir, filepath: 'b.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'other',
      message: 'Add b.txt',
      author,
    })

    const report = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'other',
      abortOnConflict: false,
      allowUnrelatedHistories: true,
      author,
    })

    expect(report).toBeTruthy()
    expect(report.mergeCommit).toBeTruthy()
    const mergeHead = (await log({ fs, gitdir, ref: 'master', depth: 1 }))[0]
      .commit
    expect(mergeHead.parent.length).toBe(2)

    const matrix = await statusMatrix({ fs, dir, gitdir })
    const trackedFiles = matrix.map(row => row[0])
    expect(trackedFiles.join()).toEqual(['a.txt', 'b.txt'].join())

    const history = await log({ fs, gitdir, ref: 'master', depth: 3 })
    const messages = history.map(entry =>
      entry.commit.message.replace('\n', '')
    )
    expect(messages.join()).toEqual(
      [`Merge branch 'other' into master`, 'Add a.txt', 'Add b.txt'].join()
    )
  })

  it('merge two branches with unrelated histories where they add 2 files having same name', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-empty')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    // First root commit on master adding same.txt
    await fs.write(`${dir}/same.txt`, 'content from master')
    await add({ fs, dir, gitdir, filepath: 'same.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'master',
      message: 'Add same.txt on master',
      author,
    })

    // Second unrelated root commit on branch 'other' adding same.txt with different content
    await fs.write(`${dir}/same.txt`, 'content from other')
    await add({ fs, dir, gitdir, filepath: 'same.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'other',
      parent: [],
      message: 'Add same.txt on other',
      author,
    })

    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'master',
        theirs: 'other',
        abortOnConflict: false,
        allowUnrelatedHistories: true,
        author,
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)
    const resultText = await fs.read(`${dir}/same.txt`, 'utf8')
    expect(resultText).toContain('<<<<<<<')

    const matrix = await statusMatrix({ fs, dir, gitdir })
    const trackedFiles = matrix.map(row => row[0])
    expect(trackedFiles.join()).toEqual(['same.txt'].join())

    const history = await log({ fs, gitdir, ref: 'master', depth: 3 })
    const messages = history.map(entry =>
      entry.commit.message.replace('\n', '')
    )
    expect(messages.join()).toEqual(['Add same.txt on master'].join())
  })

  it('merge two branches with unrelated histories where they add files in nested directories', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-empty')

    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    // First root commit on 'master' with nested directory
    await fs.mkdir(`${dir}/dir1`)
    await fs.mkdir(`${dir}/dir1/subdir1`)
    await fs.write(`${dir}/dir1/subdir1/file1.txt`, 'content from master')
    await add({ fs, dir, gitdir, filepath: 'dir1/subdir1/file1.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'master',
      message: 'Add file in nested directory on master',
      author,
    })

    // Second root commit on unrelated branch 'other' with different nested directory
    await fs.mkdir(`${dir}/dir2`)
    await fs.mkdir(`${dir}/dir2/subdir2`)
    await fs.write(`${dir}/dir2/subdir2/file2.txt`, 'content from other')
    await add({ fs, dir, gitdir, filepath: 'dir2/subdir2/file2.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'other',
      message: 'Add file in different nested directory on other',
      author,
    })

    const report = await merge({
      fs,
      gitdir,
      ours: 'master',
      theirs: 'other',
      abortOnConflict: false,
      allowUnrelatedHistories: true,
      author,
    })

    expect(report).toBeTruthy()
    expect(report.mergeCommit).toBeTruthy()
    const mergeHead = (await log({ fs, gitdir, ref: 'master', depth: 1 }))[0]
      .commit
    expect(mergeHead.parent.length).toBe(2)

    const matrix = await statusMatrix({ fs, dir, gitdir })
    const trackedFiles = matrix.map(row => row[0])
    expect(trackedFiles.join()).toEqual(
      ['dir1/subdir1/file1.txt', 'dir2/subdir2/file2.txt'].join()
    )

    const history = await log({ fs, gitdir, ref: 'master', depth: 3 })
    const messages = history.map(entry =>
      entry.commit.message.replace('\n', '')
    )
    expect(messages.join()).toEqual(
      [
        `Merge branch 'other' into master`,
        'Add file in nested directory on master',
        'Add file in different nested directory on other',
      ].join()
    )
  })

  it('merge two branches with unrelated histories where they add files with same path in nested directories', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-empty')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    // First root commit on master adding nested file
    await fs.mkdir(`${dir}/shared`)
    await fs.mkdir(`${dir}/shared/path`)
    await fs.write(`${dir}/shared/path/conflict.txt`, 'content from master')
    await add({ fs, dir, gitdir, filepath: 'shared/path/conflict.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'master',
      message: 'Add nested file on master',
      author,
    })

    // Second unrelated root commit on branch 'other' adding same nested file with different content
    await fs.mkdir(`${dir}/shared`)
    await fs.mkdir(`${dir}/shared/path`)
    await fs.write(`${dir}/shared/path/conflict.txt`, 'content from other')
    await add({ fs, dir, gitdir, filepath: 'shared/path/conflict.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'other',
      parent: [],
      message: 'Add nested file on other',
      author,
    })

    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'master',
        theirs: 'other',
        abortOnConflict: false,
        allowUnrelatedHistories: true,
        author,
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)
    const resultText = await fs.read(`${dir}/shared/path/conflict.txt`, 'utf8')
    expect(resultText).toContain('<<<<<<<')

    const matrix = await statusMatrix({ fs, dir, gitdir })
    const trackedFiles = matrix.map(row => row[0])
    expect(trackedFiles.join()).toEqual(['shared/path/conflict.txt'].join())

    const history = await log({ fs, gitdir, ref: 'master', depth: 3 })
    const messages = history.map(entry =>
      entry.commit.message.replace('\n', '')
    )
    expect(messages.join()).toEqual(['Add nested file on master'].join())
  })

  it('merge conflict does not corrupt binary files in the working directory', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-empty')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    // Every possible byte value, so the file is not valid UTF-8 text. It only
    // survives if working directory contents are written verbatim.
    const binary = Uint8Array.from({ length: 256 }, (_, i) => i)

    // Multibyte UTF-8, to catch a text file being re-encoded rather than copied.
    const unicodeText = 'Ünicode: αβγδ 日本語 🎉\n'

    // Base commit: the file that will conflict, plus a text file and a binary
    // file that neither branch touches.
    await fs.write(`${dir}/doc.txt`, 'base content\n')
    await fs.write(`${dir}/notes.md`, unicodeText)
    await fs.write(`${dir}/image.bin`, binary)
    await add({ fs, dir, gitdir, filepath: 'doc.txt' })
    await add({ fs, dir, gitdir, filepath: 'notes.md' })
    await add({ fs, dir, gitdir, filepath: 'image.bin' })
    const base = await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'master',
      message: 'Add a text file and a binary file',
      author,
    })

    // master edits only the text file.
    await fs.write(`${dir}/doc.txt`, 'master content\n')
    await add({ fs, dir, gitdir, filepath: 'doc.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'master',
      message: 'Edit the text file on master',
      author,
    })

    // other edits only the text file, from the same base, so the two conflict.
    await fs.write(`${dir}/doc.txt`, 'other content\n')
    await add({ fs, dir, gitdir, filepath: 'doc.txt' })
    await gitCommit({
      fs,
      dir,
      gitdir,
      ref: 'other',
      parent: [base],
      message: 'Edit the text file on other',
      author,
    })

    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'master',
        theirs: 'other',
        abortOnConflict: false,
        author,
      })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MergeConflictError.code)

    // The conflict is in doc.txt. Both image.bin and notes.md are identical on
    // both branches and are not part of the merge, so they must survive
    // untouched even though the conflicted merge rewrites the whole tree.
    const binaryAfterMerge = await fs.read(`${dir}/image.bin`)
    expect(Array.from(binaryAfterMerge)).toEqual(Array.from(binary))

    expect(await fs.read(`${dir}/notes.md`, 'utf8')).toBe(unicodeText)

    // The text conflict still materialises in the working directory.
    expect(await fs.read(`${dir}/doc.txt`, 'utf8')).toContain('<<<<<<<')
  })

  describe('no single merge base', () => {
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    async function expectUnrelated(repo, shallow, options = {}) {
      const { fs, dir, gitdir } = repo
      let error = null
      try {
        await merge({
          fs,
          dir,
          gitdir,
          ours: 'master',
          theirs: 'other',
          author,
          ...options,
        })
      } catch (e) {
        error = e
      }
      expect(error).not.toBeNull()
      expect(error.code).toBe('UnrelatedHistoriesError')
      expect(error.isIsomorphicGitError).toBe(true)
      expect(error.data).toEqual({ ours: 'master', theirs: 'other', shallow })
      expect(error.message).toBe(
        'Refusing to merge unrelated histories: master and other have no common ancestor.' +
          (shallow
            ? ' This is a shallow clone, so the common ancestor may not have been fetched yet.'
            : '') +
          ' To merge them anyway, call merge with allowUnrelatedHistories: true.'
      )
    }

    it('refuses to merge unrelated histories', async () => {
      const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
        'tmp-merge-unrelated'
      )
      await init({ fs, dir, gitdir })
      await fs.write(`${dir}/a.txt`, 'a')
      await add({ fs, dir, gitdir, filepath: 'a.txt' })
      await gitCommit({ fs, dir, gitdir, message: 'master', author })
      await fs.write(`${dir}/b.txt`, 'b')
      await add({ fs, dir, gitdir, filepath: 'b.txt' })
      await gitCommit({
        fs,
        dir,
        gitdir,
        message: 'other',
        author,
        parent: [],
        ref: 'refs/heads/other',
      })

      await expectUnrelated({ fs, dir, gitdir }, false)
      // Like `git merge --ff-only`, which refuses for the same reason.
      await expectUnrelated({ fs, dir, gitdir }, false, {
        fastForwardOnly: true,
      })

      // Allowed, it is still not a fast-forward, as in git.
      let ffError = null
      try {
        await merge({
          fs,
          dir,
          gitdir,
          ours: 'master',
          theirs: 'other',
          author,
          allowUnrelatedHistories: true,
          fastForwardOnly: true,
        })
      } catch (e) {
        ffError = e
      }
      expect(ffError).not.toBeNull()
      expect(ffError.code).toBe(Errors.FastForwardError.code)
    })

    it('does not report shallow for unrelated histories in a full clone', async () => {
      const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
        'tmp-merge-unrelated-deep'
      )
      await init({ fs, dir, gitdir })
      await fs.write(`${dir}/a.txt`, 'a')
      await add({ fs, dir, gitdir, filepath: 'a.txt' })
      await gitCommit({ fs, dir, gitdir, message: 'master 1', author })
      await fs.write(`${dir}/a.txt`, 'aa')
      await add({ fs, dir, gitdir, filepath: 'a.txt' })
      await gitCommit({ fs, dir, gitdir, message: 'master 2', author })
      await gitCommit({
        fs,
        dir,
        gitdir,
        message: 'other',
        author,
        parent: [],
        ref: 'refs/heads/other',
      })

      await expectUnrelated({ fs, dir, gitdir }, false)
    })

    it('says when the edge of a shallow clone was the reason', async () => {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('tmp-merge-shallow')
      await init({ fs, dir, gitdir })
      await fs.write(`${dir}/a.txt`, 'base')
      await add({ fs, dir, gitdir, filepath: 'a.txt' })
      await gitCommit({ fs, dir, gitdir, message: 'base', author })
      await branch({ fs, dir, gitdir, ref: 'other', checkout: true })
      await fs.write(`${dir}/b.txt`, 'b')
      await add({ fs, dir, gitdir, filepath: 'b.txt' })
      const otherOid = await gitCommit({
        fs,
        dir,
        gitdir,
        message: 'other',
        author,
      })
      await checkout({ fs, dir, gitdir, ref: 'master' })
      await fs.write(`${dir}/a.txt`, 'master')
      await add({ fs, dir, gitdir, filepath: 'a.txt' })
      const masterOid = await gitCommit({
        fs,
        dir,
        gitdir,
        message: 'master',
        author,
      })

      // As after `git clone --depth 1`: both tips are the edge of history.
      await fs.write(
        `${gitdirsmfullpath}/shallow`,
        `${masterOid}\n${otherOid}\n`
      )
      await expectUnrelated({ fs, dir, gitdir }, true)

      // With the history fetched, the same merge goes through.
      await fs.rm(`${gitdirsmfullpath}/shallow`)
      const result = await merge({
        fs,
        dir,
        gitdir,
        ours: 'master',
        theirs: 'other',
        author,
      })
      expect(result.mergeCommit).toBe(true)
    })

    it('does not blame the shallow edge when it is a root commit', async () => {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('tmp-merge-shallow-roots')
      await init({ fs, dir, gitdir })
      await fs.write(`${dir}/a.txt`, 'a')
      await add({ fs, dir, gitdir, filepath: 'a.txt' })
      const masterOid = await gitCommit({
        fs,
        dir,
        gitdir,
        message: 'master',
        author,
      })
      await fs.write(`${dir}/b.txt`, 'b')
      await add({ fs, dir, gitdir, filepath: 'b.txt' })
      const otherOid = await gitCommit({
        fs,
        dir,
        gitdir,
        message: 'other',
        author,
        parent: [],
        ref: 'refs/heads/other',
      })

      // `git clone --depth 1` lists root commits in .git/shallow too, but
      // nothing was cut off there.
      await fs.write(
        `${gitdirsmfullpath}/shallow`,
        `${masterOid}\n${otherOid}\n`
      )
      await expectUnrelated({ fs, dir, gitdir }, false)
    })

    it('refuses a criss-cross merge with a clear error', async () => {
      const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
        'tmp-merge-criss-cross'
      )
      await init({ fs, dir, gitdir })
      await fs.write(`${dir}/a.txt`, 'base')
      await add({ fs, dir, gitdir, filepath: 'a.txt' })
      const base = await gitCommit({ fs, dir, gitdir, message: 'base', author })
      const commit = (message, parent, ref) =>
        gitCommit({ fs, dir, gitdir, message, author, parent, ref })
      const m1 = await commit('m1', [base], 'refs/heads/master')
      const o1 = await commit('o1', [base], 'refs/heads/other')
      await commit('mx', [m1, o1], 'refs/heads/master')
      await commit('ox', [o1, m1], 'refs/heads/other')

      let error = null
      try {
        await merge({
          fs,
          dir,
          gitdir,
          ours: 'master',
          theirs: 'other',
          author,
        })
      } catch (e) {
        error = e
      }
      expect(error).not.toBeNull()
      expect(error.code).toBe(Errors.MergeNotSupportedError.code)
      expect(error.data).toEqual({
        what: 'more than one merge base (criss-cross)',
      })
      expect(error.message).toBe(
        'Merges with more than one merge base (criss-cross) are not supported yet.'
      )

      // allowUnrelatedHistories is only about having no merge base.
      let allowError = null
      try {
        await merge({
          fs,
          dir,
          gitdir,
          ours: 'master',
          theirs: 'other',
          author,
          allowUnrelatedHistories: true,
        })
      } catch (e) {
        allowError = e
      }
      expect(allowError).not.toBeNull()
      expect(allowError.code).toBe(Errors.MergeNotSupportedError.code)

      // Like `git merge --ff-only`: neither side contains the other.
      let ffError = null
      try {
        await merge({
          fs,
          dir,
          gitdir,
          ours: 'master',
          theirs: 'other',
          author,
          fastForwardOnly: true,
        })
      } catch (e) {
        ffError = e
      }
      expect(ffError).not.toBeNull()
      expect(ffError.code).toBe(Errors.FastForwardError.code)
    })
  })
})
