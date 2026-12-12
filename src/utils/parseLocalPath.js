/**
 * Returns the filesystem path for a local repository location, or null if
 * the url is not a local path.
 *
 * Canonical git accepts local paths as clone/fetch/pull sources, e.g.
 * `/path/to/repo`, `./repo`, `../repo`, `repo`, a Windows drive path such
 * as `C:\repo`, and `file://` URLs. Anything with another scheme
 * (`https://`, `foobar://`), an explicit transport (`http::https://`), a
 * scp-like address (`git@host:path`), or a colon before the first slash
 * (`oid:...`, `host:path`) is not a local path and returns null here.
 *
 * @param {string} url
 * @returns {string|null}
 */
export function parseLocalPath(url) {
  if (typeof url !== 'string' || url.length === 0) return null
  if (/^file:/i.test(url)) {
    return parseFileUrl(url)
  }
  if (/^\w+:\/\//.test(url) || /^\w+::/.test(url)) return null
  if (/^[^/@:]+@[^/@:]+:/.test(url)) return null
  // Windows drive paths: `C:\repo`, `C:/repo`, or drive-relative `C:repo`.
  if (/^[a-zA-Z]:/.test(url)) {
    return url.replace(/\\/g, '/')
  }
  if (url.startsWith('\\\\')) {
    return url.replace(/\\/g, '/')
  }
  if (
    url.startsWith('/') ||
    url.startsWith('./') ||
    url.startsWith('../') ||
    url.startsWith('.\\') ||
    url.startsWith('..\\') ||
    url === '.' ||
    url === '..' ||
    url.startsWith('~/') ||
    url.startsWith('~\\')
  ) {
    return url
  }
  // A colon before the first slash makes this a scheme or a scp-like
  // address rather than a plain relative path (see `oid:...` in tests).
  const colon = url.indexOf(':')
  if (colon !== -1) {
    const separators = [url.indexOf('/'), url.indexOf('\\')].filter(
      index => index !== -1
    )
    if (separators.length === 0 || colon < Math.min(...separators)) {
      return null
    }
  }
  // Plain relative paths: `repo`, `repo/subdir`, `foo.git`.
  return url
}

function parseFileUrl(url) {
  let rest = url.slice('file:'.length)
  if (rest.startsWith('//')) {
    rest = rest.slice(2)
    if (rest.startsWith('localhost/')) {
      rest = rest.slice('localhost'.length)
    } else if (rest === 'localhost') {
      rest = '/'
    } else if (!rest.startsWith('/')) {
      // `file://host/path` names a host we cannot use; treat the rest as
      // a rooted path so `file://tmp/repo` still resolves to `/tmp/repo`.
      rest = `/${rest}`
    }
  }
  // `file:///C:/repo` becomes `/C:/repo`; drop the slash before the drive.
  rest = rest.replace(/^\/(?=[a-zA-Z]:)/, '')
  if (/^[a-zA-Z]:/.test(rest)) {
    rest = rest.replace(/\\/g, '/')
  }
  try {
    rest = decodeURIComponent(rest)
  } catch (_) {
    // Keep the undecoded path if it is not valid percent-encoding.
  }
  return rest.length === 0 ? '/' : rest
}
