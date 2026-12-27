// @ts-check
import '../typedefs.js'

import { _readCommit } from '../commands/readCommit.js'
import { _readTree } from '../commands/readTree.js'
import { BlameBinaryFileError } from '../errors/BlameBinaryFileError.js'
import { ObjectTypeError } from '../errors/ObjectTypeError.js'
import { GitRefManager } from '../managers/GitRefManager.js'
import { GitShallowManager } from '../managers/GitShallowManager.js'
import { _readObject as readObject } from '../storage/readObject.js'
import { diffLines } from '../utils/diffLines.js'
import { isBinary } from '../utils/isBinary.js'
import { resolveFilepathEntry } from '../utils/resolveFilepath.js'

// Each line keeps its line ending, so a last line without one is not equal to
// the same line with one.
function splitLines(text) {
  const lines = []
  for (let start = 0; start < text.length; ) {
    const end = text.indexOf('\n', start) + 1 || text.length
    lines.push(text.slice(start, end))
    start = end
  }
  return lines
}

/**
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {string} args.filepath
 * @param {string} args.ref
 *
 * @returns {Promise<Array<BlameEntry>>}
 */
export async function _blame({ fs, cache, gitdir, filepath, ref }) {
  const shallowCommits = await GitShallowManager.read({ fs, gitdir })
  const oid = await GitRefManager.resolve({ fs, gitdir, ref })
  let commit = await _readCommit({ fs, cache, gitdir, oid })
  const entry = await resolveFilepathEntry({
    fs,
    cache,
    gitdir,
    oid: commit.oid,
    filepath,
  })
  if (entry.type !== 'blob') {
    throw new ObjectTypeError(entry.oid, entry.type, 'blob', filepath)
  }
  let blobOid = entry.oid
  const { object: blob } = await readObject({
    fs,
    cache,
    gitdir,
    oid: blobOid,
  })
  if (isBinary(blob)) throw new BlameBinaryFileError(filepath)

  // Most commits leave most directories untouched, so each level of the path
  // remembers the last tree it looked in.
  const names = filepath.split('/')
  const levels = names.map(() => ({}))
  const findEntry = async treeOid => {
    let found = { oid: treeOid, type: 'tree' }
    for (let i = 0; i < names.length; i++) {
      if (!found || found.type !== 'tree') return
      const level = levels[i]
      if (level.oid !== found.oid) {
        const { tree } = await _readTree({ fs, cache, gitdir, oid: found.oid })
        level.oid = found.oid
        level.entry = tree.find(child => child.path === names[i])
      }
      found = level.entry
    }
    return found
  }

  // Lines are compared byte for byte, whatever their encoding.
  let lines = splitLines(blob.toString('latin1'))
  const commits = new Array(lines.length)
  const originalLines = new Array(lines.length)
  // For each line of the version being looked at, the line of the blamed file
  // it became, or -1 when that line already has its commit.
  let finalLines = Int32Array.from(lines, (_, i) => i)
  let unblamed = lines.length

  while (unblamed > 0) {
    const parentOid = shallowCommits.has(commit.oid)
      ? undefined
      : commit.commit.parent[0]
    const parent =
      parentOid && (await _readCommit({ fs, cache, gitdir, oid: parentOid }))
    const parentEntry = parent && (await findEntry(parent.commit.tree))
    // The path may have been a directory or a submodule before. As in git, a
    // change between file and symlink starts over too, even with the same blob.
    const parentBlobOid =
      parentEntry &&
      parentEntry.type === 'blob' &&
      (parentEntry.mode === '120000') === (entry.mode === '120000')
        ? parentEntry.oid
        : undefined
    if (parentBlobOid === blobOid) {
      commit = parent
      continue
    }

    let parentLines = []
    let kept
    if (parentBlobOid) {
      const { object } = await readObject({
        fs,
        cache,
        gitdir,
        oid: parentBlobOid,
      })
      parentLines = splitLines(object.toString('latin1'))
      kept = diffLines(parentLines, lines)
    }
    const parentFinalLines = new Int32Array(parentLines.length).fill(-1)
    for (let i = 0; i < lines.length; i++) {
      const finalLine = finalLines[i]
      if (finalLine === -1) continue
      if (kept && kept[i] !== -1) {
        parentFinalLines[kept[i]] = finalLine
      } else {
        commits[finalLine] = commit
        originalLines[finalLine] = i + 1
        unblamed--
      }
    }
    commit = parent
    blobOid = parentBlobOid
    lines = parentLines
    finalLines = parentFinalLines
  }

  return splitLines(blob.toString('utf8')).map((text, i) => ({
    text: text.endsWith('\n') ? text.slice(0, -1) : text,
    oid: commits[i].oid,
    originalLine: originalLines[i],
    author: commits[i].commit.author,
    committer: commits[i].commit.committer,
  }))
}
