/**
 * Wrap a fixture's raw fs so that paths below `dir` behave like the default
 * filesystems on Windows and macOS: a name keeps the case it was created with,
 * but any case finds it, so `X` and `x` are one entry.
 *
 * @param {any} _fs - The fixture's raw fs, as returned by makeFixture.
 * @param {string} dir - The working tree; nothing outside it is changed.
 */
export function makeCaseInsensitiveFS(_fs, dir) {
  const fs = _fs.promises
  const prefix = `${dir}/`
  // Replace each component with the existing entry that matches it ignoring
  // case, if there is one.
  const resolve = async filepath => {
    if (typeof filepath !== 'string' || !filepath.startsWith(prefix)) {
      return filepath
    }
    let resolved = dir
    for (const part of filepath.slice(prefix.length).split('/')) {
      let names = []
      try {
        names = await fs.readdir(resolved)
      } catch (e) {}
      const lower = part.toLowerCase()
      resolved += `/${names.find(name => name.toLowerCase() === lower) || part}`
    }
    return resolved
  }
  const wrap =
    method =>
    async (filepath, ...args) =>
      fs[method](await resolve(filepath), ...args)
  return {
    promises: {
      readFile: wrap('readFile'),
      writeFile: wrap('writeFile'),
      mkdir: wrap('mkdir'),
      rmdir: wrap('rmdir'),
      unlink: wrap('unlink'),
      stat: wrap('stat'),
      lstat: wrap('lstat'),
      readdir: wrap('readdir'),
      readlink: wrap('readlink'),
      // The target is the link's content, not a path in the working tree.
      symlink: async (target, filepath, ...args) =>
        fs.symlink(target, await resolve(filepath), ...args),
      ...(fs.rm ? { rm: wrap('rm') } : {}),
    },
  }
}
