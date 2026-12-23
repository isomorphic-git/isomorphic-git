import '../typedefs.js'

import { GitConfig } from '../models/GitConfig.js'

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
   * Reads the config file named by `GIT_CONFIG_GLOBAL`, or `GIT_CONFIG_SYSTEM`
   * when no global file is named. Read only: the result is never saved, so a
   * later `save()` of the local config cannot copy these entries into the
   * repository. A missing or unreadable file is the same as no config.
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
    const parsedConfig = []
    // System first, then global so global overrides system (matches git precedence).
    for (const path of [env.GIT_CONFIG_SYSTEM, env.GIT_CONFIG_GLOBAL]) {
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
