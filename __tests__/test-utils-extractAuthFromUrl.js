/* eslint-env node, browser, jasmine */
import { extractAuthFromUrl } from 'isomorphic-git/internal-apis'

describe('utils/extractAuthFromUrl', () => {
  it('returns the url untouched when there are no credentials', () => {
    const { url, auth } = extractAuthFromUrl(
      'https://github.com/isomorphic-git/isomorphic-git.git'
    )
    expect(url).toEqual('https://github.com/isomorphic-git/isomorphic-git.git')
    expect(auth).toEqual({})
  })

  it('splits a username and password', () => {
    const { url, auth } = extractAuthFromUrl(
      'https://user:pass@github.com/owner/repo.git'
    )
    expect(url).toEqual('https://github.com/owner/repo.git')
    expect(auth).toEqual({ username: 'user', password: 'pass' })
  })

  it('keeps a colon that belongs to the password', () => {
    const { url, auth } = extractAuthFromUrl(
      'https://user:pa:ss:word@github.com/owner/repo.git'
    )
    expect(url).toEqual('https://github.com/owner/repo.git')
    expect(auth).toEqual({ username: 'user', password: 'pa:ss:word' })
  })

  it('reads a username with no password', () => {
    const { url, auth } = extractAuthFromUrl(
      'https://token@github.com/owner/repo.git'
    )
    expect(url).toEqual('https://github.com/owner/repo.git')
    expect(auth).toEqual({ username: 'token', password: undefined })
  })

  it('reads an empty password', () => {
    const { auth } = extractAuthFromUrl(
      'https://user:@github.com/owner/repo.git'
    )
    expect(auth).toEqual({ username: 'user', password: '' })
  })

  it('reads credentials from an uppercase scheme', () => {
    const { url, auth } = extractAuthFromUrl(
      'HTTPS://user:pass@github.com/owner/repo.git'
    )
    expect(url).toEqual('HTTPS://github.com/owner/repo.git')
    expect(auth).toEqual({ username: 'user', password: 'pass' })
  })

  it('percent-decodes the credentials', () => {
    const { auth } = extractAuthFromUrl(
      'https://us%40er:100%25@github.com/owner/repo.git'
    )
    expect(auth).toEqual({ username: 'us@er', password: '100%' })
  })

  it('keeps a lone percent sign that cannot be decoded', () => {
    const { auth } = extractAuthFromUrl(
      'https://user:100%@github.com/owner/repo.git'
    )
    expect(auth).toEqual({ username: 'user', password: '100%' })
  })

  it('leaves the rest of the url exactly as written', () => {
    for (const [given, expected] of [
      [
        'https://user:pass@github.com:443/owner/repo.git',
        'https://github.com:443/owner/repo.git',
      ],
      [
        'https://user:pass@GitHub.com/owner/repo.git',
        'https://GitHub.com/owner/repo.git',
      ],
      ['https://user:pass@github.com', 'https://github.com'],
      [
        'https://user:pass@github.com/owner/repo.git?a=b#c',
        'https://github.com/owner/repo.git?a=b#c',
      ],
    ]) {
      expect(extractAuthFromUrl(given).url).toEqual(expected)
    }
  })

  it('ignores an @ that belongs to the query or the fragment', () => {
    for (const url of [
      'https://github.com?account=user@example.com',
      'https://github.com#user@example.com',
    ]) {
      const extracted = extractAuthFromUrl(url)
      expect(extracted.url).toEqual(url)
      expect(extracted.auth).toEqual({})
    }
  })

  it('keeps the request on the host the URL parser reports when a backslash ends the authority', () => {
    const raw = 'https://user:secret@github.com\\@evil.example/repo.git'
    const { url, auth } = extractAuthFromUrl(raw)
    const requested = new URL(url)
    expect(requested.hostname).toEqual(new URL(raw).hostname)
    expect(requested.username).toEqual('')
    expect(requested.password).toEqual('')
    expect(url.includes('\\')).toBe(false)
    expect(auth).toEqual({ username: 'user', password: 'secret' })
  })

  it('keeps a username-only token on the parser host when a backslash ends the authority', () => {
    const raw = 'https://token@github.com\\@evil.example/repo.git'
    const { url, auth } = extractAuthFromUrl(raw)
    expect(new URL(url).hostname).toEqual('github.com')
    expect(new URL(url).username).toEqual('')
    expect(auth).toEqual({ username: 'token', password: undefined })
  })

  it('preserves an uppercase scheme when a backslash ends the authority', () => {
    const raw = 'HTTPS://user:pass@github.com\\@evil.example/repo.git'
    const { url, auth } = extractAuthFromUrl(raw)
    expect(url.startsWith('HTTPS://')).toBe(true)
    expect(new URL(url).hostname).toEqual('github.com')
    expect(auth).toEqual({ username: 'user', password: 'pass' })
  })

  it('normalizes a backslash in an http url that has no credentials', () => {
    const raw = 'https://github.com\\@evil.example/repo.git'
    const { url, auth } = extractAuthFromUrl(raw)
    expect(auth).toEqual({})
    expect(url.includes('\\')).toBe(false)
    expect(new URL(url).hostname).toEqual(new URL(raw).hostname)
  })

  it('keeps credentials when backslashes follow the scheme', () => {
    const raw = 'https://\\\\user:pw@github.com/repo.git'
    const { url, auth } = extractAuthFromUrl(raw)
    expect(new URL(url).hostname).toEqual('github.com')
    expect(new URL(url).username).toEqual('')
    expect(new URL(url).password).toEqual('')
    expect(auth).toEqual({ username: 'user', password: 'pw' })
  })

  it('leaves a backslash in the query and the fragment', () => {
    const raw = 'https://github.com/owner/repo.git?x=a\\b#f\\g'
    const { url, auth } = extractAuthFromUrl(raw)
    expect(url).toEqual(raw)
    expect(auth).toEqual({})
  })

  it('matches what the WHATWG URL parser reads', () => {
    for (const url of [
      'https://user:pass@github.com/owner/repo.git',
      'https://user:pa:ss@github.com/owner/repo.git',
      'https://user:@github.com/owner/repo.git',
    ]) {
      const { auth } = extractAuthFromUrl(url)
      const parsed = new URL(url)
      expect(auth.username).toEqual(parsed.username)
      // The URL parser percent-encodes a colon on the way out.
      expect(auth.password).toEqual(decodeURIComponent(parsed.password))
    }
  })
})
