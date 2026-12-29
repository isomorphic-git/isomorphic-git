// @ts-check
import '../typedefs.js'

import { _currentBranch } from '../commands/currentBranch.js'
import { _listRemoteRefs } from '../commands/listRemoteRefs.js'
import { MissingParameterError } from '../errors/MissingParameterError.js'
import { ParseError } from '../errors/ParseError.js'
import { RemoteCapabilityError } from '../errors/RemoteCapabilityError.js'
import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitRefManager, refpaths } from '../managers/GitRefManager.js'
import { GitRemoteManager } from '../managers/GitRemoteManager.js'
import { GitShallowManager } from '../managers/GitShallowManager.js'
import { GitCommit } from '../models/GitCommit.js'
import { GitPackIndex } from '../models/GitPackIndex.js'
import { hasObject } from '../storage/hasObject.js'
import { hasObjectLoose } from '../storage/hasObjectLoose.js'
import { _readObject as readObject } from '../storage/readObject.js'
import { readPackIndex } from '../storage/readPackIndex.js'
import { abbreviateRef } from '../utils/abbreviateRef.js'
import { addCredentialUsername } from '../utils/addCredentialUsername.js'
import { collect } from '../utils/collect.js'
import { emptyPackfile } from '../utils/emptyPackfile.js'
import { extractAuthFromUrl } from '../utils/extractAuthFromUrl.js'
import { filterCapabilities } from '../utils/filterCapabilities.js'
import { forAwait } from '../utils/forAwait.js'
import { join } from '../utils/join.js'
import { pkg } from '../utils/pkg.js'
import { shasumRange } from '../utils/shasumRange.js'
import { splitLines } from '../utils/splitLines.js'
import { parseUploadPackResponse } from '../wire/parseUploadPackResponse.js'
import { writeUploadPackRequest } from '../wire/writeUploadPackRequest.js'

/**
 *
 * @typedef {object} FetchResult - The object returned has the following schema:
 * @property {string | null} defaultBranch - The branch that is cloned if no branch is specified
 * @property {string | null} fetchHead - The SHA-1 object id of the fetched head commit
 * @property {string | null} fetchHeadDescription - a textual description of the branch that was fetched
 * @property {Object<string, string>} [headers] - The HTTP response headers returned by the git server
 * @property {string[]} [pruned] - A list of branches that were pruned, if you provided the `prune` parameter
 *
 */

/**
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {HttpClient} args.http
 * @param {ProgressCallback} [args.onProgress]
 * @param {MessageCallback} [args.onMessage]
 * @param {AuthCallback} [args.onAuth]
 * @param {AuthFailureCallback} [args.onAuthFailure]
 * @param {AuthSuccessCallback} [args.onAuthSuccess]
 * @param {string} args.gitdir
 * @param {string|void} [args.url]
 * @param {string} [args.corsProxy]
 * @param {string} [args.ref]
 * @param {string} [args.remoteRef]
 * @param {string} [args.remote]
 * @param {boolean} [args.singleBranch = false]
 * @param {boolean} [args.tags = false]
 * @param {number} [args.depth]
 * @param {Date} [args.since]
 * @param {string[]} [args.exclude = []]
 * @param {boolean} [args.relative = false]
 * @param {Object<string, string>} [args.headers]
 * @param {boolean} [args.prune]
 * @param {boolean} [args.pruneTags]
 * @param {1 | 2} [args.protocolVersion = 1]
 *
 * @returns {Promise<FetchResult>}
 * @see FetchResult
 */
export async function _fetch({
  fs,
  cache,
  http,
  onProgress,
  onMessage,
  onAuth,
  onAuthSuccess,
  onAuthFailure,
  gitdir,
  ref: _ref,
  remoteRef: _remoteRef,
  remote: _remote,
  url: _url,
  corsProxy,
  depth = null,
  since = null,
  exclude = [],
  relative = false,
  tags = false,
  singleBranch = false,
  headers: _headers = {},
  prune = false,
  pruneTags = false,
  protocolVersion = 1,
}) {
  const headers = { ..._headers }
  const ref = _ref || (await _currentBranch({ fs, gitdir, test: true }))
  const config = await GitConfigManager.get({ fs, gitdir })
  // Figure out what remote to use.
  const remote =
    _remote || (ref && (await config.get(`branch.${ref}.remote`))) || 'origin'
  // Lookup the URL for the given remote.
  const url = _url || (await config.get(`remote.${remote}.url`))
  if (typeof url === 'undefined') {
    throw new MissingParameterError('remote OR url')
  }
  // A url for a remote that isn't in the config (e.g. after a `noConfig`
  // clone) saves branches with the refspec `addRemote` would have written.
  const refspecs =
    _url && !(await config.hasSection('remote', remote))
      ? [
          `+HEAD:refs/remotes/${remote}/HEAD`,
          `+refs/heads/*:refs/remotes/${remote}/*`,
        ]
      : undefined
  // Figure out what remote ref to use.
  const remoteRef =
    _remoteRef ||
    (ref && (await config.get(`branch.${ref}.merge`))) ||
    _ref ||
    'HEAD'

  if (corsProxy === undefined) {
    corsProxy = await config.get('http.corsProxy')
  }

  const GitRemoteHTTP = GitRemoteManager.getRemoteHelperFor({ url })
  const remoteHTTP = await GitRemoteHTTP.discover({
    http,
    onAuth: addCredentialUsername({ config, onAuth }),
    onAuthSuccess,
    onAuthFailure: addCredentialUsername({ config, onAuth: onAuthFailure }),
    corsProxy,
    service: 'git-upload-pack',
    url,
    headers,
    protocolVersion,
  })
  const auth = remoteHTTP.auth // hack to get new credentials from CredentialManager API
  if (remoteHTTP.protocolVersion === 2) {
    const listRefs = prefix =>
      _listRemoteRefs({
        http,
        corsProxy,
        url,
        auth,
        headers,
        capabilities2: remoteHTTP.capabilities2,
        prefix,
      })
    const prefix = ['HEAD', ...refpaths(remoteRef)]
    if (!singleBranch) prefix.push('refs/heads/')
    if (tags && !singleBranch) prefix.push('refs/tags/')
    let list
    if (!prune && !pruneTags) list = await listRefs([...new Set(prefix)])
    // Pruning compares with all refs of the server, and the default branch of a
    // detached HEAD can be any of them. An empty server has no HEAD at all.
    if (!list?.symrefs.has('HEAD')) list = await listRefs([])
    Object.assign(remoteHTTP, list)
  } else if (protocolVersion === 2) {
    // The server only knows version 1, so do not ask for version 2 again
    delete headers['Git-Protocol']
  }
  const remoteRefs = remoteHTTP.refs
  // For the special case of an empty repository with no refs, return null.
  if (remoteRefs.size === 0) {
    return {
      defaultBranch: null,
      fetchHead: null,
      fetchHeadDescription: null,
    }
  }
  // Check that the remote supports the requested features
  if (depth !== null && !remoteHTTP.capabilities.has('shallow')) {
    throw new RemoteCapabilityError('shallow', 'depth')
  }
  if (since !== null && !remoteHTTP.capabilities.has('deepen-since')) {
    throw new RemoteCapabilityError('deepen-since', 'since')
  }
  if (exclude.length > 0 && !remoteHTTP.capabilities.has('deepen-not')) {
    throw new RemoteCapabilityError('deepen-not', 'exclude')
  }
  if (relative === true && !remoteHTTP.capabilities.has('deepen-relative')) {
    throw new RemoteCapabilityError('deepen-relative', 'relative')
  }
  // Figure out the SHA for the requested ref
  const { oid, fullref } = GitRefManager.resolveAgainstMap({
    ref: remoteRef,
    map: remoteRefs,
  })
  // `prune` and `pruneTags` need to know everything the remote has.
  const serverRefs = new Map(remoteRefs)
  // `pruneTags` updates the tags we already have, even without `tags`.
  const localTags = new Set(
    pruneTags && !singleBranch
      ? await GitRefManager.listTags({ fs, gitdir })
      : []
  )
  // Filter out refs we want to ignore: only keep ref we're cloning, HEAD, branches, and tags (if we're keeping them)
  for (const remoteRef of remoteRefs.keys()) {
    if (
      remoteRef === fullref ||
      remoteRef === 'HEAD' ||
      remoteRef.startsWith('refs/heads/') ||
      (remoteRef.startsWith('refs/tags/') &&
        (tags || localTags.has(remoteRef.slice('refs/tags/'.length))))
    ) {
      continue
    }
    remoteRefs.delete(remoteRef)
  }
  // Assemble the application/x-git-upload-pack-request
  const capabilities = filterCapabilities(
    [...remoteHTTP.capabilities],
    [
      'multi_ack_detailed',
      'no-done',
      'side-band-64k',
      // Note: I removed 'thin-pack' option since our code doesn't "fatten" packfiles,
      // which is necessary for compatibility with git. It was the cause of mysterious
      // 'fatal: pack has [x] unresolved deltas' errors that plagued us for some time.
      // isomorphic-git is perfectly happy with thin packfiles in .git/objects/pack but
      // canonical git it turns out is NOT.
      'ofs-delta',
      `agent=${pkg.agent}`,
    ]
  )
  if (relative) capabilities.push('deepen-relative')
  // Start figuring out which oids from the remote we want to request
  const wants = singleBranch ? [oid] : remoteRefs.values()
  // Come up with a reasonable list of oids to tell the remote we already have
  // (preferably oids that are close ancestors of the branch heads we're fetching)
  const haveRefs = singleBranch
    ? [ref]
    : await GitRefManager.listRefs({
        fs,
        gitdir,
        filepath: `refs`,
      })
  let haves = []
  for (let ref of haveRefs) {
    try {
      ref = await GitRefManager.expand({ fs, gitdir, ref })
      const oid = await GitRefManager.resolve({ fs, gitdir, ref })
      if (await hasObject({ fs, cache, gitdir, oid })) {
        haves.push(oid)
      }
    } catch (err) {}
  }
  haves = [...new Set(haves)]
  const packsBefore = await fs.readdir(join(gitdir, 'objects/pack'))
  // A fetch that stopped before its objects were readable can leave commits in
  // .git/shallow that are not here. Do not tell the remote that we have those.
  const { found: oids, unsure } = await findShallows({
    fs,
    cache,
    gitdir,
    oids: await GitShallowManager.read({ fs, gitdir }),
  })
  // With a `have`, the server leaves out the history of that commit, and also a
  // shallow commit in it that we do not tell it about. Without, it sends all.
  if (unsure) haves = []
  const shallows = remoteHTTP.capabilities.has('shallow') ? [...oids] : []
  const packstream = writeUploadPackRequest({
    capabilities,
    wants,
    haves,
    shallows,
    depth,
    since,
    exclude,
    protocolVersion: remoteHTTP.protocolVersion,
  })
  // CodeCommit will hang up if we don't send a Content-Length header
  // so we can't stream the body.
  const packbuffer = Buffer.from(await collect(packstream))
  const raw = await GitRemoteHTTP.connect({
    http,
    onProgress,
    corsProxy,
    service: 'git-upload-pack',
    url,
    auth,
    body: [packbuffer],
    headers,
  })
  const response = await parseUploadPackResponse(raw.body)
  if (raw.headers) {
    response.headers = raw.headers
  }
  // Work out the 'shallow' and 'unshallow' commands to apply
  const added = new Set()
  for (const oid of response.shallows) {
    // server says it's shallow, but do we have the parents?
    if (!oids.has(oid) && !(await haveAllParents({ fs, cache, gitdir, oid }))) {
      added.add(oid)
    }
  }
  // We need this value later for the `clone` command.
  response.HEAD = remoteHTTP.symrefs.get('HEAD')
  // AWS CodeCommit doesn't list HEAD as a symref, but we can reverse engineer it
  // Find the SHA of the branch called HEAD
  if (response.HEAD === undefined) {
    const { oid } = GitRefManager.resolveAgainstMap({
      ref: 'HEAD',
      map: remoteRefs,
    })
    // Use the name of the first branch that's not called HEAD that has
    // the same SHA as the branch called HEAD. A tag that is only here for
    // `pruneTags` doesn't count.
    for (const [key, value] of remoteRefs.entries()) {
      if (
        key !== 'HEAD' &&
        value === oid &&
        (tags || key === fullref || !key.startsWith('refs/tags/'))
      ) {
        response.HEAD = key
        break
      }
    }
  }
  const noun = fullref.startsWith('refs/tags') ? 'tag' : 'branch'
  // Like canonical git, leave any credentials embedded in the URL out of the
  // description, because `pull` writes it into the merge commit message.
  const { url: urlWithoutAuth } = extractAuthFromUrl(url)
  response.FETCH_HEAD = {
    oid,
    description: `${noun} '${abbreviateRef(fullref)}' of ${urlWithoutAuth}`,
  }

  if (onProgress || onMessage) {
    const lines = splitLines(response.progress)
    forAwait(lines, async line => {
      if (onMessage) await onMessage(line)
      if (onProgress) {
        const matches = line.match(/([^:]*).*\((\d+?)\/(\d+?)\)/)
        if (matches) {
          await onProgress({
            phase: matches[1].trim(),
            loaded: parseInt(matches[2], 10),
            total: parseInt(matches[3], 10),
          })
        }
      }
    })
  }
  const packfile = Buffer.from(await collect(response.packfile))
  if (raw.body.error) throw raw.body.error
  const packfileSha = packfile.slice(-20).toString('hex')
  // A reply can also end early without an error. A complete reply always
  // carries a pack, and the pack ends with the SHA-1 of its contents.
  if (
    packfile.length < 32 ||
    (await shasumRange(packfile, { start: 0, end: packfile.length - 20 })) !==
      packfileSha
  ) {
    throw new ParseError('a complete packfile', `${packfile.length} bytes`)
  }
  const res = {
    defaultBranch: response.HEAD,
    fetchHead: response.FETCH_HEAD.oid,
    fetchHeadDescription: response.FETCH_HEAD.description,
  }
  if (response.headers) {
    res.headers = response.headers
  }
  // This is a quick fix for the empty .git/objects/pack/pack-.pack file error,
  // which due to the way `git-list-pack` works causes the program to hang when it tries to read it.
  // TODO: Longer term, we should actually:
  // a) NOT concatenate the entire packfile into memory (line 78),
  // b) compute the SHA of the stream except for the last 20 bytes, using the same library used in push.js, and
  // c) compare the computed SHA with the last 20 bytes of the stream before saving to disk, and throwing a "packfile got corrupted during download" error if the SHA doesn't match.
  let idx
  if (packfileSha !== '' && !emptyPackfile(packfile)) {
    res.packfile = `objects/pack/pack-${packfileSha}.pack`
    await fs.write(join(gitdir, res.packfile), packfile)
    const getExternalRefDelta = oid => readObject({ fs, cache, gitdir, oid })
    idx = await GitPackIndex.fromPack({
      pack: packfile,
      getExternalRefDelta,
      onProgress,
    })
  }
  // A fetch can stop at any of the writes below, so each leaves a repository
  // that works. The .idx makes the new objects readable: the new shallow commits
  // are in .git/shallow before it, and the old ones leave it only after it.
  // Both apply only this fetch's changes to the file as it is now, so another
  // fetch's are kept.
  const newPacks = () =>
    readNewPacks({
      fs,
      cache,
      gitdir,
      known: [...packsBefore, `pack-${packfileSha}.idx`],
    })
  if (added.size > 0) {
    await GitShallowManager.update({
      fs,
      gitdir,
      async change(shallows) {
        const packs = await newPacks()
        for (const oid of added) {
          if (!(await haveAllParents({ fs, cache, gitdir, oid, packs }))) {
            shallows.add(oid)
          }
        }
      },
    })
  }
  if (idx) {
    const fullpath = join(gitdir, res.packfile)
    await fs.write(fullpath.replace(/\.pack$/, '.idx'), await idx.toBuffer())
  }
  await GitShallowManager.update({
    fs,
    gitdir,
    async change(shallows) {
      const packs = added.size > 0 ? await newPacks() : []
      // The server knows about the commits in `oids`. Any other may be complete
      // now: one that was missing, or one that another fetch added meanwhile.
      for (const oid of shallows) {
        if (oids.has(oid)) continue
        const args = { fs, cache, gitdir, oid }
        if (await haveAllParents(added.has(oid) ? { ...args, packs } : args)) {
          shallows.delete(oid)
        }
      }
      for (const oid of response.unshallows) {
        shallows.delete(oid)
      }
    },
  })
  // Update local remote refs, now that the objects they point to are readable
  if (singleBranch) {
    const refs = new Map([[fullref, oid]])
    // But wait, maybe it was a symref, like 'HEAD'!
    // We need to save all the refs in the symref chain (sigh).
    const symrefs = new Map()
    let bail = 10
    let key = fullref
    while (bail--) {
      const value = remoteHTTP.symrefs.get(key)
      if (value === undefined) break
      symrefs.set(key, value)
      key = value
    }
    // final value must not be a symref but a real ref
    const realRef = remoteRefs.get(key)
    // There may be no ref at all if we've fetched a specific commit hash
    if (realRef) {
      refs.set(key, realRef)
    }
    const { pruned } = await GitRefManager.updateRemoteRefs({
      fs,
      gitdir,
      remote,
      refs,
      serverRefs,
      symrefs,
      tags,
      refspecs,
      prune,
    })
    if (prune) {
      res.pruned = pruned
    }
  } else {
    const { pruned } = await GitRefManager.updateRemoteRefs({
      fs,
      gitdir,
      remote,
      refs: remoteRefs,
      serverRefs,
      symrefs: remoteHTTP.symrefs,
      tags,
      refspecs,
      prune,
      pruneTags,
    })
    if (prune) {
      res.pruned = pruned
    }
  }
  return res
}

// Which of the shallow commits are here. `unsure` means that others may be here
// too, in a pack whose index cannot be read.
async function findShallows({ fs, cache, gitdir, oids }) {
  const found = new Set()
  let unsure = false
  // A read can fail once, and `git gc` can move the objects to another pack after
  // the packs were listed, so look again before a commit counts as missing.
  for (const lastTry of [false, true]) {
    const missing = new Set([...oids].filter(oid => !found.has(oid)))
    for (const oid of missing) {
      if (await hasObjectLoose({ fs, gitdir, oid })) {
        found.add(oid)
        missing.delete(oid)
      }
    }
    unsure = false
    // Listed once for all the commits, because there can be many
    const filenames = await fs.readdir(join(gitdir, 'objects/pack'))
    for (const name of filenames.filter(name => name.endsWith('.idx'))) {
      if (missing.size === 0) return { found, unsure: false }
      const filename = join(gitdir, 'objects/pack', name)
      try {
        const pack = await readPackIndex({
          fs,
          cache,
          filename,
          getExternalRefDelta: oid => readObject({ fs, cache, gitdir, oid }),
        })
        if (pack) {
          for (const oid of missing) {
            if (pack.offsets.has(oid)) {
              found.add(oid)
              missing.delete(oid)
            }
          }
        } else if (!lastTry || (await fs.lstat(filename))?.size > 0) {
          // An empty index, which a fetch that stopped can leave, has no commits
          unsure = true
        }
      } catch (err) {
        unsure = true
      }
    }
    if (missing.size === 0) unsure = false
    if (!unsure) break
  }
  return { found, unsure }
}

// The indexes of the packs that other fetches stored while this one was running.
// One that cannot be read may still be being written, so its pack does not count.
async function readNewPacks({ fs, cache, gitdir, known }) {
  const packs = []
  for (const filename of await fs.readdir(join(gitdir, 'objects/pack'))) {
    if (filename.endsWith('.idx') && !known.includes(filename)) {
      const pack = await readPackIndex({
        fs,
        cache,
        filename: join(gitdir, 'objects/pack', filename),
        getExternalRefDelta: oid => readObject({ fs, cache, gitdir, oid }),
      }).catch(() => null)
      if (pack) packs.push(pack)
    }
  }
  return packs
}

// Whether a commit and all its parents are stored, so that it is not a shallow
// boundary. With `packs`, at least one of the parents must be in one of them.
async function haveAllParents({ fs, cache, gitdir, oid, packs }) {
  // this is in a try/catch mostly because my old test fixtures are missing objects
  try {
    const { object } = await readObject({ fs, cache, gitdir, oid })
    const parents = new GitCommit(object).headers().parent
    const hasParents = await Promise.all(
      parents.map(oid => hasObject({ fs, cache, gitdir, oid }))
    )
    return (
      hasParents.every(has => has) &&
      (!packs || parents.some(oid => packs.some(p => p.offsets.has(oid))))
    )
  } catch (err) {
    return false
  }
}
