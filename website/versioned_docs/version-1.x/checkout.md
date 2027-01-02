---
title: checkout
sidebar_label: checkout
id: version-1.x-checkout
original_id: checkout
---

Checkout a branch

| param                              | type [= default]          | description                                                                                                                                                                |
| ---------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [**fs**](./fs)                     | FsClient                  | a file system implementation                                                                                                                                               |
| [http](./http)                     | HttpClient                | an HTTP client, to fetch the contents of files that a `clone` or `fetch` with a `filter` left out                                                                          |
| [onProgress](./onProgress)         | ProgressCallback          | optional progress event callback                                                                                                                                           |
| [onAuth](./onAuth)                 | AuthCallback              | optional auth fill callback                                                                                                                                                |
| [onAuthFailure](./onAuthFailure)   | AuthFailureCallback       | optional auth rejected callback                                                                                                                                            |
| [onAuthSuccess](./onAuthSuccess)   | AuthSuccessCallback       | optional auth approved callback                                                                                                                                            |
| [onPostCheckout](./onPostCheckout) | PostCheckoutCallback      | optional post-checkout hook callback                                                                                                                                       |
| **dir**                            | string                    | The [working tree](dir-vs-gitdir.md) directory path                                                                                                                        |
| **gitdir**                         | string = join(dir,'.git') | The [git directory](dir-vs-gitdir.md) path                                                                                                                                 |
| ref                                | string = 'HEAD'           | Source to checkout files from                                                                                                                                              |
| filepaths                          | Array\<string\>           | Limit the checkout to the given files and directories. If `ref` is not provided, restore them from the index.                                                              |
| remote                             | string = 'origin'         | Which remote repository to use                                                                                                                                             |
| url                                | string                    | In a partial clone, the URL to fetch missing file contents from. The default is the remote in the config that has them. After a `clone` with `noConfig` there is none.     |
| corsProxy                          | string                    | Optional [CORS proxy](https://www.npmjs.com/%40isomorphic-git/cors-proxy). Overrides value in repo config.                                                                 |
| [headers](./headers)               | Object\<string, string\>  | Additional headers to include in HTTP requests to `url`, or to `remote` without it, similar to git's `extraHeader` config                                                  |
| noCheckout                         | boolean = false           | If true, will update HEAD but won't update the working directory                                                                                                           |
| noUpdateHead                       | boolean                   | If true, will update the working directory but won't update HEAD. Defaults to `false` when `ref` is provided, and `true` if `ref` is not provided.                         |
| dryRun                             | boolean = false           | If true, simulates a checkout so you can test whether it would succeed.                                                                                                    |
| force                              | boolean = false           | If true, conflicts will be ignored and files will be overwritten regardless of local changes.                                                                              |
| track                              | boolean = true            | If false, will not set the remote branch tracking information. Defaults to true.                                                                                           |
| cache                              | object                    | a [cache](cache.md) object                                                                                                                                                 |
| nonBlocking                        | boolean = false           | If true, will use non-blocking file system operations to allow for better performance in certain environments (For example, in Browsers)                                   |
| batchSize                          | number = 100              | If args.nonBlocking is true, batchSize is the number of files to process at a time avoid blocking the executing thread. The default value of 100 is a good starting point. |
| return                             | Promise\<void\>           | Resolves successfully when filesystem operations are complete                                                                                                              |

If the branch already exists it will check out that branch. Otherwise, it will create a new remote tracking branch set to track the remote branch of that name.

Example Code:

```js live
// switch to the main branch
await git.checkout({
  fs,
  dir: '/tutorial',
  ref: 'main'
})
console.log('done')
```

```js live
// restore the 'docs' and 'src/docs' folders from the index, overwriting any unstaged changes
await git.checkout({
  fs,
  dir: '/tutorial',
  force: true,
  filepaths: ['docs', 'src/docs']
})
console.log('done')
```

```js live
// restore the 'docs' and 'src/docs' folders to the way they are in the 'develop' branch, overwriting any changes
await git.checkout({
  fs,
  dir: '/tutorial',
  ref: 'develop',
  noUpdateHead: true,
  force: true,
  filepaths: ['docs', 'src/docs']
})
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
    el.href = 'https://github.com/isomorphic-git/isomorphic-git/edit/main/src/api/checkout.js';
  }
})();
</script>