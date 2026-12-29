// @ts-check
import '../typedefs.js'

import { MissingParameterError } from '../errors/MissingParameterError.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitRemoteManager } from '../managers/GitRemoteManager.js'
import { GitPackIndex } from '../models/GitPackIndex.js'
import { listMissingObjects } from '../storage/listMissingObjects.js'
import { verifyPackfile } from '../storage/readObjectPacked.js'
import { forgetPackIndex } from '../storage/readPackIndex.js'
import { addCredentialUsername } from '../utils/addCredentialUsername.js'
import { collect } from '../utils/collect.js'
import { filterCapabilities } from '../utils/filterCapabilities.js'
import { pkg } from '../utils/pkg.js'
import { parseUploadPackResponse } from '../wire/parseUploadPackResponse.js'
import { writeUploadPackRequest } from '../wire/writeUploadPackRequest.js'

/**
 * Fetch the blobs that a partial clone left out, all at once. In another repository this does nothing.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {HttpClient} [args.http]
 * @param {ProgressCallback} [args.onProgress]
 * @param {AuthCallback} [args.onAuth]
 * @param {AuthFailureCallback} [args.onAuthFailure]
 * @param {AuthSuccessCallback} [args.onAuthSuccess]
 * @param {string} args.gitdir
 * @param {string} [args.remote]
 * @param {string} [args.url] - Without it, they come from the partial clone remote in the config
 * @param {string} [args.corsProxy]
 * @param {Object<string, string>} [args.headers] - Sent only to `headersUrl`
 * @param {string} [args.headersUrl] - The default is `url`, or the URL of `remote` without one
 * @param {1 | 2} [args.protocolVersion = 1]
 * @param {() => string[] | Promise<string[]>} args.listOids
 *
 * @returns {Promise<boolean>} Whether some were missing
 */
export async function _fetchMissingBlobs({
  fs,
  cache,
  http,
  onProgress,
  onAuth,
  onAuthSuccess,
  onAuthFailure,
  gitdir,
  remote = 'origin',
  url: _url,
  corsProxy,
  headers: _headers = {},
  headersUrl,
  protocolVersion = 1,
  listOids,
}) {
  const config = await GitConfigManager.get({ fs, gitdir })
  const promisorUrl = await findPromisorUrl({ config, remote })
  if (!promisorUrl && !(await hasPromisorPack({ fs, gitdir }))) return false
  const oids = await listOids()
  if (oids.length === 0) return false
  const missing = await listMissingObjects({ fs, cache, gitdir, oids })
  if (missing.length === 0) return false
  const url = _url || promisorUrl
  if (!url) throw new MissingParameterError('url')
  if (!http) throw new MissingParameterError('http')
  if (corsProxy === undefined) corsProxy = await config.get('http.corsProxy')
  // They can hold credentials, so another remote must not get them
  const isForUrl =
    url === (headersUrl || _url || (await config.get(`remote.${remote}.url`)))
  const headers = isForUrl ? { ..._headers } : {}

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
  if (remoteHTTP.protocolVersion !== 2) {
    // The server only knows version 1, so do not ask for version 2 again
    delete headers['Git-Protocol']
  }
  const packstream = writeUploadPackRequest({
    capabilities: filterCapabilities(
      [...(remoteHTTP.capabilities ?? ['ofs-delta'])],
      ['side-band-64k', 'ofs-delta', `agent=${pkg.agent}`]
    ),
    wants: missing,
    protocolVersion: remoteHTTP.protocolVersion,
  })
  const raw = await GitRemoteHTTP.connect({
    http,
    onProgress,
    corsProxy,
    service: 'git-upload-pack',
    url,
    auth: remoteHTTP.auth,
    body: [Buffer.from(await collect(packstream))],
    headers,
  })
  const response = await parseUploadPackResponse(raw.body)
  const packfile = Buffer.from(await collect(response.packfile))
  const error = raw.body.error || response.packfile.error
  if (error) throw error
  if (packfile.length === 0) throw new NotFoundError(missing[0])
  const packfileSha = packfile.slice(-20).toString('hex')
  await verifyPackfile(packfile, packfileSha)
  const idx = await GitPackIndex.fromPack({ pack: packfile, onProgress })
  for (const oid of missing) {
    if (!idx.offsets.has(oid)) throw new NotFoundError(oid)
  }
  const path = `${gitdir}/objects/pack/pack-${packfileSha}`
  await fs.write(`${path}.pack`, packfile)
  await fs.write(`${path}.promisor`, '')
  await fs.write(`${path}.idx`, await idx.toBuffer())
  forgetPackIndex({ cache, filename: `${path}.idx` })
  return true
}

async function findPromisorUrl({ config, remote }) {
  for (const name of [remote, ...(await config.getSubsections('remote'))]) {
    const url = await config.get(`remote.${name}.url`)
    if (url && (await config.get(`remote.${name}.promisor`))) return url
  }
}

async function hasPromisorPack({ fs, gitdir }) {
  const names = (await fs.readdir(`${gitdir}/objects/pack`)) || []
  return names.some(name => name.endsWith('.promisor'))
}
