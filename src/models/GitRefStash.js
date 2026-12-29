import { formatAuthor } from '../utils/formatAuthor.js'

const NULL_OID = '0000000000000000000000000000000000000000'

export class GitRefStash {
  // constructor removed

  static createStashReflogEntry(author, stashCommit, message) {
    // An entry is one line, so line breaks in the message become spaces
    const oneLine = message.replace(/\s+/g, ' ').trim()
    return `${NULL_OID} ${stashCommit} ${formatAuthor(author)}\t${oneLine}`
  }

  /**
   * Render the reflog the way canonical git needs it: each entry starts with the
   * oid of the entry before it, and the email address is between `<` and `>`.
   * Older versions of isomorphic-git wrote entries without both.
   *
   * @param {string[]} entries - The oldest entry first
   * @returns {string}
   */
  static renderStashReflog(entries) {
    let previousOid = NULL_OID
    return entries
      .map(entry => {
        const oid = entry.slice(41, 81)
        const rest = entry
          .slice(82)
          .replace(/^(\S*) ([^\s<>]*) (\d+ [+-]\d+\t)/, '$1 <$2> $3')
        const line = `${previousOid} ${oid} ${rest}\n`
        previousOid = oid
        return line
      })
      .join('')
  }

  static getStashReflogEntry(reflogString, parsed = false) {
    const reflogLines = reflogString.split('\n')
    const entries = reflogLines
      // Skip lines that are not entries. Older versions wrote them when the
      // message had more than one line.
      .filter(line => /^[0-9a-f]{40} [0-9a-f]{40} /.test(line))
      .reverse()
      .map((line, idx) =>
        parsed ? `stash@{${idx}}: ${line.split('\t')[1]}` : line
      )
    return entries
  }
}
