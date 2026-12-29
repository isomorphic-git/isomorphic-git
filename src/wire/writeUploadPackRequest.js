import { GitPktLine } from '../models/GitPktLine.js'
import { pkg } from '../utils/pkg.js'

export function writeUploadPackRequest({
  capabilities = [],
  wants = [],
  haves = [],
  shallows = [],
  depth = null,
  since = null,
  exclude = [],
  filter = undefined,
  protocolVersion = 1,
}) {
  const packstream = []
  wants = [...new Set(wants)] // remove duplicates
  let firstLineCapabilities = ` ${capabilities.join(' ')}`
  if (protocolVersion === 2) {
    packstream.push(GitPktLine.encode('command=fetch\n'))
    packstream.push(GitPktLine.encode(`agent=${pkg.agent}\n`))
    packstream.push(GitPktLine.delim())
    for (const capability of capabilities) {
      packstream.push(GitPktLine.encode(`${capability}\n`))
    }
    firstLineCapabilities = ''
  }
  for (const oid of wants) {
    packstream.push(GitPktLine.encode(`want ${oid}${firstLineCapabilities}\n`))
    firstLineCapabilities = ''
  }
  for (const oid of shallows) {
    packstream.push(GitPktLine.encode(`shallow ${oid}\n`))
  }
  if (depth !== null) {
    packstream.push(GitPktLine.encode(`deepen ${depth}\n`))
  }
  if (since !== null) {
    packstream.push(
      GitPktLine.encode(`deepen-since ${Math.floor(since.valueOf() / 1000)}\n`)
    )
  }
  for (const oid of exclude) {
    packstream.push(GitPktLine.encode(`deepen-not ${oid}\n`))
  }
  if (filter) {
    packstream.push(GitPktLine.encode(`filter ${filter}\n`))
  }
  if (protocolVersion === 1) packstream.push(GitPktLine.flush())
  for (const oid of haves) {
    packstream.push(GitPktLine.encode(`have ${oid}\n`))
  }
  packstream.push(GitPktLine.encode(`done\n`))
  if (protocolVersion === 2) packstream.push(GitPktLine.flush())
  return packstream
}
