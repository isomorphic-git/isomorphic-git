import { DecompressionError } from '../errors/DecompressionError.js'
import { InternalError } from '../errors/InternalError.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { GitObject } from '../models/GitObject.js'
import {
  hasPackList,
  listLooseObjects,
  mayHaveLooseObject,
} from '../storage/objectDirectories.js'
import { readObjectLoose } from '../storage/readObjectLoose.js'
import { readObjectPacked } from '../storage/readObjectPacked.js'
import { inflate } from '../utils/inflate.js'
import { shasum } from '../utils/shasum.js'

/**
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {string} args.oid
 * @param {string} [args.format]
 */
export async function _readObject({
  fs,
  cache,
  gitdir,
  oid,
  format = 'content',
}) {
  if (!['deflated', 'wrapped', 'content'].includes(format)) {
    throw new InternalError(`invalid requested format "${format}"`)
  }

  // Curry the current read method so that the packfile un-deltification
  // process can acquire external ref-deltas.
  const getExternalRefDelta = oid => _readObject({ fs, cache, gitdir, oid })

  let result
  // Empty tree - hard-coded so we can use it as a shorthand.
  // Note: I think the canonical git implementation must do this too because
  // `git cat-file -t 4b825dc642cb6eb9a060e54bf8d69288fbee4904` prints "tree" even in empty repos.
  if (oid === '4b825dc642cb6eb9a060e54bf8d69288fbee4904') {
    result = { format: 'wrapped', object: Buffer.from(`tree 0\x00`) }
  }
  // Look for it where the cache says it can be: in its loose object directory
  // when it was listed there, then in the packs listed. The cache can be out of
  // date, so when that fails, look everywhere, as without a cache.
  if (!result) {
    const args = { fs, cache, gitdir, oid, getExternalRefDelta }
    result =
      (await findObject({ ...args, fresh: false }).catch(() => null)) ||
      (await findObject({ ...args, fresh: true }))

    if (!result) {
      throw new NotFoundError(oid)
    }
  }

  // Directly return packed result, as specified: packed objects always return the 'content' format.
  if (result.format === 'content') {
    return result
  }

  // Loose objects are always deflated, return early
  if (format === 'deflated') {
    return result
  }

  // All loose objects are deflated but the hard-coded empty tree is `wrapped` so we have to check if we need to inflate the object.
  if (result.format === 'deflated') {
    try {
      result.object = Buffer.from(
        await inflate(result.object, head => looseObjectSize(head, oid))
      )
    } catch (err) {
      if (err.code === DecompressionError.code) {
        throw new DecompressionError(
          `${err.data.message} in loose object ${oid}`
        )
      }
      throw err
    }
    result.format = 'wrapped'
  }

  if (format === 'wrapped') {
    return result
  }

  const sha = await shasum(result.object)
  if (sha !== oid) {
    throw new InternalError(
      `SHA check failed! Expected ${oid}, computed ${sha}`
    )
  }
  const { object, type } = GitObject.unwrap(result.object)
  result.type = type
  result.object = object
  result.format = 'content'

  return result
}

// A loose object starts with "<type> <size>\0", so the first output block says
// how much to inflate. Like git, only plain decimal sizes are accepted.
function looseObjectSize(head, oid) {
  const header = Buffer.from(head.subarray(0, 32)).toString('latin1')
  const match = /^[a-z]+ (0|[1-9][0-9]*)\0/.exec(header)
  if (!match) {
    throw new InternalError(`Invalid header in loose object ${oid}`)
  }
  return match[0].length + Number(match[1])
}

// Read a loose object, or else a packed one. Unless `fresh`, skip the loose read
// when the cached listing of its directory does not have it, and look only in
// the packs that the cache lists. When an earlier read filled the cache, list the
// directory once the loose read fails, and count a pack only if it is still on
// disk.
async function findObject({
  fs,
  cache,
  gitdir,
  oid,
  getExternalRefDelta,
  fresh,
}) {
  const warm = !fresh && hasPackList({ cache, gitdir })
  if (fresh || (await mayHaveLooseObject({ cache, gitdir, oid }))) {
    const result = await readObjectLoose({ fs, gitdir, oid })
    if (result) return result
    if (warm) await listLooseObjects({ fs, cache, gitdir, oid })
  }
  return readObjectPacked({
    fs,
    cache,
    gitdir,
    oid,
    getExternalRefDelta,
    fresh,
    checkPacks: warm,
  })
}
