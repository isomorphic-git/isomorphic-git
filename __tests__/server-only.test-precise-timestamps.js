/* eslint-env node, jest */
import { execFileSync } from 'child_process'
import fs from 'fs'
import { tmpdir } from 'os'
import { join, normalize } from 'path'

import { add, commit, init, status, statusMatrix } from '../index.cjs'
import { withPreciseTimestamps } from '../src/utils/withPreciseTimestamps.node.js'

it('preserves Node Stats and reads exact timestamps', async () => {
  const dir = await fs.promises.mkdtemp(join(tmpdir(), 'git-node-stats-'))
  const filename = join(dir, 'file.txt')
  const lstat = withPreciseTimestamps(fs.promises.lstat, fs.promises.lstat)
  const ns = 1000000000n

  try {
    await fs.promises.writeFile(filename, 'Hi')
    await fs.promises.utimes(filename, 1760000000, 1760000000.12375)
    const native = await fs.promises.lstat(filename)
    const precise = await fs.promises.lstat(filename, { bigint: true })
    const stats = await lstat(filename)

    expect(
      BigInt(stats.mtimeSeconds) * ns + BigInt(stats.mtimeNanoseconds)
    ).toBe(precise.mtimeNs)
    expect(
      BigInt(stats.ctimeSeconds) * ns + BigInt(stats.ctimeNanoseconds)
    ).toBe(precise.ctimeNs)
    expect(stats.isFile()).toBe(true)
    expect(stats.size).toBe(native.size)
    expect(stats.mtimeMs).toBe(native.mtimeMs)
    expect(stats.mtime).toEqual(native.mtime)
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
})

it('preserves a custom filesystem adapter', () => {
  const lstat = () => Promise.resolve({ mtimeMs: 1100, ctimeMs: 1100 })
  expect(withPreciseTimestamps(lstat, lstat)).toBe(lstat)
})

it('reuses a native Git index and detects a same-size CRLF edit with unchanged mtime', async () => {
  const dir = await fs.promises.mkdtemp(join(tmpdir(), 'git-precise-stats-'))
  const files = Array.from({ length: 8 }, (_, i) => `file-${i}.txt`)
  const worktreePaths = new Set(files.map(file => join(dir, file)))
  const nativeGit = (...args) =>
    execFileSync('git', [
      '-C',
      dir,
      '-c',
      `core.hooksPath=${join(dir, 'no-hooks')}`,
      '-c',
      'commit.gpgsign=false',
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      ...args,
    ])

  async function inspect(lstat) {
    let worktreeReads = 0
    const client = {
      ...fs.promises,
      lstat,
      async readFile(filepath, options) {
        if (
          typeof filepath === 'string' &&
          worktreePaths.has(normalize(filepath))
        ) {
          worktreeReads++
        }
        return fs.promises.readFile(filepath, options)
      },
    }
    const rows = await statusMatrix({ fs: client, dir, refresh: false })
    return { rows, worktreeReads }
  }

  try {
    nativeGit('init', '-q')
    nativeGit('config', 'core.autocrlf', 'true')
    const seconds = 1760000000
    const mtime = seconds + 0.123456
    for (const filepath of worktreePaths) {
      await fs.promises.writeFile(filepath, 'Hi\r\n')
      await fs.promises.utimes(filepath, seconds, mtime)
    }
    nativeGit('add', '--', ...files)
    nativeGit('commit', '-qm', 'Fixture')

    // A custom lstat keeps the legacy number-based timestamps in the same build.
    const legacy = await inspect(filepath => fs.promises.lstat(filepath))
    const precise = await inspect(fs.promises.lstat)
    const cleanRows = files.map(file => [file, 1, 1, 1])
    expect(legacy.rows).toEqual(cleanRows)
    expect(precise.rows).toEqual(cleanRows)

    const editedPath = join(dir, files[0])
    const originalStats = await fs.promises.lstat(editedPath, { bigint: true })
    await fs.promises.writeFile(editedPath, 'Ho\r\n')
    await fs.promises.utimes(editedPath, seconds, mtime)
    const editedStats = await fs.promises.lstat(editedPath, { bigint: true })
    expect(editedStats.size).toBe(originalStats.size)
    expect(editedStats.mtimeNs).toBe(originalStats.mtimeNs)
    expect(editedStats.ctimeNs).not.toBe(originalStats.ctimeNs)
    const edited = await inspect(fs.promises.lstat)
    expect(edited.rows).toEqual([[files[0], 1, 2, 1], ...cleanRows.slice(1)])
    expect(edited.worktreeReads).toBeGreaterThan(0)

    // Git for Windows and Node may supply different definitions of ctime.
    if (process.platform !== 'win32') {
      expect({
        cleanWithLegacyTimestamps: legacy.worktreeReads,
        cleanWithPreciseTimestamps: precise.worktreeReads,
        afterEditWithPreciseTimestamps: edited.worktreeReads,
      }).toEqual({
        cleanWithLegacyTimestamps: files.length,
        cleanWithPreciseTimestamps: 0,
        afterEditWithPreciseTimestamps: 1,
      })
    }
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
})

it('checks content when matching file stats are as new as the index', async () => {
  const dir = await fs.promises.mkdtemp(join(tmpdir(), 'git-racy-status-'))
  const filepath = 'file.txt'
  const worktreePath = join(dir, filepath)
  const indexPath = join(dir, '.git', 'index')
  const seconds = 1760000000
  let indexNanoseconds = 124
  let worktreeReads = 0
  const client = {
    ...fs.promises,
    async lstat(path) {
      const stats = await fs.promises.lstat(path)
      const filename = normalize(path)
      if (filename === worktreePath) {
        return Object.assign(stats, {
          mtimeSeconds: seconds,
          mtimeNanoseconds: 123,
          ctimeSeconds: seconds,
          ctimeNanoseconds: 123,
        })
      }
      if (filename === indexPath) {
        return Object.assign(stats, {
          mtimeSeconds: seconds,
          mtimeNanoseconds: indexNanoseconds,
        })
      }
      return stats
    },
    async readFile(path, options) {
      if (typeof path === 'string' && normalize(path) === worktreePath) {
        worktreeReads++
      }
      return fs.promises.readFile(path, options)
    },
  }

  try {
    await init({ fs: client, dir })
    await fs.promises.writeFile(worktreePath, 'Hi')
    await add({ fs: client, dir, filepath })
    await commit({
      fs: client,
      dir,
      author: { name: 'Test', email: 'test@example.com' },
      message: 'Fixture',
    })

    const options = { fs: client, dir }
    worktreeReads = 0
    expect(await status({ ...options, filepath })).toBe('unmodified')
    expect(await statusMatrix(options)).toEqual([[filepath, 1, 1, 1]])
    expect(worktreeReads).toBe(0)

    // Hashing a clean, racy entry must not advance the index timestamp.
    indexNanoseconds = 123
    await fs.promises.utimes(indexPath, seconds, seconds)
    const indexBefore = await fs.promises.lstat(indexPath, { bigint: true })
    expect(await status({ ...options, filepath })).toBe('unmodified')
    expect(await statusMatrix(options)).toEqual([[filepath, 1, 1, 1]])
    expect(worktreeReads).toBe(2)
    const indexAfter = await fs.promises.lstat(indexPath, { bigint: true })
    expect(indexAfter.mtimeNs).toBe(indexBefore.mtimeNs)

    // Model an edit on a filesystem whose stat timestamps did not advance.
    await fs.promises.writeFile(worktreePath, 'Ho')
    for (const nanoseconds of [123, 122]) {
      indexNanoseconds = nanoseconds
      expect(await status({ ...options, filepath })).toBe('*modified')
      expect(await statusMatrix(options)).toEqual([[filepath, 1, 2, 1]])
    }
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
})

it('hashes symlink text when the symlink timestamp matches the index', async () => {
  const dir = await fs.promises.mkdtemp(join(tmpdir(), 'git-racy-symlink-'))
  const filepath = 'link'
  const linkPath = join(dir, filepath)
  const indexPath = join(dir, '.git', 'index')
  const target = 'target.txt'
  const client = {
    ...fs.promises,
    async lstat(path) {
      const stats = await fs.promises.lstat(path)
      const filename = normalize(path)
      if (filename === linkPath || filename === indexPath) {
        return Object.assign(stats, {
          mtimeSeconds: 1760000000,
          mtimeNanoseconds: 123,
        })
      }
      return stats
    },
  }

  try {
    await init({ fs: client, dir })
    await fs.promises.symlink(target, linkPath, 'file')
    await add({ fs: client, dir, filepath })
    await commit({
      fs: client,
      dir,
      author: { name: 'Test', email: 'test@example.com' },
      message: 'Fixture',
    })

    expect(await status({ fs: client, dir, filepath })).toBe('unmodified')
    await fs.promises.writeFile(join(dir, target), 'Target contents')
    expect(await status({ fs: client, dir, filepath })).toBe('unmodified')
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
})

it.each([
  ['an existing', true],
  ['a dangling', false],
])(
  'recognizes %s symlink whose file mode is unavailable',
  async (_, targetExists) => {
    const dir = await fs.promises.mkdtemp(
      join(tmpdir(), 'git-racy-modeless-link-')
    )
    const filepath = 'link'
    const linkPath = join(dir, filepath)
    const indexPath = join(dir, '.git', 'index')
    const target = 'target.txt'
    let reportMode = true
    const client = {
      ...fs.promises,
      async lstat(path) {
        const stats = await fs.promises.lstat(path)
        const filename = normalize(path)
        if (filename === linkPath) {
          const isSymbolicLink = stats.isSymbolicLink()
          return Object.assign(stats, {
            mode: reportMode ? stats.mode : 0,
            isSymbolicLink: () => isSymbolicLink,
            mtimeSeconds: 1760000000,
            mtimeNanoseconds: 123,
          })
        }
        if (filename === indexPath) {
          return Object.assign(stats, {
            mtimeSeconds: 1760000000,
            mtimeNanoseconds: 122,
          })
        }
        return stats
      },
    }

    try {
      await init({ fs: client, dir })
      if (targetExists) {
        await fs.promises.writeFile(
          join(dir, target),
          'Different target contents'
        )
      }
      await fs.promises.symlink(target, linkPath, 'file')
      await add({ fs: client, dir, filepath })
      await commit({
        fs: client,
        dir,
        author: { name: 'Test', email: 'test@example.com' },
        message: 'Fixture',
      })

      reportMode = false
      const options = { fs: client, dir, refresh: false }
      expect(await status({ ...options, filepath })).toBe('unmodified')
      expect(await statusMatrix({ ...options, filepaths: [filepath] })).toEqual(
        [[filepath, 1, 1, 1]]
      )
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  }
)
