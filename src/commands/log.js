// @ts-check
import '../typedefs.js'

import { TREE } from '../commands/TREE.js'
import { _readCommit } from '../commands/readCommit.js'
import { _walk } from '../commands/walk.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { GitRefManager } from '../managers/GitRefManager.js'
import { GitShallowManager } from '../managers/GitShallowManager.js'
import { compareAge } from '../utils/compareAge.js'
import { resolveFileIdInTree } from '../utils/resolveFileIdInTree.js'
import { resolveFilepathEntry } from '../utils/resolveFilepath.js'

/**
 * Get commit descriptions from the git history
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {string=} args.filepath optional get the commit for the filepath only
 * @param {string} args.ref
 * @param {number|void} args.depth
 * @param {string} [args.author] - Return only commits whose author matches this case-insensitive JavaScript regular expression, tested against the author's `Name <email>` string
 * @param {boolean=} [args.force=false] do not throw error if filepath is not exist (works only for a single file). defaults to false
 * @param {boolean=} [args.follow=false] Continue listing the history of a file beyond renames (works only for a single file). defaults to false
 * @param {boolean=} [args.includeChanges=false] Include changed file object ids for each commit.
 *
 * @returns {Promise<Array<ReadCommitResult>>} Resolves to an array of ReadCommitResult objects
 * @see ReadCommitResult
 * @see CommitObject
 *
 * @example
 * let commits = await git.log({ dir: '$input((/))', depth: $input((5)), ref: '$input((master))' })
 * console.log(commits)
 *
 */
export async function _log({
  fs,
  cache,
  gitdir,
  filepath,
  ref,
  depth,
  since,
  author,
  force,
  follow,
  includeChanges,
}) {
  const sinceTimestamp =
    typeof since === 'undefined'
      ? undefined
      : Math.floor(since.valueOf() / 1000)
  // The pattern is a case-insensitive JavaScript regular expression that is
  // matched against the author's "Name <email>" string.
  const authorRegex =
    author === undefined || author === null
      ? undefined
      : new RegExp(author, 'i')
  const matchesAuthor = ({ commit }) => {
    if (authorRegex === undefined) return true
    if (!commit.author) return false
    return authorRegex.test(`${commit.author.name} <${commit.author.email}>`)
  }
  const commits = []
  // TODO: In the future, we may want to have an API where we return a
  // async iterator that emits commits.
  // Commits that do not match the author pattern are omitted from the
  // result, but their history is still traversed so that file tracking and
  // `depth` behave as they do without a filter.
  const emittedFileCommits = filepath ? new Set() : null
  const pushCommit = commit => {
    if (
      !matchesAuthor(commit) ||
      (emittedFileCommits && emittedFileCommits.has(commit.oid))
    ) {
      return
    }
    if (emittedFileCommits) emittedFileCommits.add(commit.oid)
    commits.push(commit)
  }
  const shallowCommits = await GitShallowManager.read({ fs, gitdir })
  const oid = await GitRefManager.resolve({ fs, gitdir, ref })
  const tips = [await _readCommit({ fs, cache, gitdir, oid })]
  const scheduled = new Set([tips[0].oid])
  const arrivalOrder = new Map([[tips[0].oid, 0]])
  let arrivals = 1
  let lastFileOid
  let lastFileMode
  let lastCommit
  let isOk
  // Set when follow found the blob under another name. That commit is part
  // of the history if the walk ends there. It is not an add boundary: a
  // missing file on another parent must not emit it and stop.
  let followedRename = false

  function endCommit(commit) {
    if ((isOk || followedRename) && filepath) pushCommit(commit)
  }

  while (tips.length > 0) {
    const commit = tips.pop()
    // File history compares successive trees and may revisit a merge ancestor.
    if (filepath) scheduled.delete(commit.oid)

    // A filepath walk emits a commit only after comparing it with the next
    // older tree. A commit older than `since` is that comparison, not a result.
    const outsideSince =
      sinceTimestamp !== undefined &&
      commit.commit.committer.timestamp <= sinceTimestamp
    if (outsideSince && !filepath) break

    if (filepath) {
      let vFileEntry
      try {
        vFileEntry = await resolveFilepathEntry({
          fs,
          cache,
          gitdir,
          oid: commit.commit.tree,
          filepath,
        })
        if (
          lastCommit &&
          (lastFileOid !== vFileEntry.oid || lastFileMode !== vFileEntry.mode)
        ) {
          pushCommit(lastCommit)
        }
        if (outsideSince) break
        lastFileOid = vFileEntry.oid
        lastFileMode = vFileEntry.mode
        lastCommit = commit
        isOk = true
        followedRename = false
      } catch (e) {
        if (e instanceof NotFoundError) {
          let found = follow && lastFileOid
          if (found) {
            found = await resolveFileIdInTree({
              fs,
              cache,
              gitdir,
              oid: commit.commit.tree,
              fileId: lastFileOid,
            })
            if (found) {
              if (Array.isArray(found)) {
                if (lastCommit) {
                  const lastFound = await resolveFileIdInTree({
                    fs,
                    cache,
                    gitdir,
                    oid: lastCommit.commit.tree,
                    fileId: lastFileOid,
                  })
                  if (Array.isArray(lastFound)) {
                    found = found.filter(p => lastFound.indexOf(p) === -1)
                    if (found.length === 1) {
                      found = found[0]
                      filepath = found
                      if (lastCommit) pushCommit(lastCommit)
                    } else {
                      found = false
                      if (lastCommit) pushCommit(lastCommit)
                      break
                    }
                  }
                }
              } else {
                filepath = found
                if (lastCommit) pushCommit(lastCommit)
              }
            }
          }
          if (!found) {
            if (isOk && lastFileOid) {
              pushCommit(lastCommit)
              if (!force) break
            }
            if (!force && !follow) throw e
          }
          if (outsideSince) break
          // Keep the rename parent eligible for the end of the walk, but
          // leave `isOk` false. A missing file on another branch is not
          // the commit that added the blob.
          lastCommit = commit
          isOk = false
          followedRename = !!found
        } else throw e
      }
    } else {
      pushCommit(commit)
    }

    // `commits` already holds every filepath commit we can emit. The commit
    // in hand is emitted later, when its parent differs, so do not add it here.
    if (depth !== undefined && commits.length === depth) {
      break
    }

    // If this is not a shallow commit...
    if (!shallowCommits.has(commit.oid)) {
      for (const oid of commit.commit.parent) {
        if (scheduled.has(oid)) continue
        const parent = await _readCommit({ fs, cache, gitdir, oid })
        if (scheduled.has(parent.oid)) continue
        scheduled.add(parent.oid)
        arrivalOrder.set(parent.oid, arrivals++)
        tips.push(parent)
      }
    }

    // Stop the loop if there are no more commit parents
    if (tips.length === 0) {
      endCommit(commit)
    }

    // Process tips in order by age, breaking equal-timestamp ties by arrival order
    tips.sort(
      (a, b) =>
        compareAge(a.commit, b.commit) ||
        arrivalOrder.get(b.oid) - arrivalOrder.get(a.oid)
    )
  }
  if (includeChanges) {
    for (const commit of commits) {
      commit.commit.changes = await getChanges({
        fs,
        cache,
        gitdir,
        commit,
        shallow: shallowCommits.has(commit.oid),
      })
    }
  }
  return commits
}

async function getChanges({ fs, cache, gitdir, commit, shallow }) {
  const parent =
    shallow || !commit.commit.parent[0]
      ? '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
      : commit.commit.parent[0]
  return _walk({
    fs,
    cache,
    gitdir,
    trees: [TREE({ ref: commit.oid }), TREE({ ref: parent })],
    map: async (filepath, [current, previous]) => {
      const [currentType, previousType] = await Promise.all([
        current && current.type(),
        previous && previous.type(),
      ])
      if (currentType === 'tree') {
        if (previousType && previousType !== 'tree') {
          return [null, await previous.oid(), filepath]
        }
        return
      }
      if (previousType === 'tree') {
        if (currentType) {
          return [await current.oid(), null, filepath]
        }
        return
      }
      const [newOid, oldOid] = await Promise.all([
        current ? current.oid() : null,
        previous ? previous.oid() : null,
      ])
      if (newOid === oldOid) return
      return [newOid, oldOid, filepath]
    },
  })
}
