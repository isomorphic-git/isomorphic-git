/* eslint-env node, browser, jasmine */
import {
  Errors,
  branch,
  checkout,
  currentBranch,
  deleteBranch,
  expandRef,
  listBranches,
  listTags,
  tag,
  writeRef,
} from 'isomorphic-git'
import { GitRefManager, join } from 'isomorphic-git/internal-apis'

import { makeFixture } from './__helpers__/FixtureFS.js'

describe('GitRefManager', () => {
  it('packedRefs', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const refs = await GitRefManager.packedRefs({ fs, gitdir })
    expect(refs).toMatchInlineSnapshot(`
      Map {
        "refs/remotes/origin/develop" => "dba5b92408549e55c36e16c89e2b4a4e4cbc8c8f",
        "refs/remotes/origin/dist" => "a2dd810e222b7b02fc53760037d9928cb97c645d",
        "refs/remotes/origin/gh-pages" => "1bfb4d0bce3fda5b26f189311dfef0a94390be38",
        "refs/remotes/origin/git-fetch" => "5741bed81a5e38744ec8ca88b5aa4f058467d4bf",
        "refs/remotes/origin/greenkeeper/semantic-release-11.0.2" => "665910e9294fe796499917c472b4ead573a11b06",
        "refs/remotes/origin/master" => "dba5b92408549e55c36e16c89e2b4a4e4cbc8c8f",
        "refs/remotes/origin/test-branch" => "e10ebb90d03eaacca84de1af0a59b444232da99e",
        "refs/remotes/origin/test-branch-shallow-clone" => "92e7b4123fbf135f5ffa9b6fe2ec78d07bbc353e",
        "refs/tags/test-tag" => "1e40fdfba1cf17f3c9f9f3d6b392b1865e5147b9",
        "refs/tags/v0.0.1" => "1a2149e96a9767b281a8f10fd014835322da2d14",
        "refs/tags/v0.0.10" => "0a117b8378f5e5323d15694c7eb8f62c4bea152b",
        "refs/tags/v0.0.10^{}" => "ce03143bd6567fc7063549c204e877834cda5645",
        "refs/tags/v0.0.11" => "acd8de39da34f0f05b07f0494675afa914fadbd9",
        "refs/tags/v0.0.11^{}" => "8388a3d4197bf9e02bb97dfdc920fe6b6353453d",
        "refs/tags/v0.0.12" => "9dba4bc0f13b98a21a9f8c41b9dcc174df6e8dd9",
        "refs/tags/v0.0.12^{}" => "8d74454009b9bf7bf1df39ad31c8191bd9ac591b",
        "refs/tags/v0.0.13" => "0d7c8bcac6c824e8a857eeceeab4416427314202",
        "refs/tags/v0.0.13^{}" => "af70a57e828aa1f7de829b1987915abe3aeeab85",
        "refs/tags/v0.0.14" => "1560793d9e6c08dddb9218ec7a58a96f55664f7f",
        "refs/tags/v0.0.14^{}" => "71cfcca36f2403662acf3390ae7654a0cb52fbfc",
        "refs/tags/v0.0.15" => "78bae74bb8d82877c703cca5da8a6ffd50facd17",
        "refs/tags/v0.0.15^{}" => "f531be257f90a5211ed5f63a417b1a3bc27ab2bb",
        "refs/tags/v0.0.16" => "8c2189d3745bb88f2e34d2dbb97028a9dead1a29",
        "refs/tags/v0.0.16^{}" => "252cb320650c604db9e504e0b04dea0e94922802",
        "refs/tags/v0.0.17" => "6f09d58133a791fc3a2493471d4b3d49f9e935d6",
        "refs/tags/v0.0.17^{}" => "5354394fb099b5713c60fe6be2350457d6d2d658",
        "refs/tags/v0.0.18" => "1739d0abdf493ad61caf11a10417dbf0f87bd2c9",
        "refs/tags/v0.0.18^{}" => "2359fff39771f72c94b8b034803c7722319a1405",
        "refs/tags/v0.0.19" => "180c9e01421744a307fb309f79b828ef71b47f4c",
        "refs/tags/v0.0.19^{}" => "9e4130538be3129100aecf9218a6be0fc35f9911",
        "refs/tags/v0.0.2" => "9e3ee22249ed50acccfd3996dadb5d27019a7dad",
        "refs/tags/v0.0.20" => "993509d291a58bc8c8dd8d23829d5294e057de22",
        "refs/tags/v0.0.20^{}" => "12cef164723a8ebcbbc2b9a48212a83bfcd9eecf",
        "refs/tags/v0.0.21" => "5b71480a0e679bf29cad790a78fd4df551a96097",
        "refs/tags/v0.0.21^{}" => "b25b4120b1ee4fc2ec4c2016268e1e42602b6a86",
        "refs/tags/v0.0.22" => "259ccc39944411d632189e4d7e009cd5d2485636",
        "refs/tags/v0.0.22^{}" => "eb95df88672e6f258ef6b759ab341f8b99dc477a",
        "refs/tags/v0.0.23" => "c0bc224f093f93d99c6e68b6b5ceedfeecf61bb9",
        "refs/tags/v0.0.23^{}" => "c81055a43f1691af59707076d78405b6d3235fea",
        "refs/tags/v0.0.24" => "463103b31c473c25e87288f564a8e73a9476777b",
        "refs/tags/v0.0.24^{}" => "d33eab687ba73b586239843dd8c3bc4267f1b358",
        "refs/tags/v0.0.25" => "79d7db0650cffe24e307dd4ba881ccbdf0011e6a",
        "refs/tags/v0.0.25^{}" => "b2c43af335e94255839aae1f2b1a97995040f389",
        "refs/tags/v0.0.26" => "e611dd73aeeef5add4bda82a00f7e9af7d17d9dd",
        "refs/tags/v0.0.26^{}" => "fae8a72f545106b2816641f5452bf7f7e99ea2a8",
        "refs/tags/v0.0.27" => "a233f65a609c07bc6e31bfc0bc051d98c8cfe18e",
        "refs/tags/v0.0.28" => "6398b5cb041d23de187f46c8888768d96b3cd01e",
        "refs/tags/v0.0.29" => "24ca84f16a4bcbf8b252eb0c4250a6c818cf00d3",
        "refs/tags/v0.0.3" => "3e6345233bb696737784f423ace943e0eaa2b30c",
        "refs/tags/v0.0.3^{}" => "b3ed1e3f15c9bcab23833dbb5ef6a8e2198ec4e2",
        "refs/tags/v0.0.30" => "c8ea7416948bdc19c1ca1b51b8897ed9201597dd",
        "refs/tags/v0.0.31" => "f754b0f027c72695cbfd37c990559bc61bf583b6",
        "refs/tags/v0.0.32" => "c2dcbda8dbe0fb614de6340b273e7bba9ab52a37",
        "refs/tags/v0.0.33" => "8411968f6359c8ae7e85b5da7e417002477263ea",
        "refs/tags/v0.0.34" => "dc887a60db904f58b558857ba7a6c39dd1d18f22",
        "refs/tags/v0.0.35" => "dd242320e5b0054c9468e4ab5cc3c4722051dd43",
        "refs/tags/v0.0.36" => "bc31c33f9b9dbaf6a2c15c118f9f8924600c6331",
        "refs/tags/v0.0.37" => "e723960dde1fa6dd1379642c80d09d2a1e5e2d16",
        "refs/tags/v0.0.38" => "e97c6ed41ae435991f2c4c1faaa0e72ad7b35c67",
        "refs/tags/v0.0.4" => "01509d00409c556c331bb278269c6ca770eb7c52",
        "refs/tags/v0.0.4^{}" => "3eb8f48d22cac58d8ba42237cb2227ef90bfce08",
        "refs/tags/v0.0.5" => "ff03e74259efab829557d0b3c15d6c76b9458262",
        "refs/tags/v0.0.6" => "20668e724eed5fffd23968793aee0592babac2ab",
        "refs/tags/v0.0.6^{}" => "641859e5e6bad88afab83a4a3e94903ed1d8e10b",
        "refs/tags/v0.0.7" => "6dedfbd21a0633055a93c05cc8b4b5cd89f2b708",
        "refs/tags/v0.0.8" => "4606f7652aba2b7e8d7c70eb0aa6cd75226f4d83",
        "refs/tags/v0.0.8^{}" => "025860fcfb6af84739a924ff49bcbda036855b1a",
        "refs/tags/v0.0.9" => "6e90dfd7573404a225888071ecaa572882b4e45c",
        "refs/tags/v0.0.9^{}" => "af4d84a6a9fa7a74acdad07fddf9f17ff3a974ae",
        "refs/tags/v0.1.0" => "dba5b92408549e55c36e16c89e2b4a4e4cbc8c8f",
      }
    `)
  })
  it('listRefs', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    let refs = await GitRefManager.listRefs({
      fs,
      gitdir,
      filepath: 'refs/remotes/origin',
    })
    expect(refs).toMatchInlineSnapshot(`
      [
        "develop",
        "dist",
        "gh-pages",
        "git-fetch",
        "greenkeeper/semantic-release-11.0.2",
        "master",
        "test-branch",
        "test-branch-shallow-clone",
      ]
    `)
    refs = await GitRefManager.listRefs({
      fs,
      gitdir,
      filepath: 'refs/tags',
    })
    expect(refs).toMatchInlineSnapshot(`
      [
        "local-tag",
        "test-tag",
        "v0.0.1",
        "v0.0.10",
        "v0.0.10^{}",
        "v0.0.11",
        "v0.0.11^{}",
        "v0.0.12",
        "v0.0.12^{}",
        "v0.0.13",
        "v0.0.13^{}",
        "v0.0.14",
        "v0.0.14^{}",
        "v0.0.15",
        "v0.0.15^{}",
        "v0.0.16",
        "v0.0.16^{}",
        "v0.0.17",
        "v0.0.17^{}",
        "v0.0.18",
        "v0.0.18^{}",
        "v0.0.19",
        "v0.0.19^{}",
        "v0.0.2",
        "v0.0.20",
        "v0.0.20^{}",
        "v0.0.21",
        "v0.0.21^{}",
        "v0.0.22",
        "v0.0.22^{}",
        "v0.0.23",
        "v0.0.23^{}",
        "v0.0.24",
        "v0.0.24^{}",
        "v0.0.25",
        "v0.0.25^{}",
        "v0.0.26",
        "v0.0.26^{}",
        "v0.0.27",
        "v0.0.28",
        "v0.0.29",
        "v0.0.3",
        "v0.0.3^{}",
        "v0.0.30",
        "v0.0.31",
        "v0.0.32",
        "v0.0.33",
        "v0.0.34",
        "v0.0.35",
        "v0.0.36",
        "v0.0.37",
        "v0.0.38",
        "v0.0.4",
        "v0.0.4^{}",
        "v0.0.5",
        "v0.0.6",
        "v0.0.6^{}",
        "v0.0.7",
        "v0.0.8",
        "v0.0.8^{}",
        "v0.0.9",
        "v0.0.9^{}",
        "v0.1.0",
      ]
    `)
  })
  it('listBranches', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    let refs = await GitRefManager.listBranches({ fs, gitdir })
    expect(refs).toEqual([])
    refs = await GitRefManager.listBranches({
      fs,
      gitdir,
      remote: 'origin',
    })
    expect(refs).toMatchInlineSnapshot(`
      [
        "develop",
        "dist",
        "gh-pages",
        "git-fetch",
        "greenkeeper/semantic-release-11.0.2",
        "master",
        "test-branch",
        "test-branch-shallow-clone",
      ]
    `)
  })
  it('listTags', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const refs = await GitRefManager.listTags({ fs, gitdir })
    expect(refs).toMatchInlineSnapshot(`
      [
        "local-tag",
        "test-tag",
        "v0.0.1",
        "v0.0.10",
        "v0.0.11",
        "v0.0.12",
        "v0.0.13",
        "v0.0.14",
        "v0.0.15",
        "v0.0.16",
        "v0.0.17",
        "v0.0.18",
        "v0.0.19",
        "v0.0.2",
        "v0.0.20",
        "v0.0.21",
        "v0.0.22",
        "v0.0.23",
        "v0.0.24",
        "v0.0.25",
        "v0.0.26",
        "v0.0.27",
        "v0.0.28",
        "v0.0.29",
        "v0.0.3",
        "v0.0.30",
        "v0.0.31",
        "v0.0.32",
        "v0.0.33",
        "v0.0.34",
        "v0.0.35",
        "v0.0.36",
        "v0.0.37",
        "v0.0.38",
        "v0.0.4",
        "v0.0.5",
        "v0.0.6",
        "v0.0.7",
        "v0.0.8",
        "v0.0.9",
        "v0.1.0",
      ]
    `)
  })
  it('concurrently reading/writing a ref should not cause a NotFoundError resolving it', async () => {
    // There are some expect() calls below, but as of 2023-03-15, if this test fails it will do so by logging instances
    // of 'NotFoundError: Could not find myRef', which should not happen.
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const ref = 'myRef'
    const value = '1234567890123456789012345678901234567890'
    await GitRefManager.writeRef({ fs, gitdir, ref, value }) // Guarantee that the file for the ref exists on disk

    const writePromises = []
    const resolvePromises = []
    // Some arbitrary number of iterations that seems to guarantee that the error (pre-fix) is hit.
    // With 100 the test *mostly* failed but still passed every now and then.
    const iterations = 500

    for (let i = 0; i < iterations; i++) {
      // I was only able to cause the error to reproduce consistently by mixing awaited and non-awaited versions of the
      // calls to writeRef() and resolve(). I tried several variations of the combination but none of them caused the
      // error to happen as consistently.
      if (Math.random() < 0.5) {
        await GitRefManager.writeRef({ fs, gitdir, ref, value })
      } else {
        writePromises.push(GitRefManager.writeRef({ fs, gitdir, ref, value }))
      }
      if (Math.random() < 0.5) {
        const resolvedRef = await GitRefManager.resolve({ fs, gitdir, ref })
        expect(resolvedRef).toMatch(value)
      } else {
        resolvePromises.push(GitRefManager.resolve({ fs, gitdir, ref }))
      }
    }

    const resolvedRefs = await Promise.all(resolvePromises)
    for (const resolvedRef of resolvedRefs) {
      expect(resolvedRef).toMatch(value)
    }
    await Promise.all(writePromises)
  })

  it('writeRef refuses to write over a git system file', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    const oid = 'e10ebb90d03eaacca84de1af0a59b444232da99e'
    const before = await fs.read(`${gitdir}/index`)
    // `.git/index` is not a ref, and its bare name is a legal one-level ref
    // name, so an unguarded write lands on the staging area and destroys it.
    // Canonical git refuses: "cannot lock ref 'index': reference broken".
    for (const ref of ['config', 'index', 'shallow']) {
      let error = null
      try {
        await GitRefManager.writeRef({ fs, gitdir, ref, value: oid })
      } catch (err) {
        error = err
      }
      expect(error).not.toBeNull()
      expect(error.code).toBe(Errors.InvalidRefNameError.code)
    }
    expect(await fs.read(`${gitdir}/index`)).toEqual(before)
  })

  it('deleteRefs refuses to delete a git system file', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    const before = await fs.read(`${gitdir}/index`)
    // deleteRefs goes straight to fs.rm, so an unguarded call removes the
    // staging area outright rather than merely overwriting it.
    let error = null
    try {
      await GitRefManager.deleteRefs({ fs, gitdir, refs: ['index'] })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.InvalidRefNameError.code)
    expect(await fs.read(`${gitdir}/index`)).toEqual(before)
  })

  it('updateRemoteRefs refuses a refspec that targets a git system file', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    const before = await fs.read(`${gitdir}/index`)
    // The local side of a refspec is whatever the config says, so a remote
    // cannot be trusted to translate only into refs/.
    let error = null
    try {
      await GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'origin',
        refs: new Map([
          ['refs/heads/main', 'e10ebb90d03eaacca84de1af0a59b444232da99e'],
        ]),
        symrefs: new Map(),
        tags: false,
        refspecs: ['+refs/heads/main:index'],
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.InvalidRefNameError.code)
    expect(await fs.read(`${gitdir}/index`)).toEqual(before)
  })

  it('updateRemoteRefs rejects a bad refspec before pruneTags deletes anything', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    const oid = 'e10ebb90d03eaacca84de1af0a59b444232da99e'
    // pruneTags clears refs/tags before the write loop runs, so a refspec that
    // is refused later takes the tags down with it. The fetch cannot put them
    // back: it throws before writing anything.
    let error = null
    try {
      await GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'origin',
        refs: new Map([
          ['refs/heads/main', oid],
          ['refs/tags/v1.0.0', oid],
        ]),
        symrefs: new Map(),
        tags: true,
        refspecs: ['+refs/heads/main:index'],
        pruneTags: true,
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.InvalidRefNameError.code)
    expect(
      await GitRefManager.resolve({ fs, gitdir, ref: 'refs/tags/v1.0.0' })
    ).toEqual(oid)
  })

  it('updateRemoteRefs rejects a bad refspec before prune deletes anything', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    const oid = 'e10ebb90d03eaacca84de1af0a59b444232da99e'
    await GitRefManager.writeRef({
      fs,
      gitdir,
      ref: 'refs/remotes/origin/stale',
      value: oid,
    })
    // Same hazard on the prune path: a ref the remote no longer advertises is
    // deleted before the refspec that targets `.git/index` is refused.
    let error = null
    try {
      await GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'origin',
        refs: new Map([['refs/heads/main', oid]]),
        symrefs: new Map(),
        tags: false,
        refspecs: [
          '+refs/heads/*:refs/remotes/origin/*',
          '+refs/heads/main:index',
        ],
        prune: true,
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.InvalidRefNameError.code)
    expect(
      await GitRefManager.resolve({
        fs,
        gitdir,
        ref: 'refs/remotes/origin/stale',
      })
    ).toEqual(oid)
  })

  it('updateRemoteRefs refuses a tag name containing `..` (GHSA-h3c3-jh3g-8hcc)', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    const oid = 'e10ebb90d03eaacca84de1af0a59b444232da99e'
    // Tags are fetched unconditionally by default and are never passed through
    // a refspec, so a malicious remote can advertise a tag name containing
    // `..` to have `join()` collapse it into a path outside gitdir entirely.
    const marker = 'GHSA-h3c3-jh3g-8hcc-poc-tag'
    const escapePath = join(gitdir, '..', marker)
    let error = null
    try {
      await GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'origin',
        refs: new Map([[`refs/tags/../../../${marker}`, oid]]),
        symrefs: new Map(),
        tags: true,
        refspecs: ['+refs/heads/*:refs/remotes/origin/*'],
      })
    } catch (err) {
      error = err
    } finally {
      await fs.rm(escapePath).catch(() => {})
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.InvalidRefNameError.code)
    expect(await fs.exists(escapePath)).toBe(false)
  })

  it('updateRemoteRefs refuses a refspec-translated ref containing `..` that escapes gitdir (GHSA-h3c3-jh3g-8hcc)', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    const oid = 'e10ebb90d03eaacca84de1af0a59b444232da99e'
    // The wildcard capture of a refspec is server-controlled, so a branch name
    // containing `..` survives translation and still escapes gitdir once
    // `join()` collapses it.
    const marker = 'GHSA-h3c3-jh3g-8hcc-poc-branch'
    const escapePath = join(gitdir, '..', marker)
    let error = null
    try {
      await GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'origin',
        refs: new Map([[`refs/heads/../../../../${marker}`, oid]]),
        symrefs: new Map(),
        tags: false,
        refspecs: ['+refs/heads/*:refs/remotes/origin/*'],
      })
    } catch (err) {
      error = err
    } finally {
      await fs.rm(escapePath).catch(() => {})
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.InvalidRefNameError.code)
    expect(await fs.exists(escapePath)).toBe(false)
  })

  it('updateRemoteRefs refuses a refspec-translated ref containing `..` that overwrites .git/config (GHSA-h3c3-jh3g-8hcc)', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    const oid = 'e10ebb90d03eaacca84de1af0a59b444232da99e'
    const before = await fs.read(`${gitdir}/config`, { encoding: 'utf8' })
    // With the default refspec, `refs/heads/../../../config` translates to
    // `refs/remotes/origin/../../../config`, which collapses right back onto
    // `.git/config` and would overwrite it with a bare oid.
    let error = null
    try {
      await GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'origin',
        refs: new Map([['refs/heads/../../../config', oid]]),
        symrefs: new Map(),
        tags: false,
        refspecs: ['+refs/heads/*:refs/remotes/origin/*'],
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.InvalidRefNameError.code)
    expect(await fs.read(`${gitdir}/config`, { encoding: 'utf8' })).toEqual(
      before
    )
  })

  it('updateRemoteRefs refuses a HEAD symbolic ref whose target contains `..` (GHSA-h3c3-jh3g-8hcc)', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    // The destination of a symref translation is validated, but the target it
    // points at is only ever run through the refspec's plain string
    // substitution (GitRefSpec#translate), never checked for `..`. The wire
    // parser also puts it there unrestricted (`symref=HEAD:(.*)`), so a
    // malicious remote's HEAD symref target survives untouched into the
    // written `ref: <target>` file content, ready to escape gitdir the next
    // time something resolves it.
    let error = null
    try {
      await GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'origin',
        refs: new Map(),
        symrefs: new Map([
          ['HEAD', 'refs/heads/../../../../GHSA-h3c3-jh3g-8hcc-poc-symref'],
        ]),
        tags: false,
        refspecs: [
          '+HEAD:refs/remotes/origin/HEAD',
          '+refs/heads/*:refs/remotes/origin/*',
        ],
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.InvalidRefNameError.code)
    expect(await fs.exists(`${gitdir}/refs/remotes/origin/HEAD`)).toBe(false)
  })

  it('expand does not return a git system file', async () => {
    const { fs, gitdir } = await makeFixture('test-checkout')
    // The first refpath candidate is the bare name, so a lookup that does not
    // filter finds `.git/config`, `.git/index` and `.git/shallow` on disk. Those are
    // repository files, not refs. `resolve` already excludes them (#709).
    for (const ref of ['config', 'index', 'shallow']) {
      let error = null
      try {
        await GitRefManager.expand({ fs, gitdir, ref })
      } catch (err) {
        error = err
      }
      expect(error).not.toBeNull()
      expect(error.code).toBe(Errors.NotFoundError.code)
    }
  })

  it('expand still resolves a branch named after a git system file', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-checkout')
    await branch({ fs, dir, gitdir, ref: 'config', checkout: false })
    const oid = await GitRefManager.resolve({
      fs,
      gitdir,
      ref: 'refs/heads/config',
    })
    // The filter must drop only the *bare* `config` candidate (which would land
    // on `.git/config`), never the `refs/heads/config` one. A branch legally
    // named after a git system file therefore stays fully resolvable.
    expect(await GitRefManager.expand({ fs, gitdir, ref: 'config' })).toEqual(
      'refs/heads/config'
    )
    // A fully-qualified nested ref whose leaf matches a system-file name is
    // never a candidate for filtering.
    expect(
      await GitRefManager.expand({ fs, gitdir, ref: 'refs/heads/config' })
    ).toEqual('refs/heads/config')
    // resolve() carries the same filter line, so verify its positive path too:
    // the short name must resolve to the branch oid, not try to parse
    // `.git/config` as a ref.
    expect(await GitRefManager.resolve({ fs, gitdir, ref: 'config' })).toEqual(
      oid
    )
  })
  it('expand skips a directory that shares the short name of a branch', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-checkout')
    // `release` is a branch, while `refs/tags/release/` is only a directory
    // holding the tag `release/1.0`; git resolves `release` to the branch.
    await branch({ fs, dir, gitdir, ref: 'release', checkout: false })
    await tag({ fs, dir, gitdir, ref: 'release/1.0' })
    expect(await expandRef({ fs, dir, gitdir, ref: 'release' })).toEqual(
      'refs/heads/release'
    )
    await checkout({ fs, dir, gitdir, ref: 'release' })
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('release')
  })

  it('creating a ref replaces empty directories left by a deleted nested ref', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-checkout')
    for (const nested of ['feature/x', 'feature/x/y']) {
      await branch({ fs, dir, gitdir, ref: nested, checkout: false })
      await deleteBranch({ fs, dir, gitdir, ref: nested })
      await branch({ fs, dir, gitdir, ref: 'feature', checkout: false })
      expect(await listBranches({ fs, dir, gitdir })).toContain('feature')
      await deleteBranch({ fs, dir, gitdir, ref: 'feature' })
    }
  })

  it('creating a ref fails while there are refs below its name', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-checkout')
    await branch({ fs, dir, gitdir, ref: 'feature/x', checkout: false })
    await tag({ fs, dir, gitdir, ref: 'release/1.0' })
    const value = 'refs/heads/feature/x'
    for (const create of [
      () => branch({ fs, dir, gitdir, ref: 'feature' }),
      () => branch({ fs, dir, gitdir, ref: 'feature', force: true }),
      () => tag({ fs, dir, gitdir, ref: 'release' }),
      () => writeRef({ fs, dir, gitdir, ref: 'refs/heads/feature', value }),
      () =>
        writeRef({
          fs,
          dir,
          gitdir,
          ref: 'refs/heads/feature',
          value,
          symbolic: true,
        }),
    ]) {
      let error = null
      try {
        await create()
      } catch (err) {
        error = err
      }
      expect(error instanceof Errors.AlreadyExistsError).toBe(true)
    }
    expect(await listBranches({ fs, dir, gitdir })).toContain('feature/x')
    expect(await listTags({ fs, dir, gitdir })).toContain('release/1.0')
  })

  it('creating a ref fails while there are packed refs below its name', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const value = '1'.repeat(40)
    const packed = `${value} refs/heads/feature/x\n${value} refs/remotes/origin/topic/x\n`
    await fs.write(`${gitdir}/packed-refs`, packed, 'utf8')
    for (const create of [
      () =>
        GitRefManager.writeRef({
          fs,
          gitdir,
          ref: 'refs/heads/feature',
          value,
        }),
      () =>
        GitRefManager.writeSymbolicRef({
          fs,
          gitdir,
          ref: 'refs/heads/feature',
          value: 'refs/heads/master',
        }),
    ]) {
      let error = null
      try {
        await create()
      } catch (err) {
        error = err
      }
      expect(error instanceof Errors.AlreadyExistsError).toBe(true)
    }
    // A name that only shares the prefix is not below the ref, and a stale
    // remote-tracking ref does not block the update after a push.
    for (const ref of ['refs/heads/feat', 'refs/remotes/origin/topic']) {
      await GitRefManager.writeRef({ fs, gitdir, ref, value })
      expect(await GitRefManager.resolve({ fs, gitdir, ref })).toEqual(value)
    }
  })

  it('creating a ref never removes a directory directly under refs/', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const ref = 'refs/empty'
    await fs.mkdir(`${gitdir}/${ref}`)
    let error = null
    try {
      await GitRefManager.writeRef({ fs, gitdir, ref, value: '1'.repeat(40) })
    } catch (err) {
      error = err
    }
    expect(error instanceof Errors.AlreadyExistsError).toBe(true)
    expect((await fs.lstat(`${gitdir}/${ref}`)).isDirectory()).toBe(true)
  })

  it('updateRemoteRefs skips a tag that conflicts with nested local tags', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const value = '1'.repeat(40)
    await GitRefManager.writeRef({
      fs,
      gitdir,
      ref: 'refs/tags/loose/1.0',
      value,
    })
    await fs.write(
      `${gitdir}/packed-refs`,
      `${value} refs/tags/packed/1.0\n`,
      'utf8'
    )
    await GitRefManager.updateRemoteRefs({
      fs,
      gitdir,
      remote: 'origin',
      refs: new Map([
        ['refs/heads/master', value],
        ['refs/tags/loose', value],
        ['refs/tags/packed', value],
        ['refs/tags/other', value],
      ]),
      symrefs: new Map(),
      tags: true,
      refspecs: ['+refs/heads/*:refs/remotes/origin/*'],
    })
    const tags = await GitRefManager.listTags({ fs, gitdir })
    expect(tags).toEqual(
      expect.arrayContaining(['loose/1.0', 'packed/1.0', 'other'])
    )
    expect(tags).not.toContain('loose')
    expect(tags).not.toContain('packed')
    expect(
      await GitRefManager.resolve({
        fs,
        gitdir,
        ref: 'refs/remotes/origin/master',
      })
    ).toEqual(value)
  })

  it('updateRemoteRefs replaces a pruned nested ref', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const value = '1'.repeat(40)
    const update = name =>
      GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'nested',
        refs: new Map([[`refs/heads/${name}`, value]]),
        symrefs: new Map(),
        tags: false,
        refspecs: ['+refs/heads/*:refs/remotes/nested/*'],
        prune: true,
      })
    await update('feature/x/y')
    await update('feature')
    expect(
      await GitRefManager.listBranches({ fs, gitdir, remote: 'nested' })
    ).toEqual(['feature'])
  })

  it('concurrent writes to the same ref succeed over an empty directory', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const value = '1'.repeat(40)
    for (let i = 0; i < 20; i++) {
      const ref = `refs/heads/race${i}`
      await fs.mkdir(join(gitdir, ref))
      await Promise.all([
        GitRefManager.writeRef({ fs, gitdir, ref, value }),
        GitRefManager.writeRef({ fs, gitdir, ref, value }),
        GitRefManager.writeSymbolicRef({
          fs,
          gitdir,
          ref,
          value: 'refs/heads/master',
        }),
      ])
      expect(await fs.exists(join(gitdir, ref))).toBe(true)
    }
  })

  it('concurrent updateRemoteRefs calls fetching the same tag succeed over an empty directory', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const value = '1'.repeat(40)
    for (let i = 0; i < 20; i++) {
      await fs.mkdir(join(gitdir, `refs/tags/race${i}`))
      const update = () =>
        GitRefManager.updateRemoteRefs({
          fs,
          gitdir,
          remote: 'origin',
          refs: new Map([[`refs/tags/race${i}`, value]]),
          symrefs: new Map(),
          tags: true,
          refspecs: ['+refs/heads/*:refs/remotes/origin/*'],
        })
      await Promise.all([update(), update()])
      expect(
        await GitRefManager.resolve({ fs, gitdir, ref: `refs/tags/race${i}` })
      ).toEqual(value)
    }
  })

  it('updateRemoteRefs does not fail when a tag directory is filled in during the pre-check', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const value = '1'.repeat(40)
    const dir = join(gitdir, 'refs/tags/stable')
    await fs.mkdir(dir)
    // Hold the first call's directory read until a second call has finished,
    // so the empty directory has become a file by the time it is inspected.
    const readdir = fs.readdirDeep.bind(fs)
    let release
    const gate = new Promise(resolve => (release = resolve))
    let first = true
    fs.readdirDeep = async function (path, ...rest) {
      if (path === dir && first) {
        first = false
        await Promise.race([
          gate,
          new Promise(resolve => setTimeout(resolve, 200)),
        ])
      }
      return readdir(path, ...rest)
    }
    const update = () =>
      GitRefManager.updateRemoteRefs({
        fs,
        gitdir,
        remote: 'origin',
        refs: new Map([['refs/tags/stable', value]]),
        symrefs: new Map(),
        tags: true,
        refspecs: ['+refs/heads/*:refs/remotes/origin/*'],
      })
    const firstCall = update()
    await update()
    release()
    await firstCall
    expect(
      await GitRefManager.resolve({ fs, gitdir, ref: 'refs/tags/stable' })
    ).toEqual(value)
  })

  it('writeRef and writeSymbolicRef refuse the packed-refs file name', async () => {
    const { fs, gitdir } = await makeFixture('test-GitRefManager')
    const value = '1'.repeat(40)
    for (const write of [
      () => GitRefManager.writeRef({ fs, gitdir, ref: 'packed-refs', value }),
      () =>
        GitRefManager.writeSymbolicRef({
          fs,
          gitdir,
          ref: 'packed-refs',
          value: 'refs/heads/master',
        }),
    ]) {
      let error = null
      try {
        await write()
      } catch (err) {
        error = err
      }
      expect(error).not.toBeNull()
      expect(error.code).toBe(Errors.InvalidRefNameError.code)
    }
    // Reading refs must not be left waiting on a lock.
    await GitRefManager.listBranches({ fs, gitdir })
  })
})
