/* eslint-env node, browser, jasmine */
import * as path from 'path'

import {
  Errors,
  readCommit,
  commit,
  log,
  resolveRef,
  init,
  add,
  writeBlob,
  writeTree,
  annotatedTag,
  writeTag,
  status,
  statusMatrix,
  updateIndex,
} from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'
import { listLooseObjects } from './__helpers__/listLooseObjects.js'

describe('commit', () => {
  it('prevent commit if index has unmerged paths', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-GitIndex-unmerged')
    // Test
    let error = null
    try {
      await commit({
        fs,
        gitdir,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
        message: 'Initial commit',
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.UnmergedPathsError.code)
  })
  it('commit', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const { oid: originalOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    // Test
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    const sha = await commit({
      fs,
      gitdir,
      author,
      message: 'Initial commit',
    })
    expect(sha).toBe('7a51c0b1181d738198ff21c4679d3aa32eb52fe0')
    // updates branch pointer
    const { oid: currentOid, commit: currentCommit } = (
      await log({ fs, gitdir, depth: 1 })
    )[0]
    expect(currentCommit.parent).toEqual([originalOid])
    expect(currentCommit.author).toEqual(author)
    expect(currentCommit.committer).toEqual(author)
    expect(currentCommit.message).toEqual('Initial commit\n')
    expect(currentOid).not.toEqual(originalOid)
    expect(currentOid).toEqual(sha)
  })

  it('Initial commit', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir })
    await fs.write(path.join(dir, 'hello.md'), 'Hello, World!')
    await add({ fs, dir, filepath: 'hello.md' })

    // Test
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    await commit({
      fs,
      dir,
      author,
      message: 'Initial commit',
      disallowEmpty: true,
    })

    const commits = await log({ fs, dir })
    expect(commits.length).toBe(1)
    expect(commits[0].commit.parent).toEqual([])
    expect(await resolveRef({ fs, dir, ref: 'HEAD' })).toEqual(commits[0].oid)
  })

  it('disallows an empty initial commit when disallowEmpty is true', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir })

    let error = null
    try {
      await commit({
        fs,
        dir,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
        },
        message: 'Empty initial commit',
        disallowEmpty: true,
      })
    } catch (err) {
      error = err
    }

    expect(error).toBeInstanceOf(Errors.EmptyCommitError)
  })

  it('disallows an explicitly empty initial tree when disallowEmpty is true', async () => {
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir })

    let error = null
    try {
      await commit({
        fs,
        dir,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
        },
        message: 'Empty initial commit',
        tree: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
        disallowEmpty: true,
      })
    } catch (err) {
      error = err
    }

    expect(error).toBeInstanceOf(Errors.EmptyCommitError)
  })

  it('allows an explicitly non-empty initial tree when disallowEmpty is true', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-init')
    await init({ fs, dir })
    const blob = await writeBlob({
      fs,
      gitdir,
      blob: Buffer.from('hello', 'utf8'),
    })
    const tree = await writeTree({
      fs,
      gitdir,
      tree: [{ mode: '100644', path: 'hello.txt', oid: blob, type: 'blob' }],
    })

    await commit({
      fs,
      dir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
      },
      message: 'Initial commit',
      tree,
      disallowEmpty: true,
    })

    const [commitEntry] = await log({ fs, dir })
    expect(commitEntry.commit.tree).toBe(tree)
  })

  it('disallows an unchanged commit when disallowEmpty is true', async () => {
    const { fs, gitdir } = await makeFixture('test-commit')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
    }
    await commit({
      fs,
      gitdir,
      author,
      message: 'Baseline commit',
    })
    const oid = await resolveRef({ fs, gitdir, ref: 'HEAD' })

    let error = null
    try {
      await commit({
        fs,
        gitdir,
        author,
        message: 'Empty commit',
        disallowEmpty: true,
      })
    } catch (err) {
      error = err
    }

    expect(error).toBeInstanceOf(Errors.EmptyCommitError)
    expect(await resolveRef({ fs, gitdir, ref: 'HEAD' })).toBe(oid)
  })

  it('Cannot commit without message', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    // Test
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    let error = null

    try {
      await commit({
        fs,
        gitdir,
        author,
      })
    } catch (err) {
      error = err
    }

    expect(error).not.toBeNull()
    expect(error instanceof Errors.MissingParameterError).toBe(true)
  })

  it('without updating branch', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const { oid: originalOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    // Test
    const sha = await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Initial commit',
      noUpdateBranch: true,
    })
    expect(sha).toBe('7a51c0b1181d738198ff21c4679d3aa32eb52fe0')
    // does NOT update branch pointer
    const { oid: currentOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    expect(currentOid).toEqual(originalOid)
    expect(currentOid).not.toEqual(sha)
    // but DID create commit object
    expect(
      await fs.exists(
        `${gitdir}/objects/7a/51c0b1181d738198ff21c4679d3aa32eb52fe0`
      )
    ).toBe(true)
  })

  it('dry run', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const { oid: originalOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    // Test
    const sha = await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Initial commit',
      dryRun: true,
    })
    expect(sha).toBe('7a51c0b1181d738198ff21c4679d3aa32eb52fe0')
    // does NOT update branch pointer
    const { oid: currentOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    expect(currentOid).toEqual(originalOid)
    expect(currentOid).not.toEqual(sha)
    // and did NOT create commit object
    expect(
      await fs.exists(
        `${gitdir}/objects/7a/51c0b1181d738198ff21c4679d3aa32eb52fe0`
      )
    ).toBe(false)
  })

  it('custom ref', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const { oid: originalOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    // Test
    const sha = await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Initial commit',
      ref: 'refs/heads/master-copy',
    })
    expect(sha).toBe('7a51c0b1181d738198ff21c4679d3aa32eb52fe0')
    // does NOT update master branch pointer
    const { oid: currentOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    expect(currentOid).toEqual(originalOid)
    expect(currentOid).not.toEqual(sha)
    // but DOES update master-copy
    const { oid: copyOid } = (
      await log({
        fs,
        gitdir,
        depth: 1,
        ref: 'master-copy',
      })
    )[0]
    expect(sha).toEqual(copyOid)
  })

  it('custom parents and tree', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const { oid: originalOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    // Test
    const parent = [
      '1111111111111111111111111111111111111111',
      '2222222222222222222222222222222222222222',
      '3333333333333333333333333333333333333333',
    ]
    const tree = '4444444444444444444444444444444444444444'
    const sha = await commit({
      fs,
      gitdir,
      parent,
      tree,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Initial commit',
    })
    expect(sha).toBe('43fbc94f2c1db655a833e08c72d005954ff32f32')
    // does NOT update master branch pointer
    const { parent: parents, tree: _tree } = (
      await log({
        fs,
        gitdir,
        depth: 1,
      })
    )[0].commit
    expect(parents).not.toEqual([originalOid])
    expect(parents).toEqual(parent)
    expect(_tree).toEqual(tree)
  })

  it('custom parent given as an annotated tag', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const { oid: originalOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    await annotatedTag({
      fs,
      gitdir,
      ref: 'parent-tag',
      object: originalOid,
      message: 'annotated tag',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    // Test
    const sha = await commit({
      fs,
      gitdir,
      parent: ['parent-tag'],
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Commit on top of a tag',
    })
    // the parent should be the commit, not the tag object
    const { commit: c } = await readCommit({ fs, gitdir, oid: sha })
    expect(c.parent).toEqual([originalOid])
  })

  it('custom parent given as an annotated tag oid', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const { oid: originalOid } = (await log({ fs, gitdir, depth: 1 }))[0]
    await annotatedTag({
      fs,
      gitdir,
      ref: 'parent-tag',
      object: originalOid,
      message: 'annotated tag',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const tagOid = await resolveRef({ fs, gitdir, ref: 'parent-tag' })
    // Test
    const sha = await commit({
      fs,
      gitdir,
      parent: [tagOid],
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Commit on top of a tag',
    })
    // the parent should be the commit, not the tag object
    const { commit: c } = await readCommit({ fs, gitdir, oid: sha })
    expect(c.parent).toEqual([originalOid])
  })

  it('custom parent given as an annotated tag of a missing commit', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const missingOid = '1111111111111111111111111111111111111111'
    const tagOid = await writeTag({
      fs,
      gitdir,
      tag: {
        object: missingOid,
        type: 'commit',
        tag: 'missing-tag',
        tagger: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
        message: 'annotated tag of a missing commit',
      },
    })
    // Test
    const sha = await commit({
      fs,
      gitdir,
      parent: [tagOid],
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Commit on top of a tag of a missing commit',
    })
    // the parent should be the missing commit, not the tag object
    const { commit: c } = await readCommit({ fs, gitdir, oid: sha })
    expect(c.parent).toEqual([missingOid])
  })

  it('throw error if missing author', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    // Test
    let error = null
    try {
      await commit({
        fs,
        gitdir,
        author: {
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: 0,
        },
        message: 'Initial commit',
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.MissingNameError.code)
  })

  it('create signed commit', async () => {
    // Setup
    const { pgp } = await import('@isomorphic-git/pgp-plugin')
    const { fs, gitdir } = await makeFixture('test-commit')
    // Test
    const { privateKey, publicKey } = await import('./__fixtures__/pgp-keys.js')
    const oid = await commit({
      fs,
      gitdir,
      message: 'Initial commit',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1504842425,
        timezoneOffset: 0,
      },
      signingKey: privateKey,
      onSign: pgp.sign,
    })
    const { commit: commitObject, payload } = await readCommit({
      fs,
      gitdir,
      oid,
    })
    const { valid, invalid } = await pgp.verify({
      payload,
      publicKey,
      signature: commitObject.gpgsig,
    })
    expect(invalid).toEqual([])
    expect(valid).toEqual(['f2f0ced8a52613c4'])
  })

  it('with timezone', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    let commits
    // Test
    await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: '-0 offset',
    })
    commits = await log({ fs, gitdir, depth: 1 })
    expect(Object.is(commits[0].commit.author.timezoneOffset, -0)).toBeTruthy()

    await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: 0,
      },
      message: '+0 offset',
    })
    commits = await log({ fs, gitdir, depth: 1 })
    expect(Object.is(commits[0].commit.author.timezoneOffset, 0)).toBeTruthy()

    await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: 240,
      },
      message: '+240 offset',
    })
    commits = await log({ fs, gitdir, depth: 1 })
    expect(Object.is(commits[0].commit.author.timezoneOffset, 240)).toBeTruthy()

    await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -240,
      },
      message: '-240 offset',
    })
    commits = await log({ fs, gitdir, depth: 1 })
    expect(
      Object.is(commits[0].commit.author.timezoneOffset, -240)
    ).toBeTruthy()
  })

  it('commit amend (new message)', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    await commit({
      fs,
      gitdir,
      author,
      message: 'Initial commit',
    })

    // Test
    const { oid: originalOid, commit: originalCommit } = (
      await log({ fs, gitdir, depth: 1 })
    )[0]
    await commit({
      fs,
      gitdir,
      message: 'Amended commit',
      amend: true,
    })
    const { oid: amendedOid, commit: amendedCommit } = (
      await log({ fs, gitdir, depth: 1 })
    )[0]

    expect(amendedOid).not.toEqual(originalOid)
    expect(amendedCommit.author).toEqual(originalCommit.author)
    expect(amendedCommit.committer).toEqual(originalCommit.committer)
    expect(amendedCommit.message).toEqual('Amended commit\n')
    expect(amendedCommit.parent).toEqual(originalCommit.parent)
    expect(await resolveRef({ fs, gitdir, ref: 'HEAD' })).toEqual(amendedOid)
  })

  it('commit amend (change author, keep message)', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-commit')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    await commit({
      fs,
      gitdir,
      author,
      message: 'Initial commit',
    })

    // Test
    const { oid: originalOid, commit: originalCommit } = (
      await log({ fs, gitdir, depth: 1 })
    )[0]

    const newAuthor = {
      name: 'Mr. Test 2',
      email: 'mrtest2@example.com',
      timestamp: 1262356921,
      timezoneOffset: -0,
    }
    await commit({
      fs,
      gitdir,
      author: newAuthor,
      amend: true,
    })
    const { oid: amendedOid, commit: amendedCommit } = (
      await log({ fs, gitdir, depth: 1 })
    )[0]

    expect(amendedOid).not.toEqual(originalOid)
    expect(amendedCommit.author).toEqual(newAuthor)
    expect(amendedCommit.committer).toEqual(newAuthor)
    expect(amendedCommit.message).toEqual(originalCommit.message)
    expect(amendedCommit.parent).toEqual(originalCommit.parent)
    expect(await resolveRef({ fs, gitdir, ref: 'HEAD' })).toEqual(amendedOid)
  })

  it('Cannot amend without an initial commit', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-init')
    await init({ fs, dir })
    await fs.write(path.join(dir, 'hello.md'), 'Hello, World!')
    await add({ fs, dir, filepath: 'hello.md' })

    // Test
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }

    let error = null
    try {
      await commit({
        fs,
        dir,
        author,
        message: 'Initial commit',
        amend: true,
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.NoCommitError).toBe(true)
  })

  it('updates HEAD in detached HEAD state', async () => {
    const { fs, gitdir } = await makeFixture('test-detachedHead')

    // Verify we're in detached HEAD state
    const headBefore = await fs.read(`${gitdir}/HEAD`, { encoding: 'utf8' })
    expect(headBefore.trim()).toBe('d4ddffa3db6f52466e09076e70fbefa0641b4cea')

    const originalOid = await resolveRef({ fs, gitdir, ref: 'HEAD' })

    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    const sha = await commit({
      fs,
      gitdir,
      author,
      message: 'Commit in detached HEAD',
    })

    // HEAD should be updated to the new commit
    const newOid = await resolveRef({ fs, gitdir, ref: 'HEAD' })
    expect(newOid).toBe(sha)
    expect(newOid).not.toBe(originalOid)

    // Verify via log that we have the right parent
    const commits = await log({ fs, gitdir, depth: 1 })
    expect(commits[0].oid).toBe(sha)
    expect(commits[0].commit.parent).toEqual([originalOid])
  })

  it('leaves intent-to-add entries out of the tree', async () => {
    // Setup: `b.txt` was added with `git add -N`
    const { fs, gitdir } = await makeFixture('test-GitIndex-v3')
    const { commit: parentCommit } = (await log({ fs, gitdir, depth: 1 }))[0]
    // Test
    const sha = await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Second commit',
    })
    const { commit: newCommit } = await readCommit({ fs, gitdir, oid: sha })
    expect(newCommit.tree).toBe(parentCommit.tree)
  })

  it('leaves intent-to-add entries out of the tree after status refreshes their stats', async () => {
    // Setup: `b.txt` was added with `git add -N` and is still empty
    const { fs, dir, gitdir } = await makeFixture('test-GitIndex-v3')
    const { commit: parentCommit } = (await log({ fs, gitdir, depth: 1 }))[0]
    await fs.write(path.join(dir, 'b.txt'), '')
    // Test
    await status({ fs, dir, gitdir, filepath: 'b.txt' })
    const sha = await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Second commit',
    })
    const { commit: newCommit } = await readCommit({ fs, gitdir, oid: sha })
    expect(newCommit.tree).toBe(parentCommit.tree)
  })

  it('leaves intent-to-add entries out of the tree after statusMatrix refreshes their stats', async () => {
    // Setup: `b.txt` was added with `git add -N` and is still empty
    const { fs, dir, gitdir } = await makeFixture('test-GitIndex-v3')
    const { commit: parentCommit } = (await log({ fs, gitdir, depth: 1 }))[0]
    await fs.write(path.join(dir, 'b.txt'), '')
    // Test
    await statusMatrix({ fs, dir, gitdir })
    const sha = await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
      message: 'Second commit',
    })
    const { commit: newCommit } = await readCommit({ fs, gitdir, oid: sha })
    expect(newCommit.tree).toBe(parentCommit.tree)
  })
  it('writes loose objects only for new trees and the commit when the old trees are packed', async () => {
    // Setup: all objects of the fixture are in one pack. Expected oids come
    // from canonical git making the same change and commit.
    const { fs, dir, gitdir } = await makeFixture('test-commit-packed')
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const blob = await writeBlob({ fs, gitdir, blob: Buffer.from('b2\n') })
    await updateIndex({ fs, dir, gitdir, filepath: 'src/lib/b.txt', oid: blob })
    // Test
    const sha = await commit({ fs, gitdir, author, message: 'Change b' })
    expect(sha).toBe('710a3e9a0017dcf20e3968413d7f0ed604147348')
    // Only src/lib, src, the root tree, the commit and the blob are new.
    // The unchanged trees (docs, src/lib/deep) stay packed only.
    const loose = [
      '51a44d47cdcd28c002de96b6c64f7c1ee7fe9eea',
      '710a3e9a0017dcf20e3968413d7f0ed604147348',
      'dc5f935a8e7a088b93a6e8f1a59e18b7dee2a634',
      'e6bfff5c1d0f0ecd501552b43a1e13d8008abc31',
      'ebce015c7c022085ef50914c70c41b8ca2586bb4',
    ]
    // A file system with no `utimes` cannot renew the pack's mtime, so it
    // writes the unchanged trees too.
    if (!fs._utimes) {
      loose.push(
        'abc366656a510a2a2f9f848d218d7dc5a7ee5ef7',
        'cf67e9ef3a0fc6d858423fc177f2fbbe985a6f17'
      )
    }
    expect(await listLooseObjects(fs, gitdir)).toEqual(loose.sort())
  })
})
