/**
 * The tree a commit makes, as a folder a check can run in (#918).
 *
 * Several sessions share one working tree, so a check run there judges
 * everyone's half-finished work, not the commit. The commit's tree is an index:
 * in a pre-commit hook the one Git exports as `GIT_INDEX_FILE` (for
 * `git commit -- <paths>`, a temporary index holding those paths and every
 * other file at HEAD); for `pnpm rules --files`, one built here from HEAD with
 * those paths as the working tree holds them. `mirror` checks that index out
 * into a folder kept between runs, so each run rewrites only what changed since
 * the last (about 0.7 s, where a fresh copy of the 10,000 files takes 7 s).
 *
 * The folder is a workspace of its own, with its own `pnpm install`: a project
 * compiles the source of the packages it depends on, and each of those files
 * finds its dependencies by walking up to its own package's `node_modules`, so
 * no one borrowed `node_modules` serves them all. The install follows the
 * commit's lockfile, and runs again only when that or a manifest changed (about
 * 45 s the first time, from pnpm's store; nothing when unchanged). Nothing is
 * linked into this tree: a copy linked into this one's `node_modules` emptied
 * it once, when the copy was deleted (docs/agents/traps-tooling-git.md).
 *
 * A mirror is `.rules-tree-<slot>/` (git-ignored), with a private index
 * under the git directory (`rules-tree/`) that records what it holds; a slot is
 * locked while a run uses it, so two sessions committing at once take two slots.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const SLOTS = 16
const MIRROR = /^\.rules-tree-\d+$/

/** `env` without Git's variables: a hook exports `GIT_DIR` and `GIT_INDEX_FILE`, and every git here says which it means. */
export const withoutGit = env =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('GIT_')))

const git = (args, { cwd, env, input }) => {
  const done = spawnSync('git', args, {
    cwd,
    env,
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  })
  if (done.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${done.stderr}`)
  return done.stdout.trim()
}

/** A path git prints for `root`, made absolute (`--git-path` answers relative to the folder it ran in). */
const gitPath = (root, env, name) =>
  resolve(root, git(['rev-parse', '--git-path', name], { cwd: root, env }))

/**
 * The index a commit made now would write: `GIT_INDEX_FILE` when `env` holds it
 * (a hook, or the temporary-index recipe), else the repository's own.
 */
export const stagedIndex = ({ root, env }) => gitPath(root, env, 'index')

/**
 * A new index holding HEAD with `paths` as the working tree holds them (a
 * deleted path removed): the tree `git commit -- <paths>` makes. The caller
 * removes the file.
 */
export const pathsIndex = ({ root, env, paths }) => {
  const clean = withoutGit(env)
  const store = gitPath(root, clean, 'rules-tree')
  mkdirSync(store, { recursive: true })
  const index = join(store, `files-${process.pid}-${Date.now()}.index`)
  const at = { cwd: root, env: { ...clean, GIT_INDEX_FILE: index } }
  git(['read-tree', 'HEAD'], at)
  git(['update-index', '--add', '--remove', '-z', '--stdin'], {
    ...at,
    input: paths.map(path => `${path}\0`).join(''),
  })
  return index
}

/** The tree object `index` holds. */
export const treeOf = ({ root, env, index }) =>
  git(['write-tree'], { cwd: root, env: { ...withoutGit(env), GIT_INDEX_FILE: index } })

/** What an install is made from, as git pathspecs; the lockfile says whether there is one to make. */
const INSTALLED_FROM = [
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  ':(glob)**/package.json',
  ':(glob)**/.npmrc',
  ':(glob)**/patches/**',
]

/** What a system error says of a file: its code, then the message, the call and the path. A full disk is every slot's. */
const FILE_ERROR = /\bE(?!NOSPC)[A-Z]+: [^\n]*?, \w+ '[^'\n]+'/

/** An install that failed; `file` is what the system said of a file in the way, where that is why. */
class InstallFailed extends Error {
  constructor(output) {
    super(`rules: pnpm install of the commit's tree failed:\n${output}`)
    this.file = FILE_ERROR.exec(output)?.[0]
  }
}

/** Installs the packages the tree in `dir` names, unless what is there was installed from the same files. */
const install = ({ dir, at, clean }) => {
  if (!existsSync(join(dir, 'pnpm-lock.yaml'))) return
  const from = git(['ls-files', '-s', '--', ...INSTALLED_FROM], { cwd: dir, env: at })
  const stamp = join(dir, 'node_modules', '.rules-installed')
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === from) return
  // Gone while the install runs: one cut short is made again.
  rmSync(stamp, { force: true })
  // No script runs: the root's `prepare` would set this repository's hooks.
  const done = spawnSync('pnpm install --frozen-lockfile --prefer-offline --ignore-scripts', {
    cwd: dir,
    env: { ...clean, CI: 'true' },
    shell: true,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  })
  if (done.status !== 0) throw new InstallFailed(`${done.stdout}${done.stderr}`)
  writeFileSync(stamp, from)
}

const alive = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists and belongs to someone else.
    return error.code === 'EPERM'
  }
}

/** Takes the lock folder `lock`, or a stale one (its process gone); false when another run holds it. */
const take = lock => {
  for (let tries = 0; tries < 2; tries++) {
    try {
      mkdirSync(lock)
      writeFileSync(join(lock, 'pid'), String(process.pid))
      return true
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const pidFile = join(lock, 'pid')
      const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : undefined
      // A lock with no pid is one being taken now, unless it is a minute old.
      const stale = pid === undefined ? Date.now() - statSync(lock).mtimeMs > 60_000 : !alive(pid)
      if (!stale) return false
      rmSync(lock, { recursive: true, force: true })
    }
  }
  return false
}

/**
 * Checks `tree` out into a mirror, installs its packages and locks it: `{ dir, env,
 * release }`, where `env` is what a check run in `dir` gets, so its own git
 * reads (`ls-files`, `cat-file`, `diff --cached HEAD`) see the commit's tree
 * too: the repository's git directory, `dir` as the work tree, and the
 * mirror's index, which holds `tree`. `GIT_OPTIONAL_LOCKS=0` keeps a
 * `git status` from writing to it.
 *
 * A slot whose install a file stops is given back, and the next is tried: every
 * mirror links its native files from pnpm's one store, and Windows removes no
 * link to an `.exe` or `.node` that any process has loaded, so a mirror whose
 * install was cut short cannot install while a test runs anywhere. An install
 * that fails for the commit's sake (its lockfile) fails in every slot, and is
 * not tried again.
 */
export const mirror = ({ root, env, tree }) => {
  const clean = withoutGit(env)
  const gitDir = resolve(root, git(['rev-parse', '--absolute-git-dir'], { cwd: root, env: clean }))
  const store = gitPath(root, clean, 'rules-tree')
  mkdirSync(store, { recursive: true })
  const stopped = []
  for (let slot = 0; slot < SLOTS; slot++) {
    const lock = join(store, `root-${slot}.lock`)
    if (!take(lock)) continue
    const release = () => rmSync(lock, { recursive: true, force: true })
    try {
      const dir = join(root, `.rules-tree-${slot}`)
      const index = join(store, `root-${slot}.index`)
      // `read-tree -u` and `clean` write where these point: never the shared tree or its index.
      const inside = relative(root, dir)
      if (!MIRROR.test(dir.split(sep).at(-1)) || inside.startsWith('..') || inside === '') {
        throw new Error(`rules: ${dir} is not a mirror folder`)
      }
      if (index === stagedIndex({ root, env: clean }))
        throw new Error('rules: the mirror index is the shared one')
      mkdirSync(dir, { recursive: true })
      const at = {
        ...clean,
        GIT_DIR: gitDir,
        GIT_WORK_TREE: dir,
        GIT_INDEX_FILE: index,
        GIT_OPTIONAL_LOCKS: '0',
      }
      // What the last run's checks left (a cache, a probe folder) goes; the install stays.
      git(['clean', '-ffdxq', '-e', 'node_modules'], { cwd: dir, env: at })
      // As `reset --hard` to `tree`, on this folder and index only: a file that changed is written again.
      git(['read-tree', '--reset', '-u', tree], { cwd: dir, env: at })
      install({ dir, at, clean })
      return { dir, env: at, release }
    } catch (error) {
      release()
      if (!(error instanceof InstallFailed) || error.file === undefined) throw error
      stopped.push(`.rules-tree-${slot}: ${error.file}`)
      console.error(`rules: no install in .rules-tree-${slot}, trying the next: ${error.file}`)
    }
  }
  throw new Error(
    stopped.length === 0
      ? `rules: all ${SLOTS} mirror slots are in use`
      : `rules: no mirror slot could be used; ${SLOTS - stopped.length} are in use, and a file stopped the install in\n${stopped.join('\n')}`,
  )
}
