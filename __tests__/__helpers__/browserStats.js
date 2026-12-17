import { GitIndex, discoverGitdir } from 'isomorphic-git/internal-apis'

/**
 * Rewrite the stats of every index entry the way native git records them: a
 * ctime that differs from the mtime, nanoseconds within the millisecond and,
 * except for Git for Windows, an inode, an owner and a group.
 *
 * @param {any} fs - The fixture's FileSystem, as returned by makeFixture.
 * @param {string} dir
 * @param {string} gitdir
 * @param {boolean} [windows] - As Git for Windows does: inode, owner and group 0.
 */
export async function writeNativeIndex(fs, dir, gitdir, windows = false) {
  const indexPath = `${await discoverGitdir({ fsp: fs, dotgit: gitdir })}/index`
  const index = await GitIndex.from(await fs.read(indexPath))
  for (const [i, entry] of index.entries.entries()) {
    const stats = await fs.lstat(`${dir}/${entry.path}`)
    const ms = Math.floor(stats.mtimeMs)
    entry.mtimeSeconds = Math.floor(ms / 1000)
    entry.mtimeNanoseconds = (ms % 1000) * 1000000 + 123400
    entry.ctimeSeconds = entry.mtimeSeconds
    entry.ctimeNanoseconds = entry.mtimeNanoseconds + 1000
    entry.ino = windows ? 0 : 1000 + i
    entry.uid = windows ? 0 : 501
    entry.gid = windows ? 0 : 20
  }
  await fs.write(indexPath, await index.toObject())
}

/**
 * Make `fs.lstat` report stats the way browser file systems (the File System
 * Access API, for example) do: no inode, owner or group (all 0), a ctime equal
 * to the mtime, and the mtime in whole milliseconds.
 *
 * @param {any} fs - The fixture's FileSystem, as returned by makeFixture.
 * @param {Object<string, {mtimeMs: number, ctimeMs: number}>} [times] - The
 *   mtime and ctime to report instead, by full path, for a file system that
 *   reports them. `/` and `\\` match each other, as on Windows.
 */
export function useBrowserStats(fs, times = {}) {
  const lstat = fs._lstat
  fs._lstat = async filepath => {
    const stats = await lstat(filepath)
    const whole = Math.floor(stats.mtimeMs)
    const slashes = path => path.replace(/\\/g, '/')
    const key = Object.keys(times).find(
      path => slashes(path) === slashes(filepath)
    )
    const { mtimeMs, ctimeMs } = key
      ? times[key]
      : { mtimeMs: whole, ctimeMs: whole }
    return {
      isFile: () => stats.isFile(),
      isDirectory: () => stats.isDirectory(),
      isSymbolicLink: () => stats.isSymbolicLink(),
      mode: stats.mode,
      size: stats.size,
      dev: stats.dev,
      ino: 0,
      uid: 0,
      gid: 0,
      mtimeMs,
      ctimeMs,
    }
  }
}
