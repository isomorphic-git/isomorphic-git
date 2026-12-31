// @ts-check
import '../typedefs.js'

import { mergeFile } from '../utils/mergeFile.js'
import { mergeTree } from '../utils/mergeTree.js'

import { _findMergeBase } from './findMergeBase.js'
import { _readCommit } from './readCommit.js'

/**
 * Merge the merge bases of a criss-cross merge into one tree, like git's
 * recursive strategy. Conflicts between them stay in the tree, with conflict
 * markers.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {object} args.cache
 * @param {string} args.gitdir
 * @param {string[]} args.oids - The merge bases
 * @param {MergeDriverCallback} [args.mergeDriver]
 * @param {number} [args.depth=1]
 * @param {Map<string, string>} [args.results] - The merged merge bases so far, to not merge them again
 *
 * @returns {Promise<string>} Resolves to the SHA-1 object id of a tree, or of the only merge base
 */
export async function _mergeMergeBases({
  fs,
  cache,
  gitdir,
  oids,
  mergeDriver,
  depth = 1,
  results = new Map(),
}) {
  // 4b825…  == the empty tree used by git
  if (oids.length === 0) return '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
  if (oids.length === 1) return oids[0]

  // The depth matters because it sets the size of the conflict markers
  const key = [depth, ...oids].join()
  const result = results.get(key)
  if (result) return result

  // git starts with the oldest one
  const commits = await Promise.all(
    oids.map(oid => _readCommit({ fs, cache, gitdir, oid }))
  )
  commits.sort(
    (a, b) => a.commit.committer.timestamp - b.commit.committer.timestamp
  )
  const [first, ...rest] = commits.map(({ oid }) => oid)

  const merged = [first]
  let ourOid = first
  for (const theirOid of rest) {
    const baseOid = await _mergeMergeBases({
      fs,
      cache,
      gitdir,
      oids: await _findMergeBase({
        fs,
        cache,
        gitdir,
        oids: [merged, theirOid],
      }),
      mergeDriver,
      depth: depth + 1,
      results,
    })
    ourOid = await mergeTree({
      fs,
      cache,
      gitdir,
      ourOid,
      baseOid,
      theirOid,
      ourName: 'Temporary merge branch 1',
      theirName: 'Temporary merge branch 2',
      // Longer markers keep these conflicts apart from those of the final merge
      mergeDriver:
        mergeDriver ||
        (args => mergeFile({ ...args, markerSize: 7 + 2 * depth })),
      virtual: true,
    })
    merged.push(theirOid)
  }
  results.set(key, ourOid)
  return ourOid
}
