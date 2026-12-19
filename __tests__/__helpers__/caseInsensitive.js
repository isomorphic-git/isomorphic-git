/* eslint-env node, browser, jasmine, jest */

// From the call on, `fs` acts like a case-insensitive file system (the
// default on macOS and Windows) whatever the disk is: a name that differs only
// in case from an existing file or folder names that one, in any part of a
// path.
export function caseInsensitive(fs) {
  const readdir = fs._readdir
  const lstat = fs._lstat
  // Each part of the path that is not on disk under that name replaced with
  // the name on disk that differs from it only in case, if there is one.
  const resolve = async filepath => {
    const parts = filepath.split('/')
    let resolved = parts.shift()
    for (const part of parts) {
      const exact = `${resolved}/${part}`
      if (!(await lstat(exact).catch(() => null))) {
        const names = await readdir(resolved || '/').catch(() => [])
        const lower = part.toLowerCase()
        const match = names.find(name => name.toLowerCase() === lower)
        if (match) {
          resolved += `/${match}`
          continue
        }
      }
      resolved = exact
    }
    return resolved
  }
  for (const command of [
    '_lstat',
    '_stat',
    '_readFile',
    '_writeFile',
    '_unlink',
    '_rmdir',
    '_rm',
    '_mkdir',
    '_readdir',
  ]) {
    const original = fs[command]
    fs[command] = async (filepath, ...args) =>
      original(await resolve(filepath), ...args)
  }
}
