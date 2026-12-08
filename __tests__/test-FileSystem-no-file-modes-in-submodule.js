/* eslint-env node, browser, jasmine */
import {
  STAGE,
  add,
  branch,
  checkout,
  commit,
  init,
  remove,
  resetIndex,
  setConfig,
  stash,
  status,
  statusMatrix,
  updateIndex,
  walk,
  writeBlob,
} from 'isomorphic-git'
import { GitIndexManager, discoverGitdir } from 'isomorphic-git/internal-apis'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

const author = {
  name: 'Mr. Test',
  email: 'mrtest@example.com',
  timestamp: 1262356920,
  timezoneOffset: -0,
}

const posix = p => p.replace(/\\/g, '/')

// A file system that cannot tell a file's mode, for example one built on the
// browser's File System Access API: `lstat` reports mode 0.
function withoutFileModes(fs) {
  const fsWithoutModes = Object.create(fs)
  fsWithoutModes.lstat = async filepath => {
    const stats = await fs.lstat(filepath)
    if (!stats) return stats
    const { ctimeMs, mtimeMs, dev, ino, uid, gid, size } = stats
    const [isFile, isDirectory, isSymbolicLink] = [
      stats.isFile(),
      stats.isDirectory(),
      stats.isSymbolicLink(),
    ]
    return {
      ctimeMs,
      mtimeMs,
      dev,
      ino,
      uid,
      gid,
      size,
      mode: 0,
      isFile: () => isFile,
      isDirectory: () => isDirectory,
      isSymbolicLink: () => isSymbolicLink,
    }
  }
  return fsWithoutModes
}

// Count the reads of `filepath` and the writes of the index.
function countReadsAndIndexWrites(fs, filepath) {
  const countingFs = Object.create(fs)
  const counts = { reads: 0, indexWrites: 0 }
  countingFs.read = async (path, ...args) => {
    if (posix(path).endsWith(`/${filepath}`)) counts.reads++
    return fs.read(path, ...args)
  }
  countingFs.write = async (path, ...args) => {
    if (posix(path).endsWith('/index')) counts.indexWrites++
    return fs.write(path, ...args)
  }
  return { countingFs, counts }
}

async function stagedMode({ fs, dir, gitdir }, filepath) {
  const [mode] = await walk({
    fs,
    dir,
    gitdir,
    trees: [STAGE()],
    map: async (path, [entry]) =>
      entry && path === filepath ? entry.mode() : undefined,
  })
  return mode
}

// Stage `filepath` with `mode`, whatever the file system says about the file.
async function stageWithMode({ fs, dir, gitdir }, filepath, mode) {
  const blob = await fs.read(`${dir}/${filepath}`)
  const oid = await writeBlob({ fs, dir, gitdir, blob })
  await updateIndex({ fs, dir, gitdir, filepath, oid, mode, add: true })
  return oid
}

// A repository whose only commit holds `run.sh` as an executable file.
async function makeRepo({ reportsModes = false } = {}) {
  const fixture = await makeFixtureAsSubmodule('test-FileSystem-no-file-modes')
  const fs = reportsModes ? fixture.fs : withoutFileModes(fixture.fs)
  const repo = { fs, dir: fixture.dir, gitdir: fixture.gitdir }
  await init({ ...repo, defaultBranch: 'main' })
  await fs.write(`${repo.dir}/run.sh`, 'echo 1\n')
  await stageWithMode(repo, 'run.sh', 0o100755)
  await commit({ ...repo, author, message: 'executable' })
  return repo
}

describe('a file system that reports no file modes', () => {
  it('add keeps the mode of a staged executable file', async () => {
    // Setup
    const repo = await makeRepo()
    await repo.fs.write(`${repo.dir}/run.sh`, 'echo 2\n')
    // Test
    await add({ ...repo, filepath: 'run.sh' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
  })

  it('add stages a new file as a regular file', async () => {
    // Setup
    const repo = await makeRepo()
    await repo.fs.write(`${repo.dir}/new.sh`, 'echo new\n')
    // Test
    await add({ ...repo, filepath: 'new.sh' })
    expect(await stagedMode(repo, 'new.sh')).toBe(0o100644)
  })

  it('add keeps the mode of our side when it resolves a conflict', async () => {
    // Setup
    const repo = await makeRepo()
    const { fs } = repo
    const gitdir = await discoverGitdir({ fsp: fs, dotgit: repo.gitdir })
    const zeroStats = {
      ctimeSeconds: 0,
      ctimeNanoseconds: 0,
      mtimeSeconds: 0,
      mtimeNanoseconds: 0,
      dev: 0,
      ino: 0,
      uid: 0,
      gid: 0,
      size: 0,
    }
    const writeText = text => writeBlob({ ...repo, blob: Buffer.from(text) })
    const stages = [
      [1, 0o100644, await writeText('base\n')],
      [2, 0o100755, await writeText('ours\n')],
      [3, 0o100644, await writeText('theirs\n')],
    ]
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, index => {
      index.delete({ filepath: 'run.sh' })
      for (const [stage, mode, oid] of stages) {
        index.insert({
          filepath: 'run.sh',
          stats: { ...zeroStats, mode },
          oid,
          stage,
        })
      }
    })
    await fs.write(`${repo.dir}/run.sh`, 'resolved\n')
    // Test
    await add({ ...repo, filepath: 'run.sh' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
  })

  it('resetIndex keeps the mode the commit records', async () => {
    // Setup
    const repo = await makeRepo()
    await repo.fs.write(`${repo.dir}/run.sh`, 'echo 2\n')
    await add({ ...repo, filepath: 'run.sh' })
    // Test
    await resetIndex({ ...repo, filepath: 'run.sh' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
    // The same when the working file is the committed one...
    await repo.fs.write(`${repo.dir}/run.sh`, 'echo 1\n')
    await resetIndex({ ...repo, filepath: 'run.sh' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
    // ... and when a staged removal is taken back.
    await remove({ ...repo, filepath: 'run.sh' })
    await resetIndex({ ...repo, filepath: 'run.sh' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
  })

  it('checkout records the mode of the commit it checks out', async () => {
    // Setup: `main` holds run.sh as 100755, `plain` as 100644.
    const repo = await makeRepo()
    await branch({ ...repo, ref: 'plain', checkout: true })
    await stageWithMode(repo, 'run.sh', 0o100644)
    await commit({ ...repo, author, message: 'regular' })
    // Test
    for (const nonBlocking of [false, true]) {
      await checkout({ ...repo, ref: 'main', nonBlocking })
      expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
      await checkout({ ...repo, ref: 'plain', nonBlocking })
      expect(await stagedMode(repo, 'run.sh')).toBe(0o100644)
    }
  })

  it('stash apply stages the mode that was stashed', async () => {
    // Setup: run.sh is committed as executable and staged as a regular file.
    const repo = await makeRepo()
    await setConfig({ ...repo, path: 'user.name', value: author.name })
    await repo.fs.write(`${repo.dir}/run.sh`, 'echo 2\n')
    await stageWithMode(repo, 'run.sh', 0o100644)
    await stash({ ...repo, op: 'push' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
    // Test
    await stash({ ...repo, op: 'apply' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100644)
  })

  for (const filemode of [undefined, true]) {
    it(`statusMatrix reads an unchanged executable file once (core.filemode ${filemode})`, async () => {
      // Setup
      const repo = await makeRepo()
      await setConfig({ ...repo, path: 'core.filemode', value: filemode })
      const { countingFs, counts } = countReadsAndIndexWrites(repo.fs, 'run.sh')
      const unmodified = [['run.sh', 1, 1, 1]]
      // Test: the first walk refreshes the stats of the index entry.
      expect(await statusMatrix({ ...repo, fs: countingFs })).toEqual(
        unmodified
      )
      expect(counts).toEqual({ reads: 1, indexWrites: 1 })
      expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
      // The next one has nothing to read or to write.
      expect(await statusMatrix({ ...repo, fs: countingFs })).toEqual(
        unmodified
      )
      expect(counts).toEqual({ reads: 1, indexWrites: 1 })
    })
  }

  it('status reads an unchanged executable file once', async () => {
    // Setup
    const repo = await makeRepo()
    const { countingFs, counts } = countReadsAndIndexWrites(repo.fs, 'run.sh')
    const statusArgs = { ...repo, fs: countingFs, filepath: 'run.sh' }
    // Test: the first call refreshes the stats of the index entry.
    expect(await status(statusArgs)).toBe('unmodified')
    expect(counts).toEqual({ reads: 1, indexWrites: 1 })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
    // The next one has nothing to read or to write.
    expect(await status(statusArgs)).toBe('unmodified')
    expect(counts).toEqual({ reads: 1, indexWrites: 1 })
  })
})

describe('a file system that reports file modes', () => {
  it('statusMatrix keeps the staged mode when core.filemode is false', async () => {
    // Setup: run.sh is staged as executable, the file on disk is not.
    const repo = await makeRepo({ reportsModes: true })
    await setConfig({ ...repo, path: 'core.filemode', value: false })
    // Test: the walk refreshes the stats of the index entry.
    expect(await statusMatrix(repo)).toEqual([['run.sh', 1, 1, 1]])
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
  })

  it('resetIndex keeps the mode the commit records', async () => {
    // Setup
    const repo = await makeRepo({ reportsModes: true })
    await repo.fs.write(`${repo.dir}/run.sh`, 'echo 2\n')
    await add({ ...repo, filepath: 'run.sh' })
    // Test
    await resetIndex({ ...repo, filepath: 'run.sh' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
    // The same when the working file is the committed one, but not executable.
    await repo.fs.write(`${repo.dir}/run.sh`, 'echo 1\n')
    await resetIndex({ ...repo, filepath: 'run.sh' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
  })

  it('updateIndex stages a regular file when no mode is given', async () => {
    // Setup
    const repo = await makeRepo({ reportsModes: true })
    const oid = await writeBlob({ ...repo, blob: Buffer.from('echo 2\n') })
    // Test
    await updateIndex({ ...repo, filepath: 'run.sh', oid })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100644)
  })
})
