import '../typedefs.js'
import { join } from '../utils/join.js'
import { acquireLock } from '../utils/lock.js'

export class GitShallowManager {
  /**
   * Reads the `shallow` file in the Git repository and returns a set of object IDs (OIDs).
   *
   * @param {Object} args
   * @param {FSClient} args.fs - A file system implementation.
   * @param {string} [args.gitdir] - [required] The [git directory](dir-vs-gitdir.md) path
   * @returns {Promise<Set<string>>} - A set of shallow object IDs.
   */
  static async read({ fs, gitdir }) {
    const filepath = join(gitdir, 'shallow')
    const oids = new Set()
    await acquireLock(filepath, async function () {
      const text = await fs.read(filepath, { encoding: 'utf8' })
      if (text === null) return oids // no file
      if (text.trim() === '') return oids // empty file
      text
        .trim()
        .split('\n')
        .map(oid => oids.add(oid))
    })
    return oids
  }

  /**
   * Writes a set of object IDs (OIDs) to the `shallow` file in the Git repository.
   * If the set is empty, the `shallow` file is removed.
   *
   * @param {Object} args
   * @param {FSClient} args.fs - A file system implementation.
   * @param {string} [args.gitdir] - [required] The [git directory](dir-vs-gitdir.md) path
   * @param {Set<string>} args.oids - A set of shallow object IDs to write.
   * @returns {Promise<void>}
   */
  static async write({ fs, gitdir, oids }) {
    const filepath = join(gitdir, 'shallow')
    if (oids.size > 0) {
      const text = [...oids].join('\n') + '\n'
      await acquireLock(filepath, async function () {
        await fs.write(filepath, text, {
          encoding: 'utf8',
        })
      })
    } else {
      // No shallows
      await acquireLock(filepath, async function () {
        await fs.rm(filepath)
      })
    }
  }

  /**
   * Reads the `shallow` file, lets `change` edit the set of object IDs (OIDs),
   * then writes it back (or removes it if the set is empty), all while holding
   * the file's lock, so changes made by others meanwhile are kept.
   *
   * @param {Object} args
   * @param {FSClient} args.fs - A file system implementation.
   * @param {string} [args.gitdir] - [required] The [git directory](dir-vs-gitdir.md) path
   * @param {(oids: Set<string>) => Promise<void>} args.change - Edits the set in place.
   * @returns {Promise<void>}
   */
  static async update({ fs, gitdir, change }) {
    const filepath = join(gitdir, 'shallow')
    await acquireLock(filepath, async function () {
      const text = await fs.read(filepath, { encoding: 'utf8' })
      const oids = new Set(text && text.trim() ? text.trim().split('\n') : [])
      await change(oids)
      if (oids.size > 0) {
        const newText = [...oids].join('\n') + '\n'
        if (newText !== text) {
          await fs.write(filepath, newText, { encoding: 'utf8' })
        }
      } else if (text !== null) {
        await fs.rm(filepath)
      }
    })
  }
}
