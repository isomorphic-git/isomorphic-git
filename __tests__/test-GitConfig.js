/* eslint-env node, browser, jasmine */
import { GitConfig } from 'isomorphic-git/internal-apis'

describe('GitConfig', () => {
  describe('get value', () => {
    it('simple (foo)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('valfoo')
    })

    it('simple (bar)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar`)
      const a = await config.get('bar.keyaaa')
      expect(a).toEqual('valbar')
    })

    it('implicit boolean value', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb
      keyccc = valccc`)
      const a = await config.get('foo.keybbb')
      expect(a).toEqual('true')
    })

    it('section case insensitive', async () => {
      const config = GitConfig.from(`[Foo]
      keyaaa = valaaa`)
      const a = await config.get('FOO.keyaaa')
      expect(a).toEqual('valaaa')
    })

    it('subsection case sensitive', async () => {
      const config = GitConfig.from(`[Foo "BAR"]
      keyaaa = valaaa`)
      const a = await config.get('Foo.bar.keyaaa')
      expect(a).toBeUndefined()
      const b = await config.get('Foo.BAR.keyaaa')
      expect(b).toBe('valaaa')
    })

    it('variable name insensitive', async () => {
      const config = GitConfig.from(`[foo]
      KeyAaa = valaaa`)
      const a = await config.get('foo.KEYaaa')
      expect(a).toEqual('valaaa')
    })

    it('last (when several)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb = valbbb
      keybbb = valBBB`)
      const a = await config.get('foo.keybbb')
      expect(a).toEqual('valBBB')
    })

    it('multiple', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb = valbbb
      keybbb = valBBB`)
      const a = await config.getall('foo.keybbb')
      expect(a).toEqual(['valbbb', 'valBBB'])
    })

    it('multiple (case insensitive)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb = valbbb
      KEYBBB = valBBB`)
      const a = await config.getall('foo.keybbb')
      expect(a).toEqual(['valbbb', 'valBBB'])
      const b = await config.getall('foo.KEYBBB')
      expect(b).toEqual(['valbbb', 'valBBB'])
    })

    it('subsection', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git
      [remote "bar"]
      url = https://bar.com/project.git`)
      const a = await config.get('remote.bar.url')
      expect(a).toEqual('https://bar.com/project.git')
    })

    it('comment after the section header', async () => {
      const config = GitConfig.from(`[foo] # comment
      keyaaa = valaaa
      [remote "bar"] ; comment
      url = https://bar.com/project.git`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('valaaa')
      const b = await config.get('remote.bar.url')
      expect(b).toEqual('https://bar.com/project.git')
    })

    it('several spaces or a tab before the subsection', async () => {
      const config = GitConfig.from(`[remote  "foo"]
      url = https://foo.com/project.git
      [remote	"bar"]
      url = https://bar.com/project.git`)
      const a = await config.get('remote.foo.url')
      expect(a).toEqual('https://foo.com/project.git')
      const b = await config.get('remote.bar.url')
      expect(b).toEqual('https://bar.com/project.git')
    })

    it('escaped subsection', async () => {
      const config = GitConfig.from(`[foo "a\\"b\\\\c\\d"]
      keyaaa = valaaa`)
      const a = await config.get('foo.a"b\\cd.keyaaa')
      expect(a).toEqual('valaaa')
    })

    it('variable name with digits', async () => {
      const config = GitConfig.from(`[foo]
      key1 = val1
      key2aaa = val2`)
      const a = await config.get('foo.key1')
      expect(a).toEqual('val1')
      const b = await config.get('foo.key2aaa')
      expect(b).toEqual('val2')
    })

    it('tabs around the equal sign', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa	=	valaaa`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('valaaa')
    })
  })

  describe('handle comments', () => {
    it('lines starting with # or ;', async () => {
      const config = GitConfig.from(`[foo]
      #keyaaa = valaaa
      ;keybbb = valbbb
      keyccc = valccc`)
      const a = await config.get('foo.#keyaaa')
      expect(a).toBeUndefined()
      const b = await config.get('foo.;keybbb')
      expect(b).toBeUndefined()
    })

    it('variable lines with # or ; at the end (get)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa #comment #aaa
      keybbb = valbbb ;comment ;bbb
      keyccc = valccc`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('valaaa')
      const b = await config.get('foo.keybbb')
      expect(b).toEqual('valbbb')
    })

    it('variable lines with # or ; at the end (set)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa #comment #aaa
      keybbb = valbbb ;comment ;bbb
      keyccc = valccc`)
      await config.set('foo.keyaaa', 'newvalaaa')
      await config.set('foo.keybbb', 'newvalbbb')
      expect(config.toString()).toEqual(`[foo]
\tkeyaaa = newvalaaa
\tkeybbb = newvalbbb
      keyccc = valccc`)
    })

    it('ignore quoted # or ;', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa " #commentaaa"
      keybbb = valbbb " ;commentbbb"
      keyccc = valccc`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('valaaa  #commentaaa')
      const b = await config.get('foo.keybbb')
      expect(b).toEqual('valbbb  ;commentbbb')
    })
  })

  describe('handle quotes', () => {
    it('simple', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = "valaaa"`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('valaaa')
    })

    it('escaped', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = \\"valaaa`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('"valaaa')
    })

    it('multiple', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = "val" aaa
      keybbb = val "a" a"a"`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('val aaa')
      const b = await config.get('foo.keybbb')
      expect(b).toEqual('val a aa')
    })

    it('odd number of quotes', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = "val" a "aa`)
      const a = await config.get('foo.keybbb')
      expect(a).toBeUndefined()
    })

    it('# in quoted values', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = "#valaaa"`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('#valaaa')
    })

    it('; in quoted values', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = "val;a;a;a"`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('val;a;a;a')
    })

    it('# after quoted values', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = "valaaa" # comment`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('valaaa')
    })

    it('; after quoted values', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = "valaaa" ; comment`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('valaaa')
    })

    it('comment after a quoted value with ; or #', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = "val;aaa" # comment
      keybbb = "val#bbb" ; comment`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('val;aaa')
      const b = await config.get('foo.keybbb')
      expect(b).toEqual('val#bbb')
    })
  })

  describe('handle escape sequences', () => {
    it('backslash', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = C:\\\\Users\\\\me\\\\.gitignore`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('C:\\Users\\me\\.gitignore')
    })

    it('tab, newline and backspace', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = log\\t--oneline
      keybbb = line1\\nline2
      keyccc = val\\bccc`)
      const a = await config.get('foo.keyaaa')
      expect(a).toEqual('log\t--oneline')
      const b = await config.get('foo.keybbb')
      expect(b).toEqual('line1\nline2')
      const c = await config.get('foo.keyccc')
      expect(c).toEqual('val\bccc')
    })

    it('quotes and backslashes together', async () => {
      const config = GitConfig.from(`[core]
      sshCommand = ssh -i \\"C:\\\\keys\\\\id_rsa\\"`)
      const a = await config.get('core.sshCommand')
      expect(a).toEqual('ssh -i "C:\\keys\\id_rsa"')
    })
  })

  describe('get cast value', () => {
    it('using schema', async () => {
      const config = GitConfig.from(`[core]
      repositoryformatversion = 0
      filemode = true
      bare = false
      logallrefupdates = true
      symlinks = false
      ignorecase = true
      bigFileThreshold = 2`)
      const a = await config.get('core.repositoryformatversion')
      const b = await config.get('core.filemode')
      const c = await config.get('core.bare')
      const d = await config.get('core.logallrefupdates')
      const e = await config.get('core.symlinks')
      const f = await config.get('core.ignorecase')
      const g = await config.get('core.bigFileThreshold')
      expect(a).toEqual('0')
      expect(b).toEqual(true)
      expect(c).toEqual(false)
      expect(d).toEqual(true)
      expect(e).toEqual(false)
      expect(f).toEqual(true)
      expect(g).toEqual(2)
    })

    it('numeric boolean', async () => {
      const config = GitConfig.from(`[core]
      filemode = 1
      bare = 0`)
      const a = await config.get('core.filemode')
      const b = await config.get('core.bare')
      expect(a).toEqual(true)
      expect(b).toEqual(false)
    })

    it('special boolean', async () => {
      const config = GitConfig.from(`[core]
      filemode = off
      bare = on
      logallrefupdates = no
      symlinks = true`)
      const a = await config.get('core.filemode')
      const b = await config.get('core.bare')
      const c = await config.get('core.logallrefupdates')
      const d = await config.get('core.symlinks')
      expect(a).toEqual(false)
      expect(b).toEqual(true)
      expect(c).toEqual(false)
      expect(d).toEqual(true)
    })

    it('boolean spellings from canonical git', async () => {
      // git_parse_maybe_bool in config.c accepts 0/1 and an empty value,
      // and a bare key (no `=`) means true. Verified against git 2.43.0:
      // `ignorecase = 0` -> false, `= 1` -> true, `=` -> false.
      const config0 = GitConfig.from(`[core]
      ignorecase = 0`)
      const config1 = GitConfig.from(`[core]
      ignorecase = 1`)
      const configEmpty = GitConfig.from(`[core]
      ignorecase =`)
      const configBare = GitConfig.from(`[core]
      ignorecase`)
      expect(await config0.get('core.ignorecase')).toEqual(false)
      expect(await config1.get('core.ignorecase')).toEqual(true)
      expect(await configEmpty.get('core.ignorecase')).toEqual(false)
      expect(await configBare.get('core.ignorecase')).toEqual(true)
    })

    it('integer booleans beyond 0 and 1', async () => {
      // git_parse_maybe_bool in config.c accepts any integer: zero is
      // false and nonzero is true. Verified against git 2.43.0:
      // `ignorecase = 2` -> true, `= -1` -> true, `= 42` -> true.
      const config2 = GitConfig.from(`[core]
      ignorecase = 2`)
      const configNeg = GitConfig.from(`[core]
      ignorecase = -1`)
      const config42 = GitConfig.from(`[core]
      ignorecase = 42`)
      expect(await config2.get('core.ignorecase')).toEqual(true)
      expect(await configNeg.get('core.ignorecase')).toEqual(true)
      expect(await config42.get('core.ignorecase')).toEqual(true)
    })

    it('accepts git integer suffixes as booleans', async () => {
      // git 2.43.0 accepts `2k` as boolean `true`: its boolean parser
      // uses the integer parser, which supports unit suffixes.
      // `0k` is still zero, hence false.
      const configSuffix = GitConfig.from(`[core]
      ignorecase = 2k`)
      const configZeroSuffix = GitConfig.from(`[core]
      ignorecase = 0k`)
      const configMeg = GitConfig.from(`[core]
      ignorecase = 2m`)
      expect(await configSuffix.get('core.ignorecase')).toEqual(true)
      expect(await configZeroSuffix.get('core.ignorecase')).toEqual(false)
      expect(await configMeg.get('core.ignorecase')).toEqual(true)
    })

    it('accepts hexadecimal integers as booleans', async () => {
      // git 2.43.0 accepts hex ints via its integer parser (strtol base
      // 0), with the same k/m/g suffixes: `0x1k` -> true, `0x0` -> false.
      // Verified against git 2.43.0 with `git config --get --bool`.
      const configHex = GitConfig.from(`[core]
      ignorecase = 0x1k`)
      const configHexZero = GitConfig.from(`[core]
      ignorecase = 0x0`)
      const configHexPlain = GitConfig.from(`[core]
      ignorecase = 0x2`)
      expect(await configHex.get('core.ignorecase')).toEqual(true)
      expect(await configHexZero.get('core.ignorecase')).toEqual(false)
      expect(await configHexPlain.get('core.ignorecase')).toEqual(true)
    })

    it('ignores section headers when looking up a value', async () => {
      // `[core.ignorecase]` as a section header normalizes to the same
      // path as the `ignorecase` variable under `[core]`; a later header
      // must not override the variable's value with null. Verified
      // against git 2.43.0: `git config --get core.ignorecase` still
      // returns true.
      const config = GitConfig.from(`[core]
      ignorecase = true
      [core.ignorecase]`)
      expect(await config.get('core.ignorecase')).toEqual(true)
      expect(typeof (await config.get('core.ignorecase'))).toEqual('boolean')
      expect(await config.getall('core.ignorecase')).toEqual([true])
    })

    it('rejects non-integer boolean values', async () => {
      const configFloat = GitConfig.from(`[core]
      ignorecase = 2.5`)
      const configWord = GitConfig.from(`[core]
      ignorecase = maybe`)
      await expect(configFloat.get('core.ignorecase')).rejects.toThrow()
      await expect(configWord.get('core.ignorecase')).rejects.toThrow()
    })

    it('does not decode subsection entries with top-level decoders', async () => {
      // `[core "topic"]` has its own namespace: its `ignorecase` keeps
      // the raw value instead of being decoded (and rejected) as a
      // boolean.
      const config = GitConfig.from(`[Core "topic"]
      IgnoreCase = custom`)
      expect(await config.get('core.topic.ignorecase')).toEqual('custom')
      // ...while a top-level entry still decodes.
      const top = GitConfig.from(`[Core]
      IgnoreCase = false`)
      expect(await top.get('core.ignorecase')).toEqual(false)
      expect(typeof (await top.get('core.ignorecase'))).toEqual('boolean')
    })

    it('does not resolve decoders through the prototype chain', async () => {
      // `schema['constructor']` would otherwise resolve the inherited
      // Object constructor: `[constructor] length = 3` threw
      // `fn is not a function`, and `[core] constructor = hello` came
      // back as a String object instead of the string 'hello'.
      const configA = GitConfig.from(`[constructor]
      length = 3`)
      expect(await configA.get('constructor.length')).toEqual('3')
      const configB = GitConfig.from(`[core]
      constructor = hello`)
      const value = await configB.get('core.constructor')
      expect(value).toEqual('hello')
      expect(typeof value).toEqual('string')
    })

    it('schema lookup is case-insensitive for section and key names', async () => {
      // The key is found by its normalized path, so the decoder lookup must
      // use the same normalization — otherwise `ignoreCase = false` comes
      // back as the string "false" instead of the boolean false.
      const config = GitConfig.from(`[Core]
      IgnoreCase = false`)
      expect(await config.get('core.ignorecase')).toEqual(false)
      expect(await config.get('core.ignoreCase')).toEqual(false)
      expect(typeof (await config.get('core.ignorecase'))).toEqual('boolean')
    })

    it('numeric suffix', async () => {
      const configA = GitConfig.from(`[core]
      bigFileThreshold = 2k`)
      const configB = GitConfig.from(`[core]
      bigFileThreshold = 2m`)
      const configC = GitConfig.from(`[core]
      bigFileThreshold = 2g`)
      const a = await configA.get('core.bigFileThreshold')
      const b = await configB.get('core.bigFileThreshold')
      const c = await configC.get('core.bigFileThreshold')
      expect(a).toEqual(2048)
      expect(b).toEqual(2097152)
      expect(c).toEqual(2147483648)
    })
  })

  describe('insert new value', () => {
    it('existing section', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa`)
      await config.set('foo.keybbb', 'valbbb')
      expect(config.toString()).toEqual(`[foo]
\tkeybbb = valbbb
      keyaaa = valaaa`)
    })

    it('variable name with digits', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa`)
      await config.set('foo.key2', 'val2')
      expect(config.toString()).toEqual(`[foo]
	key2 = val2
      keyaaa = valaaa`)
    })

    it('existing section (case insensitive)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa`)
      await config.set('FOO.keybbb', 'valbbb')
      expect(config.toString()).toEqual(`[foo]
\tkeybbb = valbbb
      keyaaa = valaaa`)
    })

    it('existing subsection', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git`)
      await config.set('remote.foo.fetch', 'foo')
      expect(config.toString()).toEqual(`[remote "foo"]
\tfetch = foo
      url = https://foo.com/project.git`)
    })

    it('existing subsection (case insensitive)', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git`)
      await config.set('REMOTE.foo.fetch', 'foo')
      expect(config.toString()).toEqual(`[remote "foo"]
\tfetch = foo
      url = https://foo.com/project.git`)
    })

    it('existing subsection with dots in key', async () => {
      const config = GitConfig.from(`[remote "foo.bar"]
      url = https://foo.com/project.git`)
      await config.set('remote.foo.bar.url', 'https://bar.com/project.git')
      expect(config.toString()).toEqual(`[remote "foo.bar"]
\turl = https://bar.com/project.git`)
    })

    it('new section', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa`)
      await config.set('bar.keyaaa', 'valaaa')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valaaa
[bar]
\tkeyaaa = valaaa`)
    })

    it('new subsection', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git`)
      await config.set('remote.bar.url', 'https://bar.com/project.git')
      expect(config.toString()).toEqual(`[remote "foo"]
      url = https://foo.com/project.git
[remote "bar"]
\turl = https://bar.com/project.git`)
    })

    it('new subsection with dots in key', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git`)
      await config.set('remote.bar.baz.url', 'https://bar.com/project.git')
      expect(config.toString()).toEqual(`[remote "foo"]
      url = https://foo.com/project.git
[remote "bar.baz"]
\turl = https://bar.com/project.git`)
    })

    it('new value with #', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git`)
      await config.set('remote.foo.bar', 'hello#world')
      expect(config.toString()).toEqual(`[remote "foo"]
\tbar = "hello#world"
      url = https://foo.com/project.git`)
    })

    it('new value with ;', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git`)
      await config.set('remote.foo.bar', 'hello;world')
      expect(config.toString()).toEqual(`[remote "foo"]
\tbar = "hello;world"
      url = https://foo.com/project.git`)
    })

    it('new value with backslashes and quotes', async () => {
      const config = GitConfig.from(`[core]`)
      await config.set('core.excludesFile', 'C:\\Users\\me\\.gitignore')
      await config.set('core.sshCommand', 'ssh -i "C:\\keys\\id_rsa"')
      expect(config.toString()).toEqual(`[core]
\tsshCommand = ssh -i \\"C:\\\\keys\\\\id_rsa\\"
\texcludesFile = C:\\\\Users\\\\me\\\\.gitignore`)
      const reparsed = GitConfig.from(config.toString())
      expect(await reparsed.get('core.excludesFile')).toEqual(
        'C:\\Users\\me\\.gitignore'
      )
      expect(await reparsed.get('core.sshCommand')).toEqual(
        'ssh -i "C:\\keys\\id_rsa"'
      )
    })

    it('new value with leading or trailing spaces', async () => {
      const config = GitConfig.from(`[foo]`)
      await config.set('foo.bar', ' hello world ')
      expect(config.toString()).toEqual(`[foo]
\tbar = " hello world "`)
      const reparsed = GitConfig.from(config.toString())
      expect(await reparsed.get('foo.bar')).toEqual(' hello world ')
    })

    it('new value with tab, newline, # and quotes', async () => {
      const config = GitConfig.from(`[foo]`)
      await config.set('foo.bar', 'a\tb\nc # "d"')
      expect(config.toString()).toEqual(`[foo]
\tbar = "a\\tb\\nc # \\"d\\""`)
      const reparsed = GitConfig.from(config.toString())
      expect(await reparsed.get('foo.bar')).toEqual('a\tb\nc # "d"')
    })
  })

  describe('replace value', () => {
    it('simple', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar
      keybbb = valbbb`)
      await config.set('bar.keyaaa', 'newvalbar')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valfoo
      [bar]
\tkeyaaa = newvalbar
      keybbb = valbbb`)
    })

    it('simple (case insensitive)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar
      keybbb = valbbb`)
      await config.set('BAR.keyaaa', 'newvalbar')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valfoo
      [bar]
\tkeyaaa = newvalbar
      keybbb = valbbb`)
    })

    it('simple (case sensitive key)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar
      keybbb = valbbb`)
      await config.set('BAR.KEYAAA', 'newvalbar')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valfoo
      [bar]
\tKEYAAA = newvalbar
      keybbb = valbbb`)
    })

    it('last (when several)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb = valbbb
      keybbb = valBBB`)
      await config.set('foo.keybbb', 'newvalBBB')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valaaa
      keybbb = valbbb
\tkeybbb = newvalBBB`)
    })

    it('subsection', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git
      [remote "bar"]
      url = https://bar.com/project.git`)
      await config.set('remote.foo.url', 'https://foo.com/project-foo.git')
      expect(config.toString()).toEqual(`[remote "foo"]
\turl = https://foo.com/project-foo.git
      [remote "bar"]
      url = https://bar.com/project.git`)
    })
  })

  describe('append a value to existing key', () => {
    it('simple', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar
      keybbb = valbbb`)
      await config.append('bar.keyaaa', 'newvalbar')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar
\tkeyaaa = newvalbar
      keybbb = valbbb`)
    })

    it('simple (case insensitive)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar
      keybbb = valbbb`)
      await config.append('bar.KEYAAA', 'newvalbar')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valfoo
      [bar]
      keyaaa = valbar
\tKEYAAA = newvalbar
      keybbb = valbbb`)
    })

    it('subsection', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git
      [remote "bar"]
      url = https://bar.com/project.git`)
      await config.append('remote.baz.url', 'https://baz.com/project.git')
      expect(config.toString()).toEqual(`[remote "foo"]
      url = https://foo.com/project.git
      [remote "bar"]
      url = https://bar.com/project.git
[remote "baz"]
\turl = https://baz.com/project.git`)
    })
  })

  describe('remove value', () => {
    it('simple', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb = valbbb`)
      await config.set('foo.keyaaa')
      expect(config.toString()).toEqual(`[foo]
      keybbb = valbbb`)
    })

    it('simple (case insensitive)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb = valbbb`)
      await config.set('FOO.keyaaa')
      expect(config.toString()).toEqual(`[foo]
      keybbb = valbbb`)
    })

    it('last (when several)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valone
      keyaaa = valtwo`)
      await config.set('foo.keyaaa')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valone`)
    })

    it('subsection', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git
      [remote "bar"]
      url = https://bar.com/project.git`)
      await config.set('remote.foo.url')
      expect(config.toString()).toEqual(`[remote "foo"]
      [remote "bar"]
      url = https://bar.com/project.git`)
    })
  })

  describe('handle errors', () => {
    it('get unknown key', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb = valbbb`)
      const a = await config.get('foo.unknown')
      expect(a).toBeUndefined()
    })

    it('get unknown section', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa
      keybbb = valbbb`)
      const a = await config.get('bar.keyaaa')
      expect(a).toBeUndefined()
    })

    it('get unknown subsection', async () => {
      const config = GitConfig.from(`[remote "foo"]
      url = https://foo.com/project.git
      [remote "bar"]
      url = https://bar.com/project.git`)
      const a = await config.get('remote.unknown.url')
      expect(a).toBeUndefined()
    })

    it('section is only alphanum _ and . (get)', async () => {
      const config = GitConfig.from(`[fo o]
      keyaaa = valaaa
      [ba~r]
      keyaaa = valaaa
      [ba?z]
      keyaaa = valaaa`)
      const a = await config.get('fo o.keyaaa')
      expect(a).toBeUndefined()
      const b = await config.get('ba~r.keyaaa')
      expect(b).toBeUndefined()
      const c = await config.get('ba?z.keyaaa')
      expect(c).toBeUndefined()
    })

    it('section is only alphanum _ and . (set)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valfoo`)
      await config.set('ba?r.keyaaa', 'valbar')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valfoo`)
    })

    it('variable name is only alphanum _ (get)', async () => {
      const config = GitConfig.from(`[foo]
      key aaa = valaaa
      key?bbb = valbbb
      key%ccc = valccc
      key.ddd = valddd`)
      const a = await config.get('foo.key aaa')
      expect(a).toBeUndefined()
      const b = await config.get('foo.key?bbb')
      expect(b).toBeUndefined()
      const c = await config.get('foo.key%ccc')
      expect(c).toBeUndefined()
      const d = await config.get('foo.key.ddd')
      expect(d).toBeUndefined()
    })

    it('variable name is only alphanum _ (set)', async () => {
      const config = GitConfig.from(`[foo]
      keyaaa = valaaa`)
      await config.set('foo.key bbb', 'valbbb')
      await config.set('foo.key?ccc', 'valccc')
      await config.set('foo.key%ddd', 'valddd')
      expect(config.toString()).toEqual(`[foo]
      keyaaa = valaaa`)
    })
  })

  describe('get subsections', () => {
    it('simple', async () => {
      const config = GitConfig.from(`[one]
      keyaaa = valaaa
          
      [remote "foo"]
      url = https://foo.com/project.git

      [remote "bar"]
      url = https://bar.com/project.git
            
      [two]
      keyaaa = valaaa`)
      const subsections = await config.getSubsections('remote')
      expect(subsections).toEqual(['foo', 'bar'])
    })
  })

  describe('delete section', () => {
    it('simple', async () => {
      const config = GitConfig.from(`[one]
      keyaaa = valaaa
[two]
      keybbb = valbbb`)
      await config.deleteSection('one')
      expect(config.toString()).toEqual(`[two]
      keybbb = valbbb`)
    })

    it('subsection', async () => {
      const config = GitConfig.from(`[one]
      keyaaa = valaaa
      
      [remote "foo"]
      url = https://foo.com/project.git
      ; this is a comment
      
      [remote "bar"]
      url = https://bar.com/project.git`)
      await config.deleteSection('remote', 'foo')
      expect(config.toString()).toEqual(`[one]
      keyaaa = valaaa
      
      [remote "bar"]
      url = https://bar.com/project.git`)
    })
  })

  describe('has section', () => {
    it('ignores case in the section name and matches the old form, like get', async () => {
      const config = GitConfig.from(`[Remote "origin"]
      url = https://foo.com/project.git
      [remote.upstream]
      url = https://bar.com/project.git`)
      expect(await config.hasSection('remote', 'origin')).toBe(true)
      expect(await config.hasSection('remote', 'upstream')).toBe(true)
      expect(await config.hasSection('remote', 'mirror')).toBe(false)
      expect(await config.hasSection('branch', 'origin')).toBe(false)
    })
  })
})
