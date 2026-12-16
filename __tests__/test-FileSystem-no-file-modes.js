/* eslint-env node, browser, jasmine */
import {
  STAGE,
  WORKDIR,
  add,
  branch,
  checkout,
  commit,
  init,
  merge,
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
import { GitIndexManager } from 'isomorphic-git/internal-apis'

import { makeFixture } from './__helpers__/FixtureFS.js'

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

// Run `callback` on the index of the repository.
async function withIndex(repo, callback) {
  const { fs, gitdir } = repo
  return GitIndexManager.acquire({ fs, gitdir, cache: {} }, callback)
}

// Replace the staged `filepath` with the sides of a conflict. `modes` gives the
// mode of each side: stage 1 is the base, 2 is our side, 3 is their side.
async function stageConflict(repo, filepath, modes) {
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
  const sides = []
  for (const [stage, mode] of Object.entries(modes)) {
    const blob = Buffer.from(`side ${stage}\n`)
    sides.push({
      stage: Number(stage),
      mode,
      oid: await writeBlob({ ...repo, blob }),
    })
  }
  await withIndex(repo, index => {
    index.delete({ filepath })
    for (const { stage, mode, oid } of sides) {
      index.insert({ filepath, stats: { ...zeroStats, mode }, oid, stage })
    }
  })
}

// A repository whose only commit holds `run.sh` as an executable file.
async function makeRepo({ reportsModes = false } = {}) {
  const fixture = await makeFixture('test-FileSystem-no-file-modes')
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
    const modes = { 1: 0o100644, 2: 0o100755, 3: 0o100644 }
    await stageConflict(repo, 'run.sh', modes)
    await repo.fs.write(`${repo.dir}/run.sh`, 'resolved\n')
    // Test
    await add({ ...repo, filepath: 'run.sh' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
  })

  it('add keeps the mode of the base when a conflict has no side of ours', async () => {
    // Setup
    const repo = await makeRepo()
    await stageConflict(repo, 'run.sh', { 1: 0o100755, 3: 0o100644 })
    await repo.fs.write(`${repo.dir}/run.sh`, 'resolved\n')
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

  it('checkout records a symbolic link of the commit it checks out', async () => {
    // Setup: `main` holds run.sh as 100755, `link` as a symbolic link.
    const repo = await makeRepo()
    try {
      await repo.fs.writelink(`${repo.dir}/probe`, Buffer.from('run.sh'))
    } catch (e) {
      // Windows refuses symlinks without Developer Mode or admin rights.
      return
    }
    await branch({ ...repo, ref: 'link', checkout: true })
    const oid = await writeBlob({ ...repo, blob: Buffer.from('target') })
    await updateIndex({ ...repo, filepath: 'run.sh', oid, mode: 0o120000 })
    await commit({ ...repo, author, message: 'symbolic link' })
    // Test
    for (const nonBlocking of [false, true]) {
      await checkout({ ...repo, ref: 'main', force: true, nonBlocking })
      expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
      await checkout({ ...repo, ref: 'link', force: true, nonBlocking })
      expect(await stagedMode(repo, 'run.sh')).toBe(0o120000)
    }
  })

  it('stash apply keeps the mode of a staged executable file', async () => {
    // Setup
    const repo = await makeRepo()
    await setConfig({ ...repo, path: 'user.name', value: author.name })
    await repo.fs.write(`${repo.dir}/run.sh`, 'echo 2\n')
    await add({ ...repo, filepath: 'run.sh' })
    await stash({ ...repo, op: 'push' })
    // Test
    await stash({ ...repo, op: 'apply' })
    expect(await statusMatrix(repo)).toEqual([['run.sh', 1, 2, 2]])
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100755)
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

  it.each([false, true])(
    'walk preserves the assume-valid flag when the oid is requested after the walk: %s',
    async afterWalk => {
      const repo = await makeRepo()
      const filepath = 'run.sh'
      await withIndex(repo, index => {
        index.entriesMap.get(filepath).flags.assumeValid = true
        index._dirty = true
      })
      const { countingFs, counts } = countReadsAndIndexWrites(repo.fs, filepath)

      const [entry] = await walk({
        ...repo,
        fs: countingFs,
        trees: [WORKDIR()],
        map: async (path, [workdir]) => {
          if (path !== filepath || !workdir) return
          if (!afterWalk) await workdir.oid()
          return workdir
        },
      })
      expect(counts.indexWrites).toBe(afterWalk ? 0 : 1)
      await entry.oid()
      expect(counts.indexWrites).toBe(1)
      expect(
        await withIndex(
          repo,
          index => index.entriesMap.get(filepath).flags.assumeValid
        )
      ).toBe(true)
    }
  )

  it('statusMatrix leaves a conflict unresolved', async () => {
    // Setup: the working file is the base of the conflict.
    const repo = await makeRepo()
    await setConfig({ ...repo, path: 'core.filemode', value: true })
    const modes = { 1: 0o100755, 2: 0o100755, 3: 0o100755 }
    await stageConflict(repo, 'run.sh', modes)
    await repo.fs.write(`${repo.dir}/run.sh`, 'side 1\n')
    // Test
    await statusMatrix(repo)
    const unmergedPaths = await withIndex(repo, index => index.unmergedPaths)
    expect(unmergedPaths).toEqual(['run.sh'])
  })

  it('status leaves the index unchanged when the worktree matches a conflict stage', async () => {
    const repo = await makeRepo()
    const filepath = 'run.sh'
    await stageConflict(repo, filepath, {
      1: 0o100755,
      2: 0o100755,
      3: 0o100755,
    })
    await repo.fs.write(`${repo.dir}/${filepath}`, 'side 1\n')
    const indexPath = `${repo.gitdir}/index`
    const before = await repo.fs.read(indexPath)

    await status({ ...repo, filepath })

    expect(await repo.fs.read(indexPath)).toEqual(before)
  })

  it('status refreshes an unchanged symbolic link without changing its mode or assume-valid flag', async () => {
    const repo = await makeRepo()
    const filepath = 'link'
    const target = Buffer.from('run.sh')
    try {
      await repo.fs.writelink(`${repo.dir}/${filepath}`, target)
    } catch (error) {
      // Windows can deny symlink creation without Developer Mode.
      if (error.code === 'EPERM' || error.code === 'ENOSYS') return
      throw error
    }
    const oid = await writeBlob({ ...repo, blob: target })
    await updateIndex({ ...repo, filepath, oid, mode: 0o120000, add: true })
    await commit({ ...repo, author, message: 'symbolic link' })
    await withIndex(repo, index => {
      index.entriesMap.get(filepath).flags.assumeValid = true
      index._dirty = true
    })
    const assumeValid = () =>
      withIndex(repo, index => index.entriesMap.get(filepath).flags.assumeValid)
    const { countingFs, counts } = countReadsAndIndexWrites(repo.fs, filepath)
    const statusArgs = { ...repo, fs: countingFs, filepath }

    expect(await status(statusArgs)).toBe('unmodified')
    expect(await stagedMode(repo, filepath)).toBe(0o120000)
    expect(await assumeValid()).toBe(true)
    expect(await status(statusArgs)).toBe('unmodified')
    expect(counts).toEqual({ reads: 0, indexWrites: 1 })

    await updateIndex({ ...repo, filepath, oid, mode: 0o120000 })
    expect(await assumeValid()).toBe(false)
  })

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

  for (const theirMode of [0o100755, 0o100644]) {
    it(`merge stages the mode of the merged file (${theirMode.toString(8)})`, async () => {
      // Setup: both sides change run.sh, and `theirs` decides its mode.
      const repo = await makeRepo({ reportsModes: true })
      const { fs, dir } = repo
      await fs.write(`${dir}/run.sh`, 'echo 1\necho 2\necho 3\n')
      await stageWithMode(repo, 'run.sh', 0o100755)
      await commit({ ...repo, author, message: 'base' })
      await branch({ ...repo, ref: 'theirs', checkout: true })
      await fs.write(`${dir}/run.sh`, 'echo 1\necho 2\necho theirs\n')
      await stageWithMode(repo, 'run.sh', theirMode)
      await commit({ ...repo, author, message: 'theirs' })
      await checkout({ ...repo, ref: 'main', force: true })
      await fs.write(`${dir}/run.sh`, 'echo ours\necho 2\necho 3\n')
      await stageWithMode(repo, 'run.sh', 0o100755)
      await commit({ ...repo, author, message: 'ours' })
      // Test
      await merge({
        ...repo,
        ours: 'main',
        theirs: 'theirs',
        abortOnConflict: false,
        author,
      })
      expect(await stagedMode(repo, 'run.sh')).toBe(theirMode)
    })
  }

  it('stash apply stages a regular file when the working file is missing', async () => {
    // Setup
    const repo = await makeRepo({ reportsModes: true })
    await setConfig({ ...repo, path: 'user.name', value: author.name })
    await repo.fs.write(`${repo.dir}/run.sh`, 'echo 2\n')
    await stageWithMode(repo, 'run.sh', 0o100644)
    await stash({ ...repo, op: 'push' })
    await repo.fs.rm(`${repo.dir}/run.sh`)
    // Test
    await stash({ ...repo, op: 'apply' })
    expect(await stagedMode(repo, 'run.sh')).toBe(0o100644)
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
