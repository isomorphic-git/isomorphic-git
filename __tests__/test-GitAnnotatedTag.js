/* eslint-env node, browser, jasmine */
import { GitAnnotatedTag } from 'isomorphic-git/internal-apis'

const tagString = `object af4d84a6a9fa7a74acdad07fddf9f17ff3a974ae
type commit
tag v0.0.9
tagger Will Hilton <wmhilton@gmail.com> 1507071414 -0400

0.0.9
-----BEGIN PGP SIGNATURE-----
Version: GnuPG v1

iQIcBAABAgAGBQJZ1BW2AAoJEJYJuKWSi6a5S6EQAJQkK+wIXijDf4ZfVeP1E7Be
aDDdOLga0/gj5p2p081TLLlaKKLcYj2pub8BfFVpEmvT0QRaKaMb+wAtO5PBHTbn
y2s3dCmqqAPQa0AXrChverKomK/gUYZfFzckS8GaJTiw2RyvheXOLOEGSLTHOwy2
wjP8KxGOWfHlXZEhn/Z406OlcYMzMSL70H26pgyggSTe5RNfpXEBAgWmIAA51eEM
9tF9xuijc0mlr6vzxYVmfwat4u38nrwX7JvWp2CvD/qwILMAYGIcZqRXK5jWHemD
/x5RtUGU4cr47++FD3N3zBWx0dBiCMNUwT/v68kmhrBVX20DhcC6UX38yf1sdDfZ
yapht2+TakKQuw/T/K/6bFjoa8MIHdAx7WCnMV84M0qfMr+e9ImeH5Hj592qw4Gh
vSY80gKslkXjRnVes7VHXoL/lVDvCM2VNskWTTLGHqt+rIvSXNFGP05OGtdFYu4d
K9oFVEoRPFTRSeF/9EztyeLb/gtSdBmWP2AhZn9ip0a7rjbyv5yeayZTsedoUfe5
o8cB++UXreD+h3c/F6mTRs8aVELhQTZNZ677PY71HJKsCLbQJAd4n+gS1n8Y/7wv
Zp4YxnShDkMTV3rxZc27vehq2g9gKJzQsueLyZPJTzCHqujumiLbdYV4i4X4CZjy
dBWrLc3kdnemrlhSRzR2
=PrR1
-----END PGP SIGNATURE-----
`

const tagObject = {
  object: 'af4d84a6a9fa7a74acdad07fddf9f17ff3a974ae',
  type: 'commit',
  tag: 'v0.0.9',
  tagger: {
    name: 'Will Hilton',
    email: 'wmhilton@gmail.com',
    timestamp: 1507071414,
    timezoneOffset: 240,
  },
  message: '0.0.9',
  gpgsig: `-----BEGIN PGP SIGNATURE-----
Version: GnuPG v1

iQIcBAABAgAGBQJZ1BW2AAoJEJYJuKWSi6a5S6EQAJQkK+wIXijDf4ZfVeP1E7Be
aDDdOLga0/gj5p2p081TLLlaKKLcYj2pub8BfFVpEmvT0QRaKaMb+wAtO5PBHTbn
y2s3dCmqqAPQa0AXrChverKomK/gUYZfFzckS8GaJTiw2RyvheXOLOEGSLTHOwy2
wjP8KxGOWfHlXZEhn/Z406OlcYMzMSL70H26pgyggSTe5RNfpXEBAgWmIAA51eEM
9tF9xuijc0mlr6vzxYVmfwat4u38nrwX7JvWp2CvD/qwILMAYGIcZqRXK5jWHemD
/x5RtUGU4cr47++FD3N3zBWx0dBiCMNUwT/v68kmhrBVX20DhcC6UX38yf1sdDfZ
yapht2+TakKQuw/T/K/6bFjoa8MIHdAx7WCnMV84M0qfMr+e9ImeH5Hj592qw4Gh
vSY80gKslkXjRnVes7VHXoL/lVDvCM2VNskWTTLGHqt+rIvSXNFGP05OGtdFYu4d
K9oFVEoRPFTRSeF/9EztyeLb/gtSdBmWP2AhZn9ip0a7rjbyv5yeayZTsedoUfe5
o8cB++UXreD+h3c/F6mTRs8aVELhQTZNZ677PY71HJKsCLbQJAd4n+gS1n8Y/7wv
Zp4YxnShDkMTV3rxZc27vehq2g9gKJzQsueLyZPJTzCHqujumiLbdYV4i4X4CZjy
dBWrLc3kdnemrlhSRzR2
=PrR1
-----END PGP SIGNATURE-----
`,
}

describe('GitAnnotatedTag', () => {
  it('parse', async () => {
    const tag = GitAnnotatedTag.from(tagString)
    expect(tag.parse()).toEqual(tagObject)
  })

  it('render', async () => {
    const tag = GitAnnotatedTag.from(tagObject)
    expect(tag.render()).toEqual(tagString)
  })

  it('separates the signature from the message in every format git reads', () => {
    for (const format of [
      'PGP SIGNATURE',
      'PGP MESSAGE',
      'SIGNED MESSAGE',
      'SSH SIGNATURE',
    ]) {
      const gpgsig = `-----BEGIN ${format}-----\nc2lnbmF0dXJl\n-----END ${format}-----\n`
      const tag = GitAnnotatedTag.from({ ...tagObject, gpgsig })
      expect(tag.parse()).toEqual({ ...tagObject, gpgsig })
      expect(tag.payload() + gpgsig).toEqual(tag.render())
    }
  })

  it('uses the last signature when the message quotes another one', () => {
    for (const quoted of ['PGP', 'SSH']) {
      const message = `Quote:\n\n-----BEGIN ${quoted} SIGNATURE-----\ncXVvdGVk\n-----END ${quoted} SIGNATURE-----\n\nEnd of quote`
      for (const format of ['PGP', 'SSH']) {
        const gpgsig = `-----BEGIN ${format} SIGNATURE-----\nc2lnbmF0dXJl\n-----END ${format} SIGNATURE-----\n`
        const tag = GitAnnotatedTag.from({ ...tagObject, message, gpgsig })
        expect(tag.message()).toEqual(message)
        expect(tag.gpgsig()).toEqual(gpgsig)
      }
    }
  })

  it('ignores a signature marker that is not at the start of a line', () => {
    const message = 'See -----BEGIN SSH SIGNATURE----- here\n'
    const tag = GitAnnotatedTag.from({ ...tagObject, message, gpgsig: '' })
    expect(tag.message()).toEqual(message)
    expect(tag.gpgsig()).toBeUndefined()
  })

  it('keeps the stored line endings in the payload of a signed tag', () => {
    const message = 'Line one\r\nLine two\r\n\r'
    for (const format of ['PGP', 'SSH']) {
      const gpgsig = `-----BEGIN ${format} SIGNATURE-----\nc2lnbmF0dXJl\n-----END ${format} SIGNATURE-----\n`
      const tag = GitAnnotatedTag.from({ ...tagObject, message, gpgsig })
      expect(tag.payload() + gpgsig).toEqual(tag.render())
      expect(tag.message()).toEqual('Line one\nLine two\n')
    }
  })

  it('returns an empty message when the tag has none', () => {
    const headers = tagString.slice(0, tagString.indexOf('\n\n') + 2)
    const gpgsig = `-----BEGIN SSH SIGNATURE-----\nc2lnbmF0dXJl\n-----END SSH SIGNATURE-----\n`
    expect(GitAnnotatedTag.from(headers).message()).toEqual('')
    for (const signature of [gpgsig, tagObject.gpgsig]) {
      const tag = GitAnnotatedTag.from(headers + signature)
      expect(tag.message()).toEqual('')
      expect(tag.gpgsig()).toEqual(signature)
      expect(tag.payload()).toEqual(headers)
    }
  })

  it('signs the whole message of a new tag that quotes a signature', async () => {
    for (const quoted of [
      'PGP SIGNATURE',
      'PGP MESSAGE',
      'SIGNED MESSAGE',
      'SSH SIGNATURE',
    ]) {
      const message = `Quote:\n\n-----BEGIN ${quoted}-----\ncXVvdGVk\n-----END ${quoted}-----\n\nEnd of quote\n`
      const signature = `-----BEGIN SSH SIGNATURE-----\nc2lnbmF0dXJl\n-----END SSH SIGNATURE-----\n`
      const tag = GitAnnotatedTag.from({
        ...tagObject,
        message,
        gpgsig: undefined,
      })
      expect(tag.message()).toEqual(message)
      expect(tag.gpgsig()).toBeUndefined()
      let signedPayload
      const sign = ({ payload }) => {
        signedPayload = payload
        return { signature }
      }
      const signed = await GitAnnotatedTag.sign(tag, sign, 'key')
      expect(signedPayload).toContain(message)
      expect(signed.message()).toEqual(message)
      expect(signed.gpgsig()).toEqual(signature)
      expect(signed.payload()).toEqual(signedPayload)
    }
  })

  it('replaces an SSH signature when signing again', async () => {
    const gpgsig = `-----BEGIN SSH SIGNATURE-----\nb2xk\n-----END SSH SIGNATURE-----\n`
    const signature = gpgsig.replace('b2xk', 'bmV3')
    const tag = GitAnnotatedTag.from({ ...tagObject, gpgsig })
    const signed = await GitAnnotatedTag.sign(tag, () => ({ signature }), 'key')
    expect(signed.render()).toEqual(tag.payload() + signature)
    expect(signed.parse()).toEqual({ ...tagObject, gpgsig: signature })
  })

  it('keeps the first object, type, tag and tagger headers', async () => {
    const tag = GitAnnotatedTag.from(
      `object 9144a97b79c162e6d5a08cb490848352c41b9ea1
type commit
tag v1.0.0
tagger Alice <alice@example.com> 1 +0000
object b7fa5f8d01d995c9b86c0ef2cf18742097fb2255
type tree
tag v2.0.0
tagger Bob <bob@example.com> 2 +0000

message
`
    )
    const { object, type, tag: tagName, tagger } = tag.parse()
    expect(object).toEqual('9144a97b79c162e6d5a08cb490848352c41b9ea1')
    expect(type).toEqual('commit')
    expect(tagName).toEqual('v1.0.0')
    expect(tagger.email).toEqual('alice@example.com')
  })
})
