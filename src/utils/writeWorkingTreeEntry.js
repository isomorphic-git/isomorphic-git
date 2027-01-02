import { assertNoSymlinkInLeadingPath } from './assertNoSymlinkInLeadingPath.js'
import { dirname } from './dirname.js'

/**
 * Materialize one tracked blob in the working tree.
 *
 * A symlink must never be followed when writing, neither in the leading path
 * nor at the destination itself: a tracked symlink can point anywhere, so
 * following one redirects the write outside the working tree. git behaves the
 * same way — it replaces the symlink instead of writing through it.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {string} args.dir - The working tree directory path
 * @param {string} args.filepath - Path of the entry, relative to `dir`
 * @param {number} args.mode - The entry's file mode, e.g. 0o100644
 * @param {Uint8Array|string} args.content - The blob contents
 * @param {boolean} [args.fallbackToRegularFile = false] - If creating a symlink fails with EPERM/ENOTSUP/ENOSYS/EACCES, write a regular file instead
 * @returns {Promise<void>}
 */
export async function writeWorkingTreeEntry({
  fs,
  dir,
  filepath,
  mode,
  content,
  fallbackToRegularFile = false,
}) {
  await assertNoSymlinkInLeadingPath(fs, dir, filepath)
  const path = `${dir}/${filepath}`
  const symlink = mode === 0o120000
  // The entry is replaced, not updated in place. lstat does not follow the
  // final component, so an existing symlink is removed rather than written
  // through. Removing a regular file matters too: `mode` only takes effect
  // when the file is created, and an in-place write would reach every other
  // hard link to the same inode, including one outside the working tree.
  const stats = await fs.lstat(path)
  if (stats && !stats.isDirectory()) {
    await fs.rm(path)
  }
  if (symlink) {
    // `fs.write` creates the missing parent directories itself, `fs.writelink`
    // does not. The leading path is already checked above, so creating them
    // here cannot traverse a symlink either.
    await fs.mkdir(dirname(path))
    try {
      await fs.writelink(path, Buffer.from(content))
    } catch (err) {
      if (
        fallbackToRegularFile &&
        (err.code === 'EPERM' ||
          err.code === 'ENOTSUP' ||
          err.code === 'ENOSYS' ||
          err.code === 'EACCES')
      ) {
        await fs.write(path, content, { mode: 0o100644 })
      } else {
        throw err
      }
    }
  } else {
    await fs.write(path, content, { mode })
  }
}
