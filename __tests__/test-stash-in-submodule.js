// @ts-nocheck
/* eslint-env node, browser, jasmine */

import {
  stash,
  Errors,
  setConfig,
  add,
  status,
  commit,
  readCommit,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

const makeFixtureStash = async testDir => {
  const fixtureDir = 'test-stash'
  let { fs, dir, gitdir } = await makeFixtureAsSubmodule(fixtureDir)
  if (process.browser && testDir) {
    const targetDir = dir.replace(fixtureDir, `${fixtureDir}-${testDir}`)
    // copy all files from dirName to targetDir
    const files = await fs.readdirDeep(dir)
    for (const file of files) {
      const content = await fs.read(file)
      const fileName = file.replace(`${dir}/`, '')
      await fs.write(`${targetDir}/${fileName}`, content)
    }

    const targetGitDir = gitdir.replace(fixtureDir, `${fixtureDir}-${testDir}`)
    const gitFiles = await fs.readdirDeep(gitdir)
    for (const file of gitFiles) {
      const content = await fs.read(file)
      const fileName = file.replace(`${gitdir}/`, '')
      await fs.write(`${targetGitDir}/${fileName}`, content)
    }

    dir = targetDir
    gitdir = targetGitDir
  }
  return { fs, dir, gitdir }
}

const addUserConfig = async (fs, dir, gitdir) => {
  await setConfig({ fs, dir, gitdir, path: 'user.name', value: 'stash tester' })
  await setConfig({
    fs,
    dir,
    gitdir,
    path: 'user.email',
    value: 'test@stash.com',
  })
}

const stashChanges = async (
  fs,
  dir,
  gitdir,
  defalt = true,
  again = true,
  message = ''
) => {
  // add user to config
  await addUserConfig(fs, dir, gitdir)

  const aContent = await fs.read(`${dir}/a.txt`)
  const bContent = await fs.read(`${dir}/b.js`)
  await fs.write(`${dir}/a.txt`, 'staged changes - a')
  await fs.write(`${dir}/b.js`, 'staged changes - b')

  await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })
  let aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
  expect(aStatus).toBe('modified')

  let bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
  expect(bStatus).toBe('modified')

  let mStatus = await status({ fs, dir, gitdir, filepath: 'm.xml' })
  if (defalt) {
    // include unstaged changes, different file first
    await fs.write(`${dir}/m.xml`, '<unstaged>m</unstaged>')
    mStatus = await status({ fs, dir, gitdir, filepath: 'm.xml' })
    expect(mStatus).toBe('*modified')

    if (again) {
      // same file changes again after staged
      await fs.write(`${dir}/a.txt`, 'unstaged changes - a - again')
      aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
      expect(aStatus).toBe('*modified')
    }
  }

  let error = null
  try {
    await stash({ fs, dir, gitdir, message })
    const aContentAfterStash = await fs.read(`${dir}/a.txt`)
    expect(aContentAfterStash.toString()).toEqual(aContent.toString())

    const bContentAfterStash = await fs.read(`${dir}/b.js`)
    expect(bContentAfterStash.toString()).toEqual(bContent.toString())
  } catch (e) {
    error = e
  }

  expect(error).toBeNull()
  aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
  expect(aStatus).toBe('unmodified')
  bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
  expect(bStatus).toBe('unmodified')
  mStatus = await status({ fs, dir, gitdir, filepath: 'm.xml' })
  expect(mStatus).toBe('unmodified')
}

describe('abort stash', () => {
  it('stash without user', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    let error = null
    try {
      await stash({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.caller).toEqual('git.stash')
    expect(error.code).toEqual(Errors.MissingNameError.code)
    expect(error.data.role).toEqual('author')
  })

  it('stash with no changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    // add user to config
    await addUserConfig(fs, dir, gitdir)

    let error = null
    try {
      await stash({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.caller).toEqual('git.stash')
    expect(error.code).toEqual(Errors.NotFoundError.code)
    expect(error.data.what).toEqual('changes, nothing to stash')
  })

  it('stash with untracked files - no other changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('pushUntracked')

    const cContentBeforeStash = 'untracked file - c'
    const dContentBeforeStash = 'untracked file - d'

    // Create untracked files
    await fs.write(`${dir}/c.txt`, cContentBeforeStash)
    await fs.write(`${dir}/d.js`, dContentBeforeStash)

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'push' })
    } catch (e) {
      error = e // should come here since no changes to stash
    }

    expect(error).not.toBeNull()
    const cContentAfterStash = await fs.read(`${dir}/c.txt`)
    const dContentAfterStash = await fs.read(`${dir}/d.js`)

    expect(cContentAfterStash.toString()).toEqual(cContentBeforeStash)
    expect(dContentAfterStash.toString()).toEqual(dContentBeforeStash)
  })
})

describe('stash push', () => {
  it('stash with staged changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('pushOne')
    await stashChanges(fs, dir, gitdir, false, false) // no unstaged changes
  })

  it('stash with staged and unstaged changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('pushTwo')
    await stashChanges(fs, dir, gitdir, true, false) // with unstaged changes
  })

  it('stash with staged and unstaged changes plus same file changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('pushThree')
    await stashChanges(fs, dir, gitdir, true, true) // with unstaged changes
  })

  it('stash with untracked files - with other changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('pushUntracked')

    await addUserConfig(fs, dir, gitdir)
    await fs.write(`${dir}/a.txt`, 'staged changes - a')
    await fs.write(`${dir}/b.js`, 'staged changes - b')

    await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })

    const cContentBeforeStash = 'untracked file - c'
    const dContentBeforeStash = 'console.log("untracked file - d")'

    // Create untracked files
    await fs.write(`${dir}/c.txt`, cContentBeforeStash)
    await fs.write(`${dir}/d.js`, dContentBeforeStash)

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'push' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    const cContentAfterStash = await fs.read(`${dir}/c.txt`)
    const dContentAfterStash = await fs.read(`${dir}/d.js`)

    expect(cContentAfterStash.toString()).toEqual(cContentBeforeStash)
    expect(dContentAfterStash.toString()).toEqual(dContentBeforeStash)
  })
})

describe('stash create', () => {
  it('stash create without user', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash-create')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'create' })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.caller).toEqual('git.stash')
    expect(error.code).toEqual(Errors.MissingNameError.code)
    expect(error.data.role).toEqual('author')
  })

  it('stash create with no changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash-create')

    // add user to config
    await addUserConfig(fs, dir, gitdir)

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'create' })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.caller).toEqual('git.stash')
    expect(error.code).toEqual(Errors.NotFoundError.code)
    expect(error.data.what).toEqual('changes, nothing to stash')
  })

  it('stash create with staged changes - returns commit hash without modifying working dir', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createOne')
    await addUserConfig(fs, dir, gitdir)

    const aOriginalContent = 'staged changes - a'
    const bOriginalContent = 'staged changes - b'

    await fs.write(`${dir}/a.txt`, aOriginalContent)
    await fs.write(`${dir}/b.js`, bOriginalContent)
    await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })

    const aStatusBefore = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatusBefore).toBe('modified')
    const bStatusBefore = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatusBefore).toBe('modified')

    let stashCommitHash = null
    let error = null
    try {
      stashCommitHash = await stash({ fs, dir, gitdir, op: 'create' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    expect(stashCommitHash).not.toBeNull()
    expect(typeof stashCommitHash).toBe('string')
    expect(stashCommitHash.length).toBe(40) // SHA-1 hash length

    // Verify working directory is NOT modified
    const aContent = await fs.read(`${dir}/a.txt`)
    expect(aContent.toString()).toEqual(aOriginalContent)
    const bContent = await fs.read(`${dir}/b.js`)
    expect(bContent.toString()).toEqual(bOriginalContent)

    // Verify status is still modified
    const aStatusAfter = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatusAfter).toBe('modified')
    const bStatusAfter = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatusAfter).toBe('modified')

    // Verify stash ref is NOT created
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(0)
  })

  it('stash create with staged and unstaged changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createTwo')
    await addUserConfig(fs, dir, gitdir)

    const aOriginalContent = 'staged changes - a'
    const bOriginalContent = 'staged changes - b'
    const mOriginalContent = '<unstaged>m</unstaged>'

    await fs.write(`${dir}/a.txt`, aOriginalContent)
    await fs.write(`${dir}/b.js`, bOriginalContent)
    await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })

    await fs.write(`${dir}/m.xml`, mOriginalContent)

    let error = null
    let stashCommitHash = null
    try {
      stashCommitHash = await stash({
        fs,
        dir,
        gitdir,
        op: 'create',
        message: 'custom message',
      })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    expect(stashCommitHash).not.toBeNull()
    expect(typeof stashCommitHash).toBe('string')

    // Verify working directory is NOT modified
    const aContent = await fs.read(`${dir}/a.txt`)
    expect(aContent.toString()).toEqual(aOriginalContent)
    const bContent = await fs.read(`${dir}/b.js`)
    expect(bContent.toString()).toEqual(bOriginalContent)
    const mContent = await fs.read(`${dir}/m.xml`)
    expect(mContent.toString()).toEqual(mOriginalContent)

    // Verify status remains unchanged
    const aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('modified')
    const bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('modified')
    const mStatus = await status({ fs, dir, gitdir, filepath: 'm.xml' })
    expect(mStatus).toBe('*modified')

    // Verify stash ref is NOT created
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(0)
  })

  it('stash create with staged and unstaged changes on same file', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createThree')
    await addUserConfig(fs, dir, gitdir)

    const aStagedContent = 'staged changes - a'
    const aUnstagedContent = 'unstaged changes - a - again'

    await fs.write(`${dir}/a.txt`, aStagedContent)
    await add({ fs, dir, gitdir, filepath: ['a.txt'] })
    await fs.write(`${dir}/a.txt`, aUnstagedContent)

    const bOriginalContent = 'staged changes - b'
    await fs.write(`${dir}/b.js`, bOriginalContent)
    await add({ fs, dir, gitdir, filepath: ['b.js'] })

    let error = null
    let stashCommitHash = null
    try {
      stashCommitHash = await stash({ fs, dir, gitdir, op: 'create' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    expect(stashCommitHash).not.toBeNull()

    // Verify working directory is NOT modified
    const aContent = await fs.read(`${dir}/a.txt`)
    expect(aContent.toString()).toEqual(aUnstagedContent)
    const bContent = await fs.read(`${dir}/b.js`)
    expect(bContent.toString()).toEqual(bOriginalContent)

    // Verify status remains unchanged
    const aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('*modified')
    const bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('modified')
  })

  it('stash create with untracked files - no other changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createUntracked')

    const cContentBeforeStash = 'untracked file - c'
    const dContentBeforeStash = 'untracked file - d'

    // Create untracked files
    await fs.write(`${dir}/c.txt`, cContentBeforeStash)
    await fs.write(`${dir}/d.js`, dContentBeforeStash)

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'create' })
    } catch (e) {
      error = e // should come here since no changes to stash
    }

    expect(error).not.toBeNull()
    const cContentAfterStash = await fs.read(`${dir}/c.txt`)
    const dContentAfterStash = await fs.read(`${dir}/d.js`)

    expect(cContentAfterStash.toString()).toEqual(cContentBeforeStash)
    expect(dContentAfterStash.toString()).toEqual(dContentBeforeStash)
  })

  it('stash create with untracked files - with other changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash(
      'createUntrackedWithChanges'
    )

    await addUserConfig(fs, dir, gitdir)
    const aOriginalContent = 'staged changes - a'
    const bOriginalContent = 'staged changes - b'

    await fs.write(`${dir}/a.txt`, aOriginalContent)
    await fs.write(`${dir}/b.js`, bOriginalContent)
    await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })

    const cContentBeforeStash = 'untracked file - c'
    const dContentBeforeStash = 'console.log("untracked file - d")'

    // Create untracked files
    await fs.write(`${dir}/c.txt`, cContentBeforeStash)
    await fs.write(`${dir}/d.js`, dContentBeforeStash)

    let error = null
    let stashCommitHash = null
    try {
      stashCommitHash = await stash({ fs, dir, gitdir, op: 'create' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    expect(stashCommitHash).not.toBeNull()

    // Untracked files should remain unchanged
    const cContentAfterStash = await fs.read(`${dir}/c.txt`)
    const dContentAfterStash = await fs.read(`${dir}/d.js`)

    expect(cContentAfterStash.toString()).toEqual(cContentBeforeStash)
    expect(dContentAfterStash.toString()).toEqual(dContentBeforeStash)

    // Tracked files should remain in modified state
    const aContent = await fs.read(`${dir}/a.txt`)
    expect(aContent.toString()).toEqual(aOriginalContent)
    const bContent = await fs.read(`${dir}/b.js`)
    expect(bContent.toString()).toEqual(bOriginalContent)
  })

  it('stash create with deleted files', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createDeleted')
    await addUserConfig(fs, dir, gitdir)

    await fs.rm(`${dir}/a.txt`)
    await fs.rm(`${dir}/b.js`)

    let aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('*deleted')
    let bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('*deleted')

    let error = null
    let stashCommitHash = null
    try {
      stashCommitHash = await stash({ fs, dir, gitdir, op: 'create' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    expect(stashCommitHash).not.toBeNull()

    // Files should remain deleted in working directory
    aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('*deleted')
    bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('*deleted')

    // Verify stash ref is NOT created
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(0)
  })

  it('stash create with changes in nested folders', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createNested')
    await addUserConfig(fs, dir, gitdir)

    const cOriginalContent = 'staged changes - c'
    const dOriginalContent = 'staged changes - d'

    await fs.write(`${dir}/folder/c.txt`, cOriginalContent)
    await fs.write(`${dir}/folder/d.js`, dOriginalContent)
    await add({ fs, dir, gitdir, filepath: ['folder/c.txt', 'folder/d.js'] })

    let aStatus = await status({ fs, dir, gitdir, filepath: 'folder/c.txt' })
    expect(aStatus).toBe('added')
    let bStatus = await status({ fs, dir, gitdir, filepath: 'folder/d.js' })
    expect(bStatus).toBe('added')

    let error = null
    let stashCommitHash = null
    try {
      stashCommitHash = await stash({ fs, dir, gitdir, op: 'create' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    expect(stashCommitHash).not.toBeNull()

    // Verify files still exist in working directory
    const cContent = await fs.read(`${dir}/folder/c.txt`)
    expect(cContent.toString()).toEqual(cOriginalContent)
    const dContent = await fs.read(`${dir}/folder/d.js`)
    expect(dContent.toString()).toEqual(dOriginalContent)

    // Verify status remains unchanged
    aStatus = await status({ fs, dir, gitdir, filepath: 'folder/c.txt' })
    expect(aStatus).toBe('added')
    bStatus = await status({ fs, dir, gitdir, filepath: 'folder/d.js' })
    expect(bStatus).toBe('added')
  })

  it('stash create multiple times returns different hashes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createMultiple')
    await addUserConfig(fs, dir, gitdir)

    await fs.write(`${dir}/a.txt`, 'first change')
    await add({ fs, dir, gitdir, filepath: ['a.txt'] })

    const firstHash = await stash({
      fs,
      dir,
      gitdir,
      op: 'create',
      message: 'first',
    })

    await fs.write(`${dir}/a.txt`, 'second change')
    await add({ fs, dir, gitdir, filepath: ['a.txt'] })

    const secondHash = await stash({
      fs,
      dir,
      gitdir,
      op: 'create',
      message: 'second',
    })

    expect(firstHash).not.toBeNull()
    expect(secondHash).not.toBeNull()
    expect(firstHash).not.toEqual(secondHash)

    // Verify no stash refs were created
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(0)
  })

  it('stash create does not interfere with existing stash list', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createWithExisting')
    await addUserConfig(fs, dir, gitdir)

    // Create a regular stash first
    await fs.write(`${dir}/a.txt`, 'first stash change')
    await add({ fs, dir, gitdir, filepath: ['a.txt'] })
    await stash({ fs, dir, gitdir, op: 'push', message: 'regular stash' })

    let stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(1)

    // Now use stash create
    await fs.write(`${dir}/b.js`, 'create change')
    await add({ fs, dir, gitdir, filepath: ['b.js'] })
    const createHash = await stash({
      fs,
      dir,
      gitdir,
      op: 'create',
      message: 'create stash',
    })

    expect(createHash).not.toBeNull()

    // Verify stash list is unchanged
    stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(1)
    expect(stashList[0]).toContain('regular stash')
  })

  it('stash create with custom message', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('createMessage')
    await addUserConfig(fs, dir, gitdir)

    await fs.write(`${dir}/a.txt`, 'test content')
    await add({ fs, dir, gitdir, filepath: ['a.txt'] })

    const customMessage = 'my custom stash message'
    let stashCommitHash = null
    let error = null

    try {
      stashCommitHash = await stash({
        fs,
        dir,
        gitdir,
        op: 'create',
        message: customMessage,
      })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    expect(stashCommitHash).not.toBeNull()
    expect(typeof stashCommitHash).toBe('string')
    expect(stashCommitHash.length).toBe(40)

    // Read the commit to verify message format
    const commitObj = await readCommit({
      fs,
      dir,
      gitdir,
      oid: stashCommitHash,
    })
    expect(commitObj.commit.message).toContain(customMessage)
  })
})

describe('stash apply', () => {
  it('stash apply with staged changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applyOne')

    await stashChanges(fs, dir, gitdir, false, false) // no unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'apply' })
    } catch (e) {
      error = e
    }

    const aContent = await fs.read(`${dir}/a.txt`)
    expect(aContent.toString()).toEqual('staged changes - a') // make sure the staged changes are applied
    const bContent = await fs.read(`${dir}/b.js`)
    expect(bContent.toString()).toEqual('staged changes - b') // make sure the staged changes are applied

    expect(error).toBeNull()
    const aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('modified')
    const bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('modified')
  })

  it('stash apply with staged and unstaged changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applyTwo')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'apply' })
    } catch (e) {
      error = e
    }

    const aContent = await fs.read(`${dir}/a.txt`)
    expect(aContent.toString()).toEqual('staged changes - a') // make sure the staged changes are applied
    const bContent = await fs.read(`${dir}/b.js`)
    expect(bContent.toString()).toEqual('staged changes - b') // make sure the staged changes are applied
    const mContent = await fs.read(`${dir}/m.xml`)
    expect(mContent.toString()).toEqual('<unstaged>m</unstaged>') // make sure the unstaged changes are applied

    expect(error).toBeNull()
    const aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('modified')
    const bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('modified')
    const mStatus = await status({ fs, dir, gitdir, filepath: 'm.xml' })
    expect(mStatus).toBe('*modified') // m.xml is not staged
  })

  it('stash apply with staged and unstaged changes, include same file', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applyThree')

    await stashChanges(fs, dir, gitdir, true, true) // staged and non-unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'apply' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    const aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('*modified') // a.txt has both staged and unstaged changes

    const againContent = await fs.read(`${dir}/a.txt`)
    expect(againContent.toString()).toEqual('unstaged changes - a - again') // make sure the unstaged changes are applied

    const bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('modified')
    const mStatus = await status({ fs, dir, gitdir, filepath: 'm.xml' })
    expect(mStatus).toBe('*modified') // m.xml is not staged
  })

  it('stash apply with staged changes under two folders', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applyFour')
    await addUserConfig(fs, dir, gitdir)

    await fs.write(`${dir}/folder/c.txt`, 'staged changes - c')
    await fs.write(`${dir}/folder/d.js`, 'staged changes - d')

    await add({ fs, dir, gitdir, filepath: ['folder/c.txt', 'folder/d.js'] })
    let aStatus = await status({ fs, dir, gitdir, filepath: 'folder/c.txt' })
    expect(aStatus).toBe('added')
    let bStatus = await status({ fs, dir, gitdir, filepath: 'folder/d.js' })
    expect(bStatus).toBe('added')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'push' })
      aStatus = await status({
        fs,
        dir,
        gitdir,
        filepath: 'folder/c.txt',
      })
      expect(aStatus).toBe('absent')
      bStatus = await status({ fs, dir, gitdir, filepath: 'folder/d.js' })
      expect(bStatus).toBe('absent')

      await stash({ fs, dir, gitdir, op: 'apply' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    aStatus = await status({ fs, dir, gitdir, filepath: 'folder/c.txt' })
    expect(aStatus).toBe('added')
    bStatus = await status({ fs, dir, gitdir, filepath: 'folder/d.js' })
    expect(bStatus).toBe('added')
  })

  it('stash apply with deleted files', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applyFive')
    await addUserConfig(fs, dir, gitdir)

    await fs.rm(`${dir}/a.txt`)
    await fs.rm(`${dir}/b.js`)

    let aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('*deleted')
    let bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('*deleted')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'push' })

      aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
      expect(aStatus).toBe('unmodified')
      bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
      expect(bStatus).toBe('unmodified')

      await stash({ fs, dir, gitdir, op: 'apply' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('*deleted')
    bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('*deleted')
  })

  it('stash apply with deleted files and staged changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applySix')
    await addUserConfig(fs, dir, gitdir)

    await fs.rm(`${dir}/a.txt`)
    await fs.write(`${dir}/b.js`, 'staged changes - b')

    let aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('*deleted')
    let bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('*modified')

    await add({ fs, dir, gitdir, filepath: ['b.js'] })

    bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('modified')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'push' })

      aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
      expect(aStatus).toBe('unmodified')
      bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
      expect(bStatus).toBe('unmodified')

      await stash({ fs, dir, gitdir, op: 'apply' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    aStatus = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(aStatus).toBe('*deleted')
    bStatus = await status({ fs, dir, gitdir, filepath: 'b.js' })
    expect(bStatus).toBe('modified')
  })

  it('stash apply with delete folder', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applySeven')
    await addUserConfig(fs, dir, gitdir)

    await fs.mkdir(`${dir}/folder`)
    await fs.write(`${dir}/folder/e.js`, 'commited change - e')
    await add({ fs, dir, gitdir, filepath: ['folder', 'folder/e.js'] })
    await commit({
      fs,
      dir,
      gitdir,
      author: { name: 'author', email: 'author@test' },
      message: 'add folder',
    })

    // await fs.rmdir(`${dir}/folder`)
    await fs.rm(`${dir}/folder/e.js`)

    let aStatus = await status({ fs, dir, gitdir, filepath: 'folder/e.js' })
    expect(aStatus).toBe('*deleted')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'push' })

      aStatus = await status({ fs, dir, gitdir, filepath: 'folder/e.js' })
      expect(aStatus).toBe('unmodified')

      await stash({ fs, dir, gitdir, op: 'apply' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    aStatus = await status({ fs, dir, gitdir, filepath: 'folder/e.js' })
    expect(aStatus).toBe('*deleted')
  })

  it('stash apply with untracked files - with other staged and unstaged changes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applyUntracked')

    await addUserConfig(fs, dir, gitdir)
    await fs.write(`${dir}/a.txt`, 'staged changes - a')
    await fs.write(`${dir}/b.js`, 'unstaged changes - b')

    await add({ fs, dir, gitdir, filepath: ['a.txt'] }) // only staged a.txt

    // Create untracked files
    await fs.write(`${dir}/c.txt`, 'untracked file - c')
    await fs.write(`${dir}/d.js`, 'untracked file - d')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'push' })
      const cContentBeforeApply = await fs.read(`${dir}/c.txt`)
      const dContentBeforeStash = await fs.read(`${dir}/d.js`)

      await stash({ fs, dir, gitdir, op: 'apply' })

      const cContentAfterApply = await fs.read(`${dir}/c.txt`)
      const dContentAfterStash = await fs.read(`${dir}/d.js`)

      expect(cContentAfterApply.toString()).toEqual(
        cContentBeforeApply.toString()
      )
      expect(dContentAfterStash.toString()).toEqual(
        dContentBeforeStash.toString()
      )
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
  })

  it('stash apply with invalid ref idx', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applyInvalidRefIdx')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'apply', refIdx: 1 })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.caller).toEqual('git.stash')
    expect(error.code).toEqual(Errors.InvalidRefNameError.code)
  })

  it('stash apply with non-default ref idx', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('applyInvalidRefIdx')

    await stashChanges(fs, dir, gitdir, false, false, 'stash one') // no unstaged changes

    const aOriginalContent = 'stash two staged changes - aa'
    const bOriginalContent = 'console.log("stash two staged changes - bb")'
    await fs.write(`${dir}/a.txt`, aOriginalContent)
    await fs.write(`${dir}/b.js`, bOriginalContent)

    await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })
    await stash({ fs, dir, gitdir, op: 'push', message: 'stash two' })

    await stashChanges(fs, dir, gitdir, true, true, 'stash three')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'apply', refIdx: 1 })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    const aContent = await fs.read(`${dir}/a.txt`)
    expect(aContent.toString()).toEqual(aOriginalContent) // make sure the 2nd staged changes are applied
    const bContent = await fs.read(`${dir}/b.js`)
    expect(bContent.toString()).toEqual(bOriginalContent) // make sure the 2nd staged changes are applied
  })
})

describe('stash list', () => {
  it('stash list with no stash', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList).toEqual([])
  })

  it('stash list with 1 stash', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged 3 file changes

    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(1)
  })

  it('stash list with 2 stashes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes
    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes

    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(2)
  })

  it('stash list with default message', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')
    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes
    const defaultMsg = await stash({ fs, dir, gitdir, op: 'list' })
    expect(defaultMsg).toEqual([
      'stash@{0}: WIP on master: 3ca31f1 initial commit',
    ])
  })

  it('stash list with custom message', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    await addUserConfig(fs, dir, gitdir)

    await fs.write(`${dir}/a.txt`, 'staged changes - a')
    await fs.write(`${dir}/b.js`, 'staged changes - b')

    await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })

    await stash({ fs, dir, gitdir, op: 'push', message: 'test custom message' })
    const customMsg = await stash({ fs, dir, gitdir, op: 'list' })
    expect(customMsg).toEqual([
      'stash@{0}: test custom message: 3ca31f1 initial commit',
    ])
  })

  it('stash list with a commit message of more than one line', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('listMultiline')
    await addUserConfig(fs, dir, gitdir)
    await fs.write(`${dir}/a.txt`, 'committed changes - a')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    const oid = await commit({
      fs,
      dir,
      gitdir,
      message: 'title\n\nfirst line\nsecond line\n',
    })

    await fs.write(`${dir}/a.txt`, 'stashed changes - a')
    await stash({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'more stashed changes - a')
    await stash({ fs, dir, gitdir, message: 'two\nlines' })

    expect(await stash({ fs, dir, gitdir, op: 'list' })).toEqual([
      `stash@{0}: two lines: ${oid.slice(0, 7)} title`,
      `stash@{1}: WIP on master: ${oid.slice(0, 7)} title`,
    ])

    await stash({ fs, dir, gitdir, op: 'pop' })
    const aContent = await fs.read(`${dir}/a.txt`, 'utf8')
    expect(aContent).toEqual('more stashed changes - a')
    expect(await stash({ fs, dir, gitdir, op: 'list' })).toEqual([
      `stash@{0}: WIP on master: ${oid.slice(0, 7)} title`,
    ])
  })

  it('stash list skips lines that are not entries', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-stash')
    await addUserConfig(fs, dir, gitdir)
    await fs.write(`${dir}/a.txt`, 'stashed changes - a')
    await stash({ fs, dir, gitdir })
    // older versions also wrote the body of the commit message
    const logPath = `${gitdirsmfullpath}/logs/refs/stash`
    const log = await fs.read(logPath, 'utf8')
    await fs.write(logPath, `${log}\nbody of the commit message\n\n`)

    expect(await stash({ fs, dir, gitdir, op: 'list' })).toEqual([
      'stash@{0}: WIP on master: 3ca31f1 initial commit',
    ])
    await stash({ fs, dir, gitdir, op: 'pop' })
    const aContent = await fs.read(`${dir}/a.txt`, 'utf8')
    expect(aContent).toEqual('stashed changes - a')
  })

  it('writes a stash log that canonical git can read', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-stash')
    await addUserConfig(fs, dir, gitdir)
    const oids = []
    for (const message of ['one', 'two', 'three']) {
      await fs.write(`${dir}/a.txt`, `stashed changes - ${message}`)
      oids.push(await stash({ fs, dir, gitdir, message }))
    }
    const logPath = `${gitdirsmfullpath}/logs/refs/stash`
    const readLog = async () => {
      const log = await fs.read(logPath, 'utf8')
      expect(log.endsWith('\n')).toBe(true)
      return log
        .trimEnd()
        .split('\n')
        .map(line => line.replace(/ \d+ [+-]\d{4}\t.*/, ''))
    }
    const nullOid = '0'.repeat(40)

    // each entry starts with the oid of the entry before it
    expect(await readLog()).toEqual([
      `${nullOid} ${oids[0]} stash tester <test@stash.com>`,
      `${oids[0]} ${oids[1]} stash tester <test@stash.com>`,
      `${oids[1]} ${oids[2]} stash tester <test@stash.com>`,
    ])

    await stash({ fs, dir, gitdir, op: 'drop', refIdx: 1 })
    expect(await readLog()).toEqual([
      `${nullOid} ${oids[0]} stash tester <test@stash.com>`,
      `${oids[0]} ${oids[2]} stash tester <test@stash.com>`,
    ])
  })

  it('writes a stash log for a user name with special characters', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-stash')
    await addUserConfig(fs, dir, gitdir)
    const value = 'stash\ttester <2>'
    await setConfig({ fs, dir, gitdir, path: 'user.name', value })
    await fs.write(`${dir}/a.txt`, 'stashed changes - a')
    await stash({ fs, dir, gitdir })

    const log = await fs.read(`${gitdirsmfullpath}/logs/refs/stash`, 'utf8')
    expect(log).toContain(' stash tester 2 <test@stash.com> ')
    expect(await stash({ fs, dir, gitdir, op: 'list' })).toEqual([
      'stash@{0}: WIP on master: 3ca31f1 initial commit',
    ])
  })

  it('repairs the entries of older versions in the stash log', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-stash')
    await addUserConfig(fs, dir, gitdir)
    const nullOid = '0'.repeat(40)
    const head = '3ca31f1'.padEnd(40, '0')
    const logPath = `${gitdirsmfullpath}/logs/refs/stash`
    await fs.write(
      logPath,
      `${nullOid} ${head} stashtester test@stash.com 1700000000 +0000\tone\n\n`
    )
    await fs.write(`${dir}/a.txt`, 'stashed changes - a')
    const oid = await stash({ fs, dir, gitdir, message: 'two' })

    const log = await fs.read(logPath, 'utf8')
    expect(log.split('\n')[0]).toEqual(
      `${nullOid} ${head} stashtester <test@stash.com> 1700000000 +0000\tone`
    )
    expect(log.split('\n')[1].startsWith(`${head} ${oid} stash tester <`)).toBe(
      true
    )
  })
})

describe('stash drop', () => {
  it('stash drop with no stash', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('dropWithNoStash')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'drop' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
  })

  it('stash drop with stash', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'drop' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(0)
  })

  it('stash drop with invalid ref idx', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('dropInvalidRefIdx')

    await stashChanges(fs, dir, gitdir, false, false) // no unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'drop', refIdx: 1 })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.caller).toEqual('git.stash')
    expect(error.code).toEqual(Errors.InvalidRefNameError.code)
  })

  it('stash drop with non-default ref idx', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('dropValidRefIdx')

    await stashChanges(fs, dir, gitdir, false, false, 'stash one') // no unstaged changes

    await fs.write(`${dir}/a.txt`, 'stash two staged changes - a')
    await fs.write(`${dir}/b.js`, 'stash two staged changes - b')

    await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })
    await stash({ fs, dir, gitdir, op: 'push', message: 'stash two' })

    await stashChanges(fs, dir, gitdir, true, true, 'stash three')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'drop', refIdx: 1 })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()

    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList).toEqual([
      'stash@{0}: stash three: 3ca31f1 initial commit',
      'stash@{1}: stash one: 3ca31f1 initial commit',
    ])
  })
})

describe('stash clear', () => {
  it('stash clear with no stash', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'clear' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
  })

  it('stash clear with stash', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'clear' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(0)
  })

  it('stash clear with 2 stashes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('test-stash')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes
    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'clear' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(0)
  })
})

describe('stash pop', () => {
  it('stash pop with no stash', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('popOne')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'pop' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
  })

  it('stash pop with 1 stash', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('popTwo')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'pop' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(0)
  })

  it('stash pop with 2 stashes', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('popThree')

    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes
    await stashChanges(fs, dir, gitdir, true, false) // staged and non-unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'pop' })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()
    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList.length).toBe(1)
  })

  it('stash pop with invalid ref idx', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('popInvalidRefIdx')

    await stashChanges(fs, dir, gitdir, false, false) // no unstaged changes
    await stashChanges(fs, dir, gitdir, true, false) // plus unstaged changes

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'pop', refIdx: 2 })
    } catch (e) {
      error = e
    }

    expect(error).not.toBeNull()
    expect(error.caller).toEqual('git.stash')
    expect(error.code).toEqual(Errors.InvalidRefNameError.code)
  })

  it('stash pop with non-default ref idx', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('dropValidRefIdx')

    await stashChanges(fs, dir, gitdir, false, false, 'stash one') // no unstaged changes

    const aNewContent = 'stash two staged changes - aaa'
    const bNewContent = 'console.log("stash two staged changes - bbb")'

    await fs.write(`${dir}/a.txt`, aNewContent)
    await fs.write(`${dir}/b.js`, bNewContent)

    await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.js'] })
    await stash({ fs, dir, gitdir, op: 'push', message: 'stash two' })

    await stashChanges(fs, dir, gitdir, true, true, 'stash three')

    let error = null
    try {
      await stash({ fs, dir, gitdir, op: 'pop', refIdx: 1 })
    } catch (e) {
      error = e
    }

    expect(error).toBeNull()

    const stashList = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashList).toEqual([
      'stash@{0}: stash three: 3ca31f1 initial commit',
      'stash@{1}: stash one: 3ca31f1 initial commit',
    ])
    const aContent = await fs.read(`${dir}/a.txt`)
    expect(aContent.toString()).toEqual(aNewContent) // make sure the 2nd staged changes are applied
    const bContent = await fs.read(`${dir}/b.js`)
    expect(bContent.toString()).toEqual(bNewContent) // make sure the 2nd staged changes are applied
  })
})

describe('stash regression #2138', () => {
  it('should not lose stashes after stash pop followed by stash push', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('stashRegression')
    await addUserConfig(fs, dir, gitdir)

    // --- stash 1 ---
    await fs.write(dir + '/a.txt', 'change 1')
    await stash({ fs, dir, gitdir, message: 'stash 1', op: 'push' })
    // --- stash 2 ---
    await fs.write(dir + '/a.txt', 'change 2')
    await stash({ fs, dir, gitdir, message: 'stash 2', op: 'push' })

    let stashes = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashes.length).toBe(2)

    // Pop stash 2
    await stash({ fs, dir, gitdir, op: 'pop' })

    stashes = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashes.length).toBe(1)
    // Push stash 2 again
    await stash({ fs, dir, gitdir, message: 'stash 2', op: 'push' })

    stashes = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashes.length).toBe(2)
  })

  it('stash list order before and after stash drop', async () => {
    const { fs, dir, gitdir } = await makeFixtureStash('stashRegression')
    await addUserConfig(fs, dir, gitdir)

    // --- stash 1 ---
    await fs.write(dir + '/a.txt', 'change 1')
    await stash({ fs, dir, gitdir, message: 'stash 1', op: 'push' })
    // --- stash 2 ---
    await fs.write(dir + '/a.txt', 'change 2')
    await stash({ fs, dir, gitdir, message: 'stash 2', op: 'push' })

    // --- stash 3 ---
    await fs.write(dir + '/a.txt', 'change 3')
    await stash({ fs, dir, gitdir, message: 'stash 3', op: 'push' })

    let stashes = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashes).toEqual([
      'stash@{0}: stash 3: 3ca31f1 initial commit',
      'stash@{1}: stash 2: 3ca31f1 initial commit',
      'stash@{2}: stash 1: 3ca31f1 initial commit',
    ])

    // drop stash 3
    await stash({ fs, dir, gitdir, op: 'drop' })

    stashes = await stash({ fs, dir, gitdir, op: 'list' })
    expect(stashes).toEqual([
      'stash@{0}: stash 2: 3ca31f1 initial commit',
      'stash@{1}: stash 1: 3ca31f1 initial commit',
    ])
  })
})
