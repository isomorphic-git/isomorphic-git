// @ts-check
import '../typedefs.js'

import { _readTree } from '../commands/readTree.js'
import { _writeTree } from '../commands/writeTree.js'
import { AlreadyExistsError } from '../errors/AlreadyExistsError.js'

import { compareStrings } from './compareStrings.js'

// The path of a note is the oid of the object that the note is about. When
// there are many notes, canonical git splits the paths into directories that
// are named after the first characters of the oid. The note about 'f6d51b1f…'
// can be at 'f6d51b1f…', 'f6/d51b1f…', 'f6/d5/1b1f…' and so on.

const isFile = entry => entry.mode === '100644' || entry.mode === '100755'

const isDirectoryOfNotes = entry =>
  entry.type === 'tree' && /^[0-9a-f]{2}$/.test(entry.path)

const findDirectory = (tree, target) =>
  tree.find(
    entry =>
      isDirectoryOfNotes(entry) &&
      target.length > 2 &&
      target.startsWith(entry.path)
  )

/**
 * Find all the notes in a tree. Like in canonical git, a file whose path is not
 * an oid is not a note.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {string} args.oid - The tree, or a commit with that tree
 *
 * @returns {Promise<Array<{target: string, note: string}>>}
 */
export async function listNotesInTree({ fs, cache, gitdir, oid }) {
  const notes = new Map()
  const visit = async (oid, prefix, depth) => {
    const { tree } = await _readTree({ fs, cache, gitdir, oid })
    await Promise.all(
      tree.map(async entry => {
        const target = prefix + entry.path
        if (isDirectoryOfNotes(entry) && target.length < 40) {
          await visit(entry.oid, target, depth + 1)
        } else if (isFile(entry) && /^[0-9a-f]{40}$/.test(target)) {
          // With notes at two levels, take the same one as findNoteInTree
          const other = notes.get(target)
          if (!other || other.depth > depth) {
            notes.set(target, { depth, note: entry.oid })
          }
        }
      })
    )
  }
  await visit(oid, '', 0)
  return [...notes]
    .map(([target, { note }]) => ({ target, note }))
    .sort((a, b) => compareStrings(a.target, b.target))
}

/**
 * Find the path of a note in a tree
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {TreeObject} args.tree
 * @param {string} args.target - The oid of the object that the note is about
 *
 * @returns {Promise<string|undefined>}
 */
export async function findNoteInTree({ fs, cache, gitdir, tree, target }) {
  if (tree.some(entry => entry.path === target && isFile(entry))) return target

  const directory = findDirectory(tree, target)
  if (directory === undefined) return undefined

  const { tree: subtree } = await _readTree({
    fs,
    cache,
    gitdir,
    oid: directory.oid,
  })
  const path = await findNoteInTree({
    fs,
    cache,
    gitdir,
    tree: subtree,
    target: target.slice(2),
  })
  return path && `${directory.path}/${path}`
}

/**
 * Remove a note from a tree, and add a new one if there is one. A new note goes
 * into the directory for it, if the tree has one.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {TreeObject} args.tree
 * @param {string} args.target - The oid of the object that the note is about
 * @param {string} [args.note] - The oid of the new note
 *
 * @returns {Promise<TreeObject>}
 */
export async function replaceNoteInTree({
  fs,
  cache,
  gitdir,
  tree,
  target,
  note,
}) {
  const directory = findDirectory(tree, target)
  tree = tree.filter(
    entry => entry !== directory && !(entry.path === target && isFile(entry))
  )

  if (directory !== undefined) {
    const { tree: oldSubtree } = await _readTree({
      fs,
      cache,
      gitdir,
      oid: directory.oid,
    })
    const subtree = await replaceNoteInTree({
      fs,
      cache,
      gitdir,
      tree: oldSubtree,
      target: target.slice(2),
      note,
    })
    // Git has no empty directories
    if (subtree.length > 0) {
      const oid = await _writeTree({ fs, gitdir, tree: subtree })
      tree.push({ ...directory, oid })
    }
  } else if (note !== undefined) {
    // Don't overwrite something that is not a note
    if (tree.some(entry => entry.path === target)) {
      throw new AlreadyExistsError('note', target, false)
    }
    tree.push({ mode: '100644', path: target, oid: note, type: 'blob' })
  }
  return tree
}
