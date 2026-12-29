// @ts-check
import { NotFoundError } from '../errors/NotFoundError.js'
import { GitRefManager } from '../managers/GitRefManager.js'
import { findNoteInTree } from '../utils/notesTree.js'

import { _readBlob } from './readBlob.js'
import { _readTree } from './readTree.js'

/**
 * Read the contents of a note
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {string} [args.ref] - The notes ref to look under
 * @param {string} args.oid
 *
 * @returns {Promise<Uint8Array>} Resolves successfully with note contents as a Buffer.
 */

export async function _readNote({
  fs,
  cache,
  gitdir,
  ref = 'refs/notes/commits',
  oid,
}) {
  const parent = await GitRefManager.resolve({ gitdir, fs, ref })
  const { tree } = await _readTree({ fs, cache, gitdir, oid: parent })
  const path = await findNoteInTree({ fs, cache, gitdir, tree, target: oid })
  if (path === undefined) {
    throw new NotFoundError(`note for ${oid}`)
  }
  const { blob } = await _readBlob({
    fs,
    cache,
    gitdir,
    oid: parent,
    filepath: path,
  })

  return blob
}
