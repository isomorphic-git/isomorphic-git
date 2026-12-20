// The `@` that ends the credentials is the last one in the authority, and the
// scheme is matched case-insensitively: `HTTPS://user:pass@host/x` is a URL
// like any other, and leaving the credentials in it is what `fetch` rejects.
// The authority ends at the first `/`, `\`, `?`, or `#`. WHATWG treats `\` as
// `/` in an http(s) URL, so a backslash has to end the match the same way a
// slash does. An `@` that lives in a query or a fragment is left where it is.
const CREDENTIALS = /^(https?:\/\/)([^/?#\\]+)@/i

export function extractAuthFromUrl(url) {
  // For whatever reason, the `fetch` API does not convert credentials embedded in the URL
  // into Basic Authentication headers automatically. Instead it throws an error!
  // So we must manually parse the URL, rip out the user:password portion if it is present
  // and compute the Authorization header.
  // Normalize before the match. A backslash run right after the scheme is part
  // of the `//`, and `\` in the path is `/`. The query and fragment keep `\`.
  url = normalizeHttpBackslash(url)
  const credentials = url.match(CREDENTIALS)
  // Cut the userinfo out of the original string rather than serializing the
  // parsed URL: that serialization would drop an explicit `:443` and append a
  // slash to a URL that has no path, and this return value is what the request
  // goes out against.
  if (credentials == null) return { url, auth: {} }
  return {
    url: url.replace(CREDENTIALS, '$1'),
    auth: parseUserinfo(url, credentials[2]),
  }
}

// In an http(s) URL, WHATWG skips any run of `/` and `\` after the scheme and
// reads `\` as `/` up to the query.
function normalizeHttpBackslash(url) {
  const match = /^(https?:)[\\/]*([^?#]*)/i.exec(url)
  if (match == null) return url
  return (
    match[1] + '//' + match[2].replace(/\\/g, '/') + url.slice(match[0].length)
  )
}

function parseUserinfo(url, userpass) {
  // `URL` splits the two halves the way the platform does, so the first colon
  // separates them and any later one stays in the password. Only the split is
  // taken from it, for the reason above.
  const parsed = parseUrl(url)
  // A password is absent, not empty, when no colon was written at all. `URL`
  // reports `''` for both, and the difference is worth keeping.
  const hasPassword = userpass.indexOf(':') !== -1

  if (parsed !== null) {
    return {
      username: decodeUserinfo(parsed.username),
      password: hasPassword ? decodeUserinfo(parsed.password) : undefined,
    }
  }

  // No `URL` to parse with, or it rejected a string the expression above
  // accepted. Split on the first colon by hand, without the percent-decoding.
  const separatorIndex = userpass.indexOf(':')
  return {
    username: hasPassword ? userpass.slice(0, separatorIndex) : userpass,
    password: hasPassword ? userpass.slice(separatorIndex + 1) : undefined,
  }
}

function parseUrl(url) {
  if (typeof URL !== 'function') return null
  try {
    return new URL(url)
  } catch (_) {
    return null
  }
}

// `URL` hands back the userinfo still percent-encoded, so `p:ss` arrives as
// `p%3Ass` and has to be decoded before it reaches the Authorization header. A
// lone `%` is not something the parser encodes, and it makes the decode throw,
// so the raw value stands in whenever the decode fails.
function decodeUserinfo(value) {
  try {
    return decodeURIComponent(value)
  } catch (_) {
    return value
  }
}
