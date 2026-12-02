// @ts-check

import { _checkout } from '../commands/checkout.js'
import { _currentBranch } from '../commands/currentBranch.js'
import { _fetch } from '../commands/fetch.js'
import { _findMergeBase } from '../commands/findMergeBase.js'
import { _merge } from '../commands/merge.js'
import { CheckoutConflictError } from '../errors/CheckoutConflictError.js'
import { MissingParameterError } from '../errors/MissingParameterError.js'
import { GitRefManager } from '../managers/GitRefManager.js'
import { resolveCommit } from '../utils/resolveCommit.js'

/**
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {object} args.cache
 * @param {HttpClient} args.http
 * @param {ProgressCallback} [args.onProgress]
 * @param {MessageCallback} [args.onMessage]
 * @param {AuthCallback} [args.onAuth]
 * @param {AuthFailureCallback} [args.onAuthFailure]
 * @param {AuthSuccessCallback} [args.onAuthSuccess]
 * @param {string} args.dir
 * @param {string} args.gitdir
 * @param {string} args.ref
 * @param {string} [args.url]
 * @param {string} [args.remote]
 * @param {string} [args.remoteRef]
 * @param {boolean} [args.prune]
 * @param {boolean} [args.pruneTags]
 * @param {string} [args.corsProxy]
 * @param {boolean} args.singleBranch
 * @param {boolean} args.fastForward
 * @param {boolean} args.fastForwardOnly
 * @param {Object<string, string>} [args.headers]
 * @param {Object} args.author
 * @param {string} args.author.name
 * @param {string} args.author.email
 * @param {number} args.author.timestamp
 * @param {number} args.author.timezoneOffset
 * @param {Object} args.committer
 * @param {string} args.committer.name
 * @param {string} args.committer.email
 * @param {number} args.committer.timestamp
 * @param {number} args.committer.timezoneOffset
 * @param {string} [args.signingKey]
 *
 * @returns {Promise<void>} Resolves successfully when pull operation completes
 *
 */
export async function _pull({
  fs,
  cache,
  http,
  onProgress,
  onMessage,
  onAuth,
  onAuthSuccess,
  onAuthFailure,
  dir,
  gitdir,
  ref,
  url,
  remote,
  remoteRef,
  prune,
  pruneTags,
  fastForward,
  fastForwardOnly,
  corsProxy,
  singleBranch,
  headers,
  author,
  committer,
  signingKey,
}) {
  try {
    // If ref is undefined, use 'HEAD'
    if (!ref) {
      const head = await _currentBranch({ fs, gitdir })
      // TODO: use a better error.
      if (!head) {
        throw new MissingParameterError('ref')
      }
      ref = head
    }

    const { fetchHead, fetchHeadDescription } = await _fetch({
      fs,
      cache,
      http,
      onProgress,
      onMessage,
      onAuth,
      onAuthSuccess,
      onAuthFailure,
      gitdir,
      corsProxy,
      ref,
      url,
      remote,
      remoteRef,
      singleBranch,
      headers,
      prune,
      pruneTags,
    })
    // Merge the remote tracking branch into the local one.
    // Remember the commit before merge moves the branch. Checkout would
    // otherwise treat that new commit as the base and skip every update.
    const baseline = await GitRefManager.resolve({ fs, gitdir, ref })
    const { oid: theirOid } = await resolveCommit({
      fs,
      cache,
      gitdir,
      oid: await GitRefManager.resolve({ fs, gitdir, ref: fetchHead }),
    })
    // A fast-forward result is the incoming commit. Refuse that checkout
    // before merge moves the branch. The index is still the old one, so
    // restoring the ref later would not be enough for a real merge.
    if (fastForward !== false) {
      const baseOids = await _findMergeBase({
        fs,
        cache,
        gitdir,
        oids: [baseline, theirOid],
      })
      if (baseOids.length === 1 && baseOids[0] === baseline) {
        await _checkout({
          fs,
          cache,
          onProgress,
          dir,
          gitdir,
          ref: theirOid,
          dryRun: true,
          noUpdateHead: true,
          noCheckout: false,
          baseline,
        })
      }
    }
    const merged = await _merge({
      fs,
      cache,
      gitdir,
      ours: ref,
      theirs: fetchHead,
      fastForward,
      fastForwardOnly,
      message: `Merge ${fetchHeadDescription}`,
      author,
      committer,
      signingKey,
      dryRun: false,
      noUpdateBranch: false,
    })
    try {
      await _checkout({
        fs,
        cache,
        onProgress,
        dir,
        gitdir,
        ref,
        remote,
        noCheckout: false,
        baseline,
      })
    } catch (err) {
      if (
        merged &&
        merged.fastForward &&
        err instanceof CheckoutConflictError
      ) {
        await GitRefManager.writeRef({
          fs,
          gitdir,
          ref,
          value: baseline,
        })
      }
      throw err
    }
  } catch (err) {
    err.caller = 'git.pull'
    throw err
  }
}
