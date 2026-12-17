// @ts-check
import '../typedefs.js'

import { GitWalkerFs } from '../models/GitWalkerFs.js'
import { GitWalkSymbol } from '../utils/symbols.js'

/**
 * @param {object} [opts]
 * @param {boolean} [opts.refresh=true] - When false, suppress the stat-cache
 *   refresh that would rewrite `.git/index` when a working-tree file's stat
 *   info has drifted but its content still matches the staged blob.
 * @param {boolean} [opts.lenient=false] - On a file system that reports no
 *   inode, owner or group (a browser's), take a file native git staged as
 *   unchanged when the stats that file system can see match, instead of
 *   reading it. A same-size edit within the same millisecond is then missed,
 *   so use it only when the walk does not write the working tree.
 * @returns {Walker}
 */
export function WORKDIR({ refresh = true, lenient = false } = {}) {
  const o = Object.create(null)
  Object.defineProperty(o, GitWalkSymbol, {
    value: function ({ fs, dir, gitdir, cache }) {
      return new GitWalkerFs({ fs, dir, gitdir, cache, refresh, lenient })
    },
  })
  Object.freeze(o)
  return o
}
