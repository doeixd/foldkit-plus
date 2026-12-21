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
 * The folder sits inside a home: the folder whose `node_modules` the checks
 * run in it need (`packages/metakit` for MetaKit's censuses and typecheck, the
 * root for the rest). Node, Vite and TypeScript find a package by walking up
 * from the importing file, so after the mirror's own folders the walk reaches
 * the home's `node_modules`, then the root's, as it does in the working tree.
 * Nothing is linked: a copy of the tree linked into this one's `node_modules`
 * emptied it once, when the copy was deleted (docs/agents/traps-tooling-git.md).
 *
 * A mirror is `<home>/.rules-tree-<slot>/` (git-ignored), with a private index
 * under the git directory (`rules-tree/`) that records what it holds; a slot is
 * locked while a run uses it, so two sessions committing at once take two slots.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, posix, relative, resolve, sep } from 'node:path'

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

/**
 * The home of `path` (repository-relative, posix): the package holding it (the
 * nearest folder with a `package.json`, whose `node_modules` pnpm fills), or
 * the root (`.`). A `node_modules` elsewhere is a tool's cache (Vite's under `test/`).
 */
export const homeOf = (root, path) => {
  for (let dir = posix.dirname(path); dir !== '.'; dir = posix.dirname(dir)) {
    if (existsSync(join(root, dir, 'package.json'))) return dir
  }
  return '.'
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
 * Checks `tree` out into a mirror under `home` and locks it: `{ dir, env,
 * release }`, where `env` is what a check run in `dir` gets, so its own git
 * reads (`ls-files`, `cat-file`, `diff --cached HEAD`) see the commit's tree
 * too: the repository's git directory, `dir` as the work tree, and the
 * mirror's index, which holds `tree`. `GIT_OPTIONAL_LOCKS=0` keeps a
 * `git status` from writing to it.
 */
export const mirror = ({ root, env, home, tree }) => {
  const clean = withoutGit(env)
  const gitDir = resolve(root, git(['rev-parse', '--absolute-git-dir'], { cwd: root, env: clean }))
  const store = gitPath(root, clean, 'rules-tree')
  mkdirSync(store, { recursive: true })
  const name = home === '.' ? 'root' : home.replaceAll('/', '-')
  for (let slot = 0; slot < SLOTS; slot++) {
    const lock = join(store, `${name}-${slot}.lock`)
    if (!take(lock)) continue
    const release = () => rmSync(lock, { recursive: true, force: true })
    try {
      const dir = join(root, home, `.rules-tree-${slot}`)
      const index = join(store, `${name}-${slot}.index`)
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
      // What the last run's checks left (a cache, a probe folder) goes; `node_modules` holds Vite's cache.
      git(['clean', '-ffdxq', '-e', 'node_modules'], { cwd: dir, env: at })
      // As `reset --hard` to `tree`, on this folder and index only: a file that changed is written again.
      git(['read-tree', '--reset', '-u', tree], { cwd: dir, env: at })
      return { dir, env: at, release }
    } catch (error) {
      release()
      throw error
    }
  }
  throw new Error(`rules: all ${SLOTS} mirror slots under ${home} are in use`)
}
