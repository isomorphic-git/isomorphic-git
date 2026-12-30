import { InternalError } from '../errors/InternalError.js'

export class GitRefSpec {
  constructor({
    remotePath,
    remoteSuffix = '',
    localPath,
    localSuffix = '',
    force,
    matchPrefix,
    negative = false,
  }) {
    Object.assign(this, {
      remotePath,
      remoteSuffix,
      localPath,
      localSuffix,
      force,
      matchPrefix,
      negative,
    })
  }

  static from(refspec) {
    // A negative refspec like `^refs/heads/tmp/*` excludes the refs it matches,
    // and a refspec without a destination like `refs/heads/main` doesn't store
    // the ref locally.
    if (refspec.startsWith('^') || !refspec.includes(':')) {
      const negative = refspec.startsWith('^')
      const [, forceMatch, remote] = refspec
        .slice(negative ? 1 : 0)
        .match(/^(\+?)(.*)$/)
      // The `*` of a pattern can be followed by the rest of the name, like
      // `refs/heads/*-tmp`.
      const star = remote.indexOf('*')
      return new GitRefSpec({
        remotePath: star === -1 ? remote : remote.slice(0, star),
        remoteSuffix: star === -1 ? '' : remote.slice(star + 1),
        localPath: null,
        force: forceMatch === '+',
        matchPrefix: star !== -1,
        negative,
      })
    }
    const [, forceMatch, remote, local] = refspec.match(/^(\+?)(.*?):(.*)$/)
    const force = forceMatch === '+'
    // The `*` of a pattern can be followed by the rest of the name on
    // either side, like `refs/heads/*-tmp:refs/remotes/origin/*-tmp`.
    const remoteStar = remote.indexOf('*')
    const localStar = local.indexOf('*')
    const remoteIsGlob = remoteStar !== -1
    const localIsGlob = localStar !== -1
    // validate
    // TODO: Make this check more nuanced, and depend on whether this is a fetch refspec or a push refspec
    if (remoteIsGlob !== localIsGlob) {
      throw new InternalError('Invalid refspec')
    }
    return new GitRefSpec({
      remotePath: remoteIsGlob ? remote.slice(0, remoteStar) : remote,
      remoteSuffix: remoteIsGlob ? remote.slice(remoteStar + 1) : '',
      localPath: localIsGlob ? local.slice(0, localStar) : local,
      localSuffix: localIsGlob ? local.slice(localStar + 1) : '',
      force,
      matchPrefix: remoteIsGlob,
    })
    // TODO: We need to run resolveRef on both paths to expand them to their full name.
  }

  matches(remoteBranch) {
    // Like canonical git, the `*` matches any part of the name, even an empty
    // one, as long as the prefix and the suffix don't overlap.
    return this.matchPrefix
      ? remoteBranch.length >=
          this.remotePath.length + this.remoteSuffix.length &&
          remoteBranch.startsWith(this.remotePath) &&
          remoteBranch.endsWith(this.remoteSuffix)
      : remoteBranch === this.remotePath
  }

  translate(remoteBranch) {
    if (this.localPath === null) return null
    if (this.matchPrefix) {
      if (this.matches(remoteBranch)) {
        const matched = remoteBranch.slice(
          this.remotePath.length,
          remoteBranch.length - this.remoteSuffix.length
        )
        return this.localPath + matched + this.localSuffix
      }
    } else {
      if (remoteBranch === this.remotePath) return this.localPath
    }
    return null
  }

  reverseTranslate(localBranch) {
    if (this.localPath === null) return null
    if (this.matchPrefix) {
      if (
        localBranch.length >= this.localPath.length + this.localSuffix.length &&
        localBranch.startsWith(this.localPath) &&
        localBranch.endsWith(this.localSuffix)
      ) {
        const matched = localBranch.slice(
          this.localPath.length,
          localBranch.length - this.localSuffix.length
        )
        return this.remotePath + matched + this.remoteSuffix
      }
    } else {
      if (localBranch === this.localPath) return this.remotePath
    }
    return null
  }
}
