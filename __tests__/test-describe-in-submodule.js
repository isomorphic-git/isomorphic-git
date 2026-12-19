/* eslint-env node, browser, jasmine */
import {
  Errors,
  annotatedTag,
  deleteTag,
  describe as gitDescribe,
  init,
  resolveRef,
  tag,
  writeCommit,
  writeRef,
  writeTree,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

const short = oid => oid.slice(0, 7)

// Every expected value in this file is what `git describe` (git 2.56.1) prints
// for the same history.
describe('describe', () => {
  describe('in a repository with history', () => {
    // test-git-http-mock-server has 33 commits and four annotated tags (v1.0.0
    // to v1.2.1) and three lightweight tags (v1.3.0, v1.3.1 and v2.0.0).
    const head = '53e2cbe218d4d4c1ebb6150e4e9799d941961e1a'
    const headMinus1 = '3200a5a799396e0e4564ce4e92a5e9d6d86e0f38'
    const headMinus4 = '14a101693bf9530ef2e4e895fe300940bce3820f'
    const headMinus10 = 'd9d8a2e6d19b4bd5b41eb6269afc5e7c0c374519'
    const root = '03d37d6987a726c916c437622f28f7274266e658'

    it('names a commit after the closest annotated tag', async () => {
      const { fs, gitdir } = await makeFixtureAsSubmodule(
        'test-git-http-mock-server'
      )
      expect(await gitDescribe({ fs, gitdir })).toBe('v1.2.1-5-g53e2cbe')
      expect(await gitDescribe({ fs, gitdir, ref: headMinus1 })).toBe(
        'v1.2.1-4-g3200a5a'
      )
    })

    it('uses lightweight tags when tags is true', async () => {
      const { fs, gitdir } = await makeFixtureAsSubmodule(
        'test-git-http-mock-server'
      )
      expect(await gitDescribe({ fs, gitdir, tags: true })).toBe('v2.0.0')
      expect(
        await gitDescribe({ fs, gitdir, ref: headMinus1, tags: true })
      ).toBe('v1.3.1')
    })

    it('gives only the name of an exactly tagged commit', async () => {
      const { fs, gitdir } = await makeFixtureAsSubmodule(
        'test-git-http-mock-server'
      )
      expect(await gitDescribe({ fs, gitdir, ref: headMinus10 })).toBe('v1.1.0')
    })

    it('shows as many characters of the commit as abbrev asks for', async () => {
      const { fs, gitdir } = await makeFixtureAsSubmodule(
        'test-git-http-mock-server'
      )
      expect(
        await gitDescribe({ fs, gitdir, ref: headMinus4, abbrev: 12 })
      ).toBe('v1.2.1-1-g14a101693bf9')
      expect(
        await gitDescribe({ fs, gitdir, ref: headMinus4, abbrev: 0 })
      ).toBe('v1.2.1')
    })

    it('accepts a branch name, a tag name or a commit id as the ref', async () => {
      const { fs, gitdir } = await makeFixtureAsSubmodule(
        'test-git-http-mock-server'
      )
      expect(await gitDescribe({ fs, gitdir, ref: 'main' })).toBe(
        'v1.2.1-5-g53e2cbe'
      )
      expect(await gitDescribe({ fs, gitdir, ref: head })).toBe(
        'v1.2.1-5-g53e2cbe'
      )
      // v1.3.1 is a lightweight tag, so it can only describe itself with `tags`
      expect(await gitDescribe({ fs, gitdir, ref: 'v1.3.1' })).toBe(
        'v1.2.1-4-g3200a5a'
      )
      expect(await gitDescribe({ fs, gitdir, ref: 'v1.3.1', tags: true })).toBe(
        'v1.3.1'
      )
    })

    it('throws NotFoundError when no tag is an ancestor, unless always is set', async () => {
      const { fs, gitdir } = await makeFixtureAsSubmodule(
        'test-git-http-mock-server'
      )
      let error = null
      try {
        await gitDescribe({ fs, gitdir, ref: root, tags: true })
      } catch (err) {
        error = err
      }
      expect(error).not.toBeNull()
      expect(error.caller).toEqual('git.describe')
      expect(error).toBeInstanceOf(Errors.NotFoundError)
      expect(await gitDescribe({ fs, gitdir, ref: root, always: true })).toBe(
        '03d37d6'
      )
    })
  })

  describe('in a history made by hand', () => {
    const author = ts => ({
      name: 'Test User',
      email: 'test@example.com',
      timestamp: 1600000000 + ts,
      timezoneOffset: 0,
    })

    // The commits all have the empty tree, so only their parents and dates matter.
    async function makeRepo(name) {
      const { fs, dir, gitdir } = await makeFixtureAsSubmodule(name)
      await init({ fs, dir, gitdir })
      const tree = await writeTree({ fs, gitdir, tree: [] })
      return {
        fs,
        gitdir,
        commit: (ts, message, ...parent) =>
          writeCommit({
            fs,
            gitdir,
            commit: {
              message,
              tree,
              parent,
              author: author(ts),
              committer: author(ts),
            },
          }),
        light: (ref, object) => tag({ fs, gitdir, ref, object }),
        annotated: (ref, object, ts) =>
          annotatedTag({
            fs,
            gitdir,
            ref,
            object,
            message: ref,
            tagger: author(ts),
          }),
      }
    }

    it('takes the tag that was found first when two tags are equally close', async () => {
      const { fs, gitdir, commit, annotated } = await makeRepo('tmp-describe-1')
      //  c1 --- c2 [v1] --- c3 --- m
      //    \                      /
      //     d1 [v0] --- d2 ------+
      const c1 = await commit(100, 'c1')
      const d1 = await commit(200, 'd1', c1)
      const c2 = await commit(300, 'c2', c1)
      const d2 = await commit(400, 'd2', d1)
      const c3 = await commit(500, 'c3', c2)
      const m = await commit(600, 'm', c3, d2)
      await annotated('v0', d1, 210)
      await annotated('v1', c2, 310)
      // Both tags are four commits away. c2 is newer than d1, so git reaches v1 first.
      expect(await gitDescribe({ fs, gitdir, ref: m })).toBe(
        `v1-4-g${short(m)}`
      )
      expect(await gitDescribe({ fs, gitdir, ref: d2 })).toBe(
        `v0-1-g${short(d2)}`
      )
    })

    it('takes the tag with the fewest commits since it, not the one on the nearest branch', async () => {
      const { fs, gitdir, commit, annotated } = await makeRepo('tmp-describe-2')
      //  r --- a1 [tagA] --- a2 --- a3 --- m
      //   \                                /
      //    b1 --- b2 [tagB] -------------+
      const r = await commit(100, 'r')
      const a1 = await commit(200, 'a1', r)
      const a2 = await commit(300, 'a2', a1)
      const a3 = await commit(400, 'a3', a2)
      const b1 = await commit(250, 'b1', r)
      const b2 = await commit(260, 'b2', b1)
      const m = await commit(500, 'm', a3, b2)
      await annotated('tagA', a1, 205)
      await annotated('tagB', b2, 265)
      expect(await gitDescribe({ fs, gitdir, ref: m })).toBe(
        `tagB-4-g${short(m)}`
      )
    })

    it('prefers the newest annotated tag, then the first lightweight tag by name', async () => {
      const { fs, gitdir, commit, annotated, light } =
        await makeRepo('tmp-describe-3')
      const x = await commit(100, 'x')
      const y = await commit(200, 'y', x)
      await annotated('a-old', x, 1000)
      await annotated('a-new', x, 2000)
      await light('zz', x)
      expect(await gitDescribe({ fs, gitdir, ref: x, tags: true })).toBe(
        'a-new'
      )
      expect(await gitDescribe({ fs, gitdir, ref: y })).toBe(
        `a-new-1-g${short(y)}`
      )
      expect(await gitDescribe({ fs, gitdir, ref: y, tags: true })).toBe(
        `a-new-1-g${short(y)}`
      )

      const second = await makeRepo('tmp-describe-4')
      const z = await second.commit(100, 'z')
      await second.light('l2', z)
      await second.light('l1', z)
      expect(
        await gitDescribe({
          fs: second.fs,
          gitdir: second.gitdir,
          ref: z,
          tags: true,
        })
      ).toBe('l1')
    })

    it('ignores a lightweight tag unless tags is true', async () => {
      const { fs, gitdir, commit, annotated, light } =
        await makeRepo('tmp-describe-5')
      const x = await commit(100, 'x')
      const y = await commit(200, 'y', x)
      const z = await commit(300, 'z', y)
      await annotated('annotated', x, 150)
      await light('nearlight', y)
      expect(await gitDescribe({ fs, gitdir, ref: z })).toBe(
        `annotated-2-g${short(z)}`
      )
      expect(await gitDescribe({ fs, gitdir, ref: z, tags: true })).toBe(
        `nearlight-1-g${short(z)}`
      )
    })

    it('follows a tag that points to another tag', async () => {
      const { fs, gitdir, commit, annotated } = await makeRepo('tmp-describe-6')
      const x = await commit(100, 'x')
      const y = await commit(200, 'y', x)
      await annotated('inner', x, 300)
      const inner = await resolveRef({ fs, gitdir, ref: 'refs/tags/inner' })
      await annotated('outer', inner, 400)
      expect(await gitDescribe({ fs, gitdir, ref: x })).toBe('outer')
      expect(await gitDescribe({ fs, gitdir, ref: y })).toBe(
        `outer-1-g${short(y)}`
      )
    })

    it('keeps counting commits that are only reachable through a merge', async () => {
      const { fs, gitdir, commit, annotated } = await makeRepo('tmp-describe-8')
      //  r [old] --- a --- b --- m
      //   \_____________________/
      const r = await commit(100, 'r')
      const a = await commit(100, 'a', r)
      const b = await commit(100, 'b', a)
      const m = await commit(100, 'm', r, b)
      await annotated('old', r, 100)
      expect(await gitDescribe({ fs, gitdir, ref: m })).toBe(
        `old-3-g${short(m)}`
      )
    })

    it('uses the name written in the tag, even if the tag ref was renamed', async () => {
      const { fs, gitdir, commit, annotated } = await makeRepo('tmp-describe-9')
      const c1 = await commit(100, 'c1')
      const c2 = await commit(200, 'c2', c1)
      await annotated('v1', c1, 150)
      const object = await resolveRef({ fs, gitdir, ref: 'refs/tags/v1' })
      await deleteTag({ fs, gitdir, ref: 'v1' })
      await writeRef({ fs, gitdir, ref: 'refs/tags/alias', value: object })
      // git always adds the suffix for a renamed tag, with the full id when
      // abbrev is 0.
      expect(await gitDescribe({ fs, gitdir, ref: c1 })).toBe(
        `v1-0-g${short(c1)}`
      )
      expect(await gitDescribe({ fs, gitdir, ref: c1, abbrev: 0 })).toBe(
        `v1-0-g${c1}`
      )
      expect(await gitDescribe({ fs, gitdir, ref: c2 })).toBe(
        `v1-1-g${short(c2)}`
      )
      expect(await gitDescribe({ fs, gitdir, ref: c2, abbrev: 0 })).toBe(
        `v1-1-g${c2}`
      )
    })

    it('shows the inner tag for an exact match on a renamed tag of a tag', async () => {
      const { fs, gitdir, commit, annotated } =
        await makeRepo('tmp-describe-11')
      const c1 = await commit(100, 'c1')
      const c2 = await commit(200, 'c2', c1)
      await annotated('inner', c1, 110)
      const inner = await resolveRef({ fs, gitdir, ref: 'refs/tags/inner' })
      await annotated('outer', inner, 120)
      const outer = await resolveRef({ fs, gitdir, ref: 'refs/tags/outer' })
      await deleteTag({ fs, gitdir, ref: 'outer' })
      await writeRef({ fs, gitdir, ref: 'refs/tags/alias', value: outer })
      // For an exact match git shows what the renamed tag points to directly,
      // which is the inner tag here, not the commit.
      expect(await gitDescribe({ fs, gitdir, ref: c1 })).toBe(
        `outer-0-g${short(inner)}`
      )
      expect(await gitDescribe({ fs, gitdir, ref: c1, abbrev: 0 })).toBe(
        `outer-0-g${inner}`
      )
      expect(await gitDescribe({ fs, gitdir, ref: c2 })).toBe(
        `outer-1-g${short(c2)}`
      )
    })

    it('stops looking once every tag has been found, like git 2.56', async () => {
      const { fs, gitdir, commit, annotated } =
        await makeRepo('tmp-describe-10')
      // c1 has parent c0, c2 has parents c0 and c1, c3 has parents c2 and c0.
      // The commit dates are out of order, so git reaches c0 before c2. Once
      // both tags are found git stops counting, and t0 comes out ahead of t2
      // even though fewer commits separate t2 from c3. Git 2.43 printed t2-2.
      const c0 = await commit(8, 'c0')
      const c1 = await commit(4, 'c1', c0)
      const c2 = await commit(1, 'c2', c0, c1)
      const c3 = await commit(2, 'c3', c2, c0)
      await annotated('t0', c0, 10)
      await annotated('t2', c2, 11)
      expect(await gitDescribe({ fs, gitdir, ref: c3, tags: true })).toBe(
        `t0-3-g${short(c3)}`
      )
      expect(
        await gitDescribe({ fs, gitdir, ref: c3, tags: true, abbrev: 0 })
      ).toBe('t0')
    })

    it('throws NotFoundError when the repository has no usable tag', async () => {
      const { fs, gitdir, commit, light } = await makeRepo('tmp-describe-7')
      const x = await commit(100, 'x')
      await light('only-lightweight', x)
      let error = null
      try {
        await gitDescribe({ fs, gitdir, ref: x })
      } catch (err) {
        error = err
      }
      expect(error).toBeInstanceOf(Errors.NotFoundError)
      expect(await gitDescribe({ fs, gitdir, ref: x, always: true })).toBe(
        short(x)
      )
    })
  })
})
