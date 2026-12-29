---
title: clean
sidebar_label: clean
id: version-1.x-clean
original_id: clean
---

Remove untracked files from the working directory

| param          | type [= default]           | description                                                                                                                                  |
| -------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [**fs**](./fs) | FsClient                   | a file system client                                                                                                                         |
| **dir**        | string                     | The [working tree](dir-vs-gitdir.md) directory path                                                                                          |
| **gitdir**     | string = join(dir,'.git')  | The [git directory](dir-vs-gitdir.md) path                                                                                                   |
| dryRun         | boolean = false            | If true, removes nothing and only returns what would be removed (`git clean -n`)                                                             |
| directories    | boolean = false            | If true, also removes untracked directories (`git clean -d`). Always true when `filepaths` is given, like in git.                            |
| ignored        | boolean = false            | If true, also removes ignored files (`git clean -x`)                                                                                         |
| onlyIgnored    | boolean = false            | If true, removes ignored files and nothing else (`git clean -X`). Takes precedence over `ignored`.                                           |
| filepaths      | Array\<string\>            | Limit the command to these files and directories                                                                                             |
| cache          | object                     | a [cache](cache.md) object                                                                                                                   |
| return         | Promise\<Array\<string\>\> | Resolves successfully with the paths that were removed. The path of a directory ends with a slash, and stands for everything that was in it. |

This deletes files that git has no copy of, so they cannot be restored. Use `dryRun` first to see what would be removed.

- Tracked files are never removed, even when they have changes.
- Ignored files are kept, unless `ignored` or `onlyIgnored` is set. Only `.gitignore` files and `.git/info/exclude` are read: files that are ignored by a global `core.excludesFile` are seen as untracked, and are removed. As with [isIgnored](isIgnored.md), patterns like `[!a]` and `[[:alpha:]]` are not understood.
- Other repositories inside the working directory, bare ones too, and submodules are kept.
- Outside Windows, a file or directory with a backslash in its name, or a name that starts like a drive (`c:`), is kept.
- Throws, and removes nothing, when the index is split (`core.splitIndex`), sparse or in version 4, because not all tracked files can be read from it.

Example Code:

```js live
// see what would be removed
let paths = await git.clean({ fs, dir: '/tutorial', directories: true, dryRun: true })
console.log(paths)
```

```js live
// remove everything in the build folder that is not tracked, ignored files included
await git.clean({ fs, dir: '/tutorial', filepaths: ['build'], ignored: true })
console.log('done')
```


---

<details>
<summary><i>Tip: If you need a clean slate, expand and run this snippet to clean up the file system.</i></summary>

```js live
window.fs = new LightningFS('fs', { wipe: true })
window.pfs = window.fs.promises
console.log('done')
```
</details>

<script>
(function rewriteEditLink() {
  const el = document.querySelector('a.edit-page-link.button');
  if (el) {
    el.href = 'https://github.com/isomorphic-git/isomorphic-git/edit/main/src/api/clean.js';
  }
})();
</script>