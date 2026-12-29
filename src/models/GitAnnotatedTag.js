import { InternalError } from '../errors/InternalError.js'
import { formatAuthor } from '../utils/formatAuthor.js'
import { normalizeNewlines } from '../utils/normalizeNewlines.js'
import { parseAuthor } from '../utils/parseAuthor.js'

// The lines git accepts as the start of a signature: OpenPGP, X.509 and SSH.
const SIGNATURE_STARTS = [
  '-----BEGIN PGP SIGNATURE-----',
  '-----BEGIN PGP MESSAGE-----',
  '-----BEGIN SIGNED MESSAGE-----',
  '-----BEGIN SSH SIGNATURE-----',
]

export class GitAnnotatedTag {
  constructor(tag) {
    if (typeof tag === 'string') {
      this._tag = tag
    } else if (Buffer.isBuffer(tag)) {
      this._tag = tag.toString('utf8')
    } else if (typeof tag === 'object') {
      this._tag = GitAnnotatedTag.render(tag)
      // Without a gpgsig, a signature in the message is only a quote.
      this._unsigned = !tag.gpgsig
    } else {
      throw new InternalError(
        'invalid type passed to GitAnnotatedTag constructor'
      )
    }
  }

  static from(tag) {
    return new GitAnnotatedTag(tag)
  }

  static render(obj) {
    return `object ${obj.object}
type ${obj.type}
tag ${obj.tag}
tagger ${formatAuthor(obj.tagger)}

${obj.message}
${obj.gpgsig ? obj.gpgsig : ''}`
  }

  justHeaders() {
    return this._tag.slice(0, this._tag.indexOf('\n\n'))
  }

  message() {
    const tag = this.withoutSignature()
    const end = tag.indexOf('\n\n')
    // With an empty message, no blank line is left after the headers.
    return end === -1 ? '' : tag.slice(end + 2)
  }

  parse() {
    return Object.assign(this.headers(), {
      message: this.message(),
      gpgsig: this.gpgsig(),
    })
  }

  render() {
    return this._tag
  }

  headers() {
    const headers = this.justHeaders().split('\n')
    const hs = []
    for (const h of headers) {
      if (h[0] === ' ') {
        // combine with previous header (without space indent)
        hs[hs.length - 1] += '\n' + h.slice(1)
      } else {
        hs.push(h)
      }
    }
    const obj = {}
    const seen = new Set()
    for (const h of hs) {
      const key = h.slice(0, h.indexOf(' '))
      const value = h.slice(h.indexOf(' ') + 1)
      // A tag header may appear only once, so the first occurrence wins, the
      // way canonical git reads them. Keeping the last one instead would make a
      // tag with a duplicate `object` header point at a different target here
      // than in git, under the same oid.
      if (!seen.has(key)) {
        seen.add(key)
        obj[key] = value
      }
    }
    if (obj.tagger) {
      obj.tagger = parseAuthor(obj.tagger)
    }
    if (obj.committer) {
      obj.committer = parseAuthor(obj.committer)
    }
    return obj
  }

  /**
   * Index of the newline before the signature, or -1 if the tag isn't signed.
   * Like git, use the last match, because the message can quote a signature.
   */
  signatureIndex() {
    if (this._unsigned) return -1
    return Math.max(
      ...SIGNATURE_STARTS.map(start => this._tag.lastIndexOf('\n' + start))
    )
  }

  withoutSignature() {
    const index = this.signatureIndex()
    if (index === -1) return normalizeNewlines(this._tag)
    return this._tag.slice(0, index).replace(/\r/g, '')
  }

  gpgsig() {
    const index = this.signatureIndex()
    if (index === -1) return
    return normalizeNewlines(this._tag.slice(index + 1))
  }

  payload() {
    const index = this.signatureIndex()
    if (index === -1) return this.withoutSignature() + '\n'
    // The signature covers the stored bytes, so don't normalize them.
    return this._tag.slice(0, index + 1)
  }

  toObject() {
    return Buffer.from(this._tag, 'utf8')
  }

  static async sign(tag, sign, secretKey) {
    const payload = tag.payload()
    let { signature } = await sign({ payload, secretKey })
    // renormalize the line endings to the one true line-ending
    signature = normalizeNewlines(signature)
    const signedTag = payload + signature
    // return a new tag object
    return GitAnnotatedTag.from(signedTag)
  }
}
