// @ts-check
import '../typedefs.js'

import { GitRemoteHTTP } from '../managers/GitRemoteHTTP.js'
import { parseListRefsResponse } from '../wire/parseListRefsResponse.js'
import { writeListRefsRequest } from '../wire/writeListRefsRequest.js'

/**
 * Gets the refs with protocol version 2, and returns what the ref advertisement of version 1 has.
 *
 * @param {object} args
 * @param {HttpClient} args.http
 * @param {string} [args.corsProxy]
 * @param {string} args.url
 * @param {GitAuth} args.auth
 * @param {Object<string, string>} args.headers
 * @param {Object<string, string | true>} args.capabilities2
 * @param {string[]} args.prefix
 *
 * @returns {Promise<{ capabilities: Set<string>, refs: Map<string, string>, symrefs: Map<string, string> }>}
 */
export async function _listRemoteRefs({
  http,
  corsProxy,
  url,
  auth,
  headers,
  capabilities2,
  prefix,
}) {
  const capabilities = new Set(['ofs-delta'])
  const features = `${capabilities2.fetch}`.split(' ')
  if (features.includes('filter')) capabilities.add('filter')
  if (features.includes('shallow')) {
    capabilities.add('shallow')
    capabilities.add('deepen-since')
    capabilities.add('deepen-not')
    capabilities.add('deepen-relative')
  }
  const res = await GitRemoteHTTP.connect({
    http,
    corsProxy,
    service: 'git-upload-pack',
    url,
    auth,
    headers,
    body: await writeListRefsRequest({ prefix, symrefs: true }),
  })
  const refs = new Map()
  const symrefs = new Map()
  for (const { ref, oid, target } of await parseListRefsResponse(res.body)) {
    refs.set(ref, oid)
    // Version 1 only announces the target of HEAD
    if (target && ref === 'HEAD') {
      symrefs.set(ref, target)
      refs.set(target, oid)
    }
  }
  return { capabilities, refs, symrefs }
}
