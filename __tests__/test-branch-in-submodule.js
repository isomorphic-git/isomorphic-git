/* eslint-env node, browser, jasmine */
import * as path from 'path'

import {
  Errors,
  branch,
  init,
  currentBranch,
  listFiles,
  annotatedTag,
  resolveRef,
  readCommit,
  listBranches,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

describe('branch', () => {
  it('branch', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-branch')
    // Test
    await branch({ fs, dir, gitdir, ref: 'test-branch' })
    const files = await fs.readdir(
      path.resolve(gitdirsmfullpath, 'refs', 'heads')
    )
    expect(files).toEqual(['master', 'test-branch'])
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('master')
  })

  it('branch with start point', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'test-branch-start-point'
    )
    // Test
    let files = await fs.readdir(
      path.resolve(gitdirsmfullpath, 'refs', 'heads')
    )
    expect(files).toEqual(['main', 'start-point'])
    await branch({ fs, dir, gitdir, ref: 'test-branch', object: 'start-point' })
    files = await fs.readdir(path.resolve(gitdirsmfullpath, 'refs', 'heads'))
    expect(files).toEqual(['main', 'start-point', 'test-branch'])
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('main')
    expect(
      await fs.read(
        path.resolve(gitdir, 'refs', 'heads', 'test-branch'),
        'utf8'
      )
    ).toEqual(
      await fs.read(
        path.resolve(gitdir, 'refs', 'heads', 'start-point'),
        'utf8'
      )
    )
    expect(await listFiles({ fs, dir, gitdir, ref: 'HEAD' })).toEqual([
      'new-file.txt',
    ])
    expect(await listFiles({ fs, dir, gitdir, ref: 'test-branch' })).toEqual([])
  })

  it('branch with an annotated tag as start point', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
      'test-branch-start-point'
    )
    await annotatedTag({
      fs,
      gitdir,
      ref: 'start-tag',
      object: 'start-point',
      message: 'annotated tag',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    // Test
    await branch({ fs, dir, gitdir, ref: 'test-branch', object: 'start-tag' })
    // the branch should point to the commit, not to the tag object
    expect(await resolveRef({ fs, gitdir, ref: 'test-branch' })).toBe(
      await resolveRef({ fs, gitdir, ref: 'start-point' })
    )
  })

  it('branch with an annotated tag oid as start point', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
      'test-branch-start-point'
    )
    await annotatedTag({
      fs,
      gitdir,
      ref: 'start-tag',
      object: 'start-point',
      message: 'annotated tag',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const tagOid = await resolveRef({ fs, gitdir, ref: 'start-tag' })
    // Test
    await branch({ fs, dir, gitdir, ref: 'test-branch', object: tagOid })
    // the branch should point to the commit, not to the tag object
    expect(await resolveRef({ fs, gitdir, ref: 'test-branch' })).toBe(
      await resolveRef({ fs, gitdir, ref: 'start-point' })
    )
  })

  it('branch with a tag of an annotated tag as start point', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
      'test-branch-start-point'
    )
    const tagger = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    await annotatedTag({
      fs,
      gitdir,
      ref: 'start-tag',
      object: 'start-point',
      message: 'annotated tag',
      tagger,
    })
    await annotatedTag({
      fs,
      gitdir,
      ref: 'start-tag-tag',
      object: await resolveRef({ fs, gitdir, ref: 'start-tag' }),
      message: 'annotated tag of an annotated tag',
      tagger,
    })
    // Test
    await branch({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      object: 'start-tag-tag',
    })
    // the branch should point to the commit, not to either tag object
    expect(await resolveRef({ fs, gitdir, ref: 'test-branch' })).toBe(
      await resolveRef({ fs, gitdir, ref: 'start-point' })
    )
  })

  it('branch with an annotated tag of a tree as start point', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
      'test-branch-start-point'
    )
    const { commit: c } = await readCommit({
      fs,
      gitdir,
      oid: await resolveRef({ fs, gitdir, ref: 'start-point' }),
    })
    await annotatedTag({
      fs,
      gitdir,
      ref: 'tree-tag',
      object: c.tree,
      message: 'annotated tag of a tree',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    let error = null
    // Test
    try {
      await branch({ fs, dir, gitdir, ref: 'test-branch', object: 'tree-tag' })
    } catch (err) {
      error = err
    }
    expect(error instanceof Errors.ObjectTypeError).toBe(true)
    expect(await listBranches({ fs, gitdir })).not.toContain('test-branch')
  })

  it('branch force', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-branch')
    let error = null
    // Test
    await branch({ fs, dir, gitdir, ref: 'test-branch' })
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('master')
    expect(
      await fs.exists(path.resolve(gitdirsmfullpath, 'refs/heads/test-branch'))
    ).toBeTruthy()
    try {
      await branch({ fs, dir, gitdir, ref: 'test-branch', force: true })
    } catch (err) {
      error = err
    }
    expect(error).toBeNull()
  })

  it('branch with start point force', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'test-branch-start-point'
    )
    let error = null
    // Test
    await branch({ fs, dir, gitdir, ref: 'test-branch', object: 'start-point' })
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('main')
    expect(
      await fs.exists(path.resolve(gitdirsmfullpath, 'refs/heads/test-branch'))
    ).toBeTruthy()
    try {
      await branch({ fs, dir, gitdir, ref: 'test-branch', force: true })
    } catch (err) {
      error = err
    }
    expect(error).toBeNull()
    expect(await listFiles({ fs, dir, gitdir, ref: 'test-branch' })).toEqual([
      'new-file.txt',
    ])
  })

  it('branch --checkout', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-branch')
    // Test
    await branch({ fs, dir, gitdir, ref: 'test-branch', checkout: true })
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('test-branch')
  })

  it('branch name with a component ending in a dot', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-branch')
    // Test
    // `git check-ref-format` accepts this: only the whole name may not end with "."
    await branch({ fs, dir, gitdir, ref: 'release./next' })
    expect(
      await resolveRef({ fs, gitdir, ref: 'refs/heads/release./next' })
    ).toBe(await resolveRef({ fs, gitdir, ref: 'HEAD' }))
  })

  it('branch name ending in a dot', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-branch')
    let error = null
    // Test
    try {
      await branch({ fs, dir, gitdir, ref: 'release.' })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.InvalidRefNameError).toBe(true)
  })

  it('invalid branch name', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-branch')
    let error = null
    // Test
    try {
      await branch({ fs, dir, gitdir, ref: 'inv@{id..branch.lock' })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.InvalidRefNameError).toBe(true)
  })

  it('missing ref argument', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-branch')
    let error = null
    // Test
    try {
      // @ts-ignore
      await branch({ fs, dir, gitdir })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.MissingParameterError).toBe(true)
  })

  it('empty repo', async () => {
    // Setup
    const { dir, fs, gitdir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'test-branch-empty-repo'
    )
    await init({ fs, dir, gitdir })
    let error = null
    // Test
    try {
      await branch({ fs, dir, gitdir, ref: 'test-branch', checkout: true })
    } catch (err) {
      error = err
    }
    expect(error).toBeNull()
    const file = await fs.read(path.resolve(gitdirsmfullpath, 'HEAD'), 'utf8')
    expect(file).toBe(`ref: refs/heads/test-branch\n`)
  })

  it('create branch with same name as a remote', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-branch')
    let error = null
    // Test
    try {
      await branch({ fs, dir, gitdir, ref: 'origin' })
    } catch (err) {
      error = err
    }
    expect(error).toBeNull()
    expect(
      await fs.exists(path.resolve(gitdirsmfullpath, 'refs/heads/origin'))
    ).toBeTruthy()
  })

  it('create branch named "HEAD"', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-branch')
    let error = null
    // Test
    try {
      await branch({ fs, dir, gitdir, ref: 'HEAD' })
    } catch (err) {
      error = err
    }
    expect(error).toBeNull()
    expect(
      await fs.exists(path.resolve(gitdirsmfullpath, 'refs/heads/HEAD'))
    ).toBeTruthy()
  })
})
