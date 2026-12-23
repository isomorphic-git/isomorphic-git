---
title: describe
sidebar_label: describe
id: version-1.x-describe
original_id: describe
---

Give a commit a name based on the closest tag, like `git describe`

| param          | type [= default]          | description                                                                                                                                                                                            |
| -------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [**fs**](./fs) | FsClient                  | a file system client                                                                                                                                                                                   |
| dir            | string                    | The [working tree](dir-vs-gitdir.md) directory path                                                                                                                                                    |
| **gitdir**     | string = join(dir,'.git') | The [git directory](dir-vs-gitdir.md) path                                                                                                                                                             |
| ref            | string = 'HEAD'           | The commit to describe. Any ref or commit id.                                                                                                                                                          |
| tags           | boolean = false           | Also use lightweight tags, not only annotated tags                                                                                                                                                     |
| abbrev         | number = 7                | How many characters of the commit id to show. Use `0` to show only the name of the tag, like `git describe --abbrev=0`. Other values below 4 are treated as 4. The id is not checked for being unique. |
| always         | boolean = false           | If no tag can be used, return the start of the commit id and not an error                                                                                                                              |
| cache          | object                    | a [cache](cache.md) object                                                                                                                                                                             |
| return         | Promise\<string\>         | Resolves successfully with the description of the commit                                                                                                                                               |
| throws         | Error                     | [NotFoundError](./errors.md#notfounderror)                                                                                                                                                             |

The result is the name of the closest tag that is an ancestor of the commit. If the
commit is not the tagged commit itself, the name of the tag is followed by the
number of commits since the tag and the start of the commit's id, for example
`v1.2.0-14-g2414721`.

Like `git describe`, only annotated tags are used unless `tags` is `true`.

Example Code:

```js live
let description = await git.describe({ fs, dir: '/tutorial', tags: true })
console.log(description)
// v0.1.0-4-g8e2f1c0
```

```js live
// The name of the closest tag, like `git describe --tags --abbrev=0`
let tag = await git.describe({ fs, dir: '/tutorial', tags: true, abbrev: 0 })
console.log(tag)
// v0.1.0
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
    el.href = 'https://github.com/isomorphic-git/isomorphic-git/edit/main/src/api/describe.js';
  }
})();
</script>