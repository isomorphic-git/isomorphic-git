// @ts-check
import '../typedefs.js'

import { NotFoundError } from '../errors/NotFoundError.js'
import { ObjectTypeError } from '../errors/ObjectTypeError.js'
import { GitRefManager } from '../managers/GitRefManager.js'
import { GitShallowManager } from '../managers/GitShallowManager.js'
import { GitAnnotatedTag } from '../models/GitAnnotatedTag.js'
import { GitCommit } from '../models/GitCommit.js'
import { _readObject as readObject } from '../storage/readObject.js'
import { resolveCommit } from '../utils/resolveCommit.js'

// Like `git describe --candidates`: how many tags to compare before giving up.
const MAX_CANDIDATES = 10
// Bit 0 marks a commit that was put in the queue. Candidate `n` uses bit `n`.
const SEEN = 1
// An annotated tag wins over a lightweight tag that points at the same commit.
const ANNOTATED = 2
const LIGHTWEIGHT = 1

// What to return when no tag can describe the commit.
function notDescribed({ start, shortLength, tags, always }) {
  if (always) return shortLength ? start.slice(0, shortLength) : start
  throw new NotFoundError(
    `${tags ? 'a tag' : 'an annotated tag'} that can describe ${start}`
  )
}

/**
 * Map each commit that a tag points to onto the tag that names it.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {boolean} args.tags - also use lightweight tags
 * @returns {Promise<{names: Map<string, {name: string, priority: number, date: number, renamed: boolean, target: string}>, known: number}>}
 *   `names` holds the tags that can name a commit. `known` is how many different
 *   objects the tags point to. It counts lightweight tags even without `tags`,
 *   because git does too when it decides that every tag has been found.
 */
async function readTagNames({ fs, cache, gitdir, tags }) {
  const names = new Map()
  const pointedTo = new Set()
  // listTags returns the names sorted, like git's ref order. When two tags tie,
  // the one that comes first in that order is used.
  const tagNames = await GitRefManager.listTags({ fs, gitdir })
  for (const name of tagNames) {
    let oid = await GitRefManager.resolve({
      fs,
      gitdir,
      ref: `refs/tags/${name}`,
    })
    let annotated = false
    let date = 0
    // git prints the name written inside the tag object, even when the ref was
    // renamed afterwards.
    let label = name
    // What the tag points to directly: the commit, or for a tag of a tag the
    // inner tag. git shows its id for an exact match on a renamed tag.
    let target = oid
    try {
      let { type, object } = await readObject({ fs, cache, gitdir, oid })
      // Follow a tag of a tag down to the object it finally points to.
      while (type === 'tag') {
        const tag = GitAnnotatedTag.from(object).parse()
        if (!annotated) {
          annotated = true
          // A tag object without a name header falls back to the ref name.
          label = tag.tag || name
          date = tag.tagger ? tag.tagger.timestamp : 0
          target = tag.object
        }
        oid = tag.object
        ;({ type, object } = await readObject({ fs, cache, gitdir, oid }))
      }
      if (type !== 'commit') {
        pointedTo.add(oid)
        continue
      }
    } catch (err) {
      // A tag whose objects are missing (a shallow clone) cannot name anything.
      if (err instanceof NotFoundError) {
        pointedTo.add(oid)
        continue
      }
      throw err
    }
    pointedTo.add(oid)
    if (!annotated && !tags) continue
    const priority = annotated ? ANNOTATED : LIGHTWEIGHT
    const known = names.get(oid)
    // Prefer an annotated tag, and then the one that was made last.
    if (
      !known ||
      known.priority < priority ||
      (known.priority === ANNOTATED &&
        priority === ANNOTATED &&
        known.date < date)
    ) {
      // git adds the commit count to a renamed tag even when it points right at
      // the commit, so that the output is not taken for the ref's name.
      names.set(oid, {
        name: label,
        priority,
        date,
        renamed: label !== name,
        target,
      })
    }
  }
  return { names, known: pointedTo.size }
}

/**
 * Find the tag that is closest to a commit and name the commit after it, the
 * way `git describe` does.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {string} args.ref
 * @param {boolean} args.tags
 * @param {number} args.abbrev
 * @param {boolean} args.always
 *
 * @returns {Promise<string>}
 */
export async function _describe({
  fs,
  cache,
  gitdir,
  ref,
  tags,
  abbrev,
  always,
}) {
  const { oid: start } = await resolveCommit({
    fs,
    cache,
    gitdir,
    oid: await GitRefManager.resolve({ fs, gitdir, ref }),
  })
  // Git shows at least 4 characters of an abbreviated id, and `0` means none.
  const shortLength = abbrev === 0 ? 0 : Math.min(40, Math.max(4, abbrev))
  const { names, known } = await readTagNames({ fs, cache, gitdir, tags })

  // With `abbrev: 0` a renamed tag still gets a suffix, with the full id.
  const abbreviate = oid => (shortLength ? oid.slice(0, shortLength) : oid)
  const id = abbreviate(start)
  const exact = names.get(start)
  if (exact) {
    return exact.renamed
      ? `${exact.name}-0-g${abbreviate(exact.target)}`
      : exact.name
  }
  if (names.size === 0)
    return notDescribed({ start, shortLength, tags, always })

  const shallows = await GitShallowManager.read({ fs, gitdir })
  const info = new Map()
  const load = async oid => {
    if (!info.has(oid)) {
      const { object, type } = await readObject({ fs, cache, gitdir, oid })
      if (type !== 'commit') throw new ObjectTypeError(oid, type, 'commit')
      const { parent, committer } = GitCommit.from(object).parseHeaders()
      info.set(oid, {
        parents: shallows.has(oid) ? [] : parent,
        date: committer ? committer.timestamp : 0,
      })
    }
    return info.get(oid)
  }

  // The commits still to visit, newest first. Commits with the same date stay
  // in the order they were added.
  const queue = []
  const flags = new Map()
  const flagsOf = oid => flags.get(oid) || 0
  const enqueue = async oid => {
    const { date } = await load(oid)
    let at = 0
    while (at < queue.length && queue[at].date >= date) at++
    queue.splice(at, 0, { oid, date })
  }
  // Pass a commit's flags on to its parents, and queue the parents that are new.
  const visitParents = async oid => {
    for (const parent of (await load(oid)).parents) {
      if (!(flagsOf(parent) & SEEN)) await enqueue(parent)
      flags.set(parent, flagsOf(parent) | flagsOf(oid))
    }
  }

  // Walk back from the commit and note each tag on the way. For every tag, count
  // the commits that can be reached from the start but not from the tag. Git
  // calls this count the "depth" and picks the tag with the smallest one.
  const candidates = []
  let annotatedCount = 0
  let giveUpAt = null
  flags.set(start, SEEN)
  await enqueue(start)
  let seen = 0
  while (queue.length) {
    const current = /** @type {{oid: string, date: number}} */ (queue.shift())
    seen++
    // Git stops looking once it has the most candidates it keeps, or once every
    // tag has been found: the rest of the history cannot add another one.
    if (candidates.length === MAX_CANDIDATES || candidates.length === known) {
      giveUpAt = current
      break
    }
    const name = names.get(current.oid)
    if (name) {
      const candidate = {
        tag: name,
        depth: seen - 1,
        flag: 1 << (candidates.length + 1),
        order: candidates.length + 1,
      }
      candidates.push(candidate)
      flags.set(current.oid, flagsOf(current.oid) | candidate.flag)
      if (name.priority === ANNOTATED) annotatedCount++
    }
    for (const candidate of candidates) {
      if (!(flagsOf(current.oid) & candidate.flag)) candidate.depth++
    }
    // The last commit to visit, and a tag has been found: stop if the commit
    // can be reached from every one of the nearest tags.
    if (annotatedCount && queue.length === 0) {
      let bestDepth = Infinity
      let bestWithin = 0
      for (const { depth, flag } of candidates) {
        if (depth < bestDepth) {
          bestDepth = depth
          bestWithin = flag
        } else if (depth === bestDepth) {
          bestWithin |= flag
        }
      }
      if ((flagsOf(current.oid) & bestWithin) === bestWithin) break
    }
    await visitParents(current.oid)
  }

  if (candidates.length === 0) {
    return notDescribed({ start, shortLength, tags, always })
  }

  candidates.sort((a, b) => a.depth - b.depth || a.order - b.order)
  const best = candidates[0]
  if (giveUpAt) await enqueue(giveUpAt.oid)

  // Keep walking, only to find the exact depth of the best tag. Stop when every
  // commit that is left can be reached from that tag.
  while (queue.length) {
    const current = /** @type {{oid: string, date: number}} */ (queue.shift())
    if (flagsOf(current.oid) & best.flag) {
      if (queue.every(({ oid }) => flagsOf(oid) & best.flag)) break
    } else {
      best.depth++
    }
    await visitParents(current.oid)
  }

  if (!shortLength && !best.tag.renamed) return best.tag.name
  return `${best.tag.name}-${best.depth}-g${id}`
}
