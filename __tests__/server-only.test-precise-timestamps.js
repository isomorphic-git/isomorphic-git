/* eslint-env node, jest */
import { execFileSync } from 'child_process'
import fs from 'fs'
import { tmpdir } from 'os'
import { join, normalize } from 'path'
import { fileURLToPath } from 'url'

import { statusMatrix } from '../index.cjs'
import { withPreciseTimestamps } from '../src/utils/withPreciseTimestamps.node.js'

it('reads exact timestamps through the native Node filesystem', async () => {
  const lstat = withPreciseTimestamps(fs.promises.lstat, fs.promises.lstat)
  const filename = fileURLToPath(import.meta.url)
  const precise = await fs.promises.lstat(filename, {
    bigint: true,
  })
  const stats = await lstat(filename)
  const ns = 1000000000n
  expect(BigInt(stats.mtimeSeconds) * ns + BigInt(stats.mtimeNanoseconds)).toBe(
    precise.mtimeNs
  )
  expect(BigInt(stats.ctimeSeconds) * ns + BigInt(stats.ctimeNanoseconds)).toBe(
    precise.ctimeNs
  )
  expect(stats.isFile()).toBe(true)
  expect(stats.size).toBe(Number(precise.size))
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
