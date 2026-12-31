import '../typedefs.js'

import { GitConfig, bool } from '../models/GitConfig.js'

const parseEnvBool = raw => {
  const val = raw.trim().toLowerCase()
  // Match Git's numeric boolean parsing, including k/m/g unit suffixes.
  if (/^[-+]?\d+[kmg]?$/.test(val)) return parseInt(val, 10) !== 0
  if (/^[-+]?0x[0-9a-f]+[kmg]?$/.test(val)) return parseInt(val, 16) !== 0
  try {
    return bool(val)
  } catch (err) {
    // Invalid value behaves like unset, so system config is still read.
    return false
  }
}

/**
 * Manages access to the Git configuration file, providing methods to read and save configurations.
 */
export class GitConfigManager {
  /**
   * Reads the Git configuration file from the specified `.git` directory.
   *
   * @param {object} opts - Options for reading the Git configuration.
   * @param {FSClient} opts.fs - A file system implementation.
   * @param {string} opts.gitdir - The path to the `.git` directory.
   * @returns {Promise<GitConfig>} A `GitConfig` object representing the parsed configuration.
   */
  static async get({ fs, gitdir }) {
    // We can improve efficiency later if needed.
    // TODO: read from full list of git config files
    const text = await fs.read(`${gitdir}/config`, { encoding: 'utf8' })
    return GitConfig.from(text)
  }

  /**
   * Saves the provided Git configuration to the specified `.git` directory.
   *
   * @param {object} opts - Options for saving the Git configuration.
   * @param {FSClient} opts.fs - A file system implementation.
   * @param {string} opts.gitdir - The path to the `.git` directory.
   * @param {GitConfig} opts.config - The `GitConfig` object to save.
   * @returns {Promise<void>} Resolves when the configuration has been successfully saved.
   */
  static async save({ fs, gitdir, config }) {
    // We can improve efficiency later if needed.
    // TODO: handle saving to the correct global/user/repo location
    await fs.write(`${gitdir}/config`, config.toString(), {
      encoding: 'utf8',
    })
  }

  /**
   * Reads `GIT_CONFIG_SYSTEM` (unless `GIT_CONFIG_NOSYSTEM` is truthy) then
   * `GIT_CONFIG_GLOBAL`, so global overrides system. Read only: the result is
   * never saved, so a later `save()` of the local config cannot copy these
   * entries into the repository. A missing or unreadable file is the same as
   * no config.
   *
   * `process` is read here, not at load time, so the browser build can drop it.
   *
   * @param {object} opts
   * @param {FSClient} opts.fs
   * @returns {Promise<GitConfig|null>}
   */
  static async getExternal({ fs }) {
    const env = typeof process !== 'undefined' && process.env
    if (!env) return null
    const noSystem = env.GIT_CONFIG_NOSYSTEM
      ? parseEnvBool(env.GIT_CONFIG_NOSYSTEM)
      : false
    const paths = noSystem
      ? [env.GIT_CONFIG_GLOBAL]
      : [env.GIT_CONFIG_SYSTEM, env.GIT_CONFIG_GLOBAL]
    const parsedConfig = []
    // System first, then global so global overrides system (matches git precedence).
    for (const path of paths) {
      if (!path) continue
      try {
        const text = await fs.read(path, { encoding: 'utf8' })
        if (!text) continue
        parsedConfig.push(...GitConfig.from(text).parsedConfig)
      } catch (err) {
        // Missing or unreadable external config is treated as unset.
      }
    }
    if (parsedConfig.length === 0) return null
    const config = GitConfig.from('')
    config.parsedConfig = parsedConfig
    return config
  }
}
