/**
 * What the working tree changed, and which TypeScript projects hold it: the
 * shared half of `typecheck:fast` and `check:changed`.
 *
 * A project is a folder with a `tsconfig.json` below the root (the root's
 * lists references and no files). A file belongs to the nearest one above it.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

export const root = resolve(import.meta.dirname, '..')
const posix = path => path.split(sep).join('/')

const git = args => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${result.stderr}`)
  return result.stdout
}

/**
 * Repo-relative paths changed in the working tree (modified, added, renamed,
 * deleted, untracked), and with `since` every path that differs from that ref
 * through to HEAD as well. Sorted; `exists` says whether the file is still there.
 */
export const changedFiles = ({ since } = {}) => {
  const paths = new Set()
  // -z: no quoting of odd names; a rename lists its origin as a second field.
  const fields = git(['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0')
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]
    if (field === '') continue
    paths.add(field.slice(3))
    if (field[0] === 'R' || field[0] === 'C') paths.add(fields[++i])
  }
  if (since !== undefined) {
    for (const path of git(['diff', '--name-only', '-z', `${since}...`]).split('\0')) {
      if (path !== '') paths.add(path)
    }
  }
  return [...paths].sort().map(path => ({ path, exists: existsSync(join(root, path)) }))
}

/**
 * Repo-relative paths the index differs from HEAD in: what a commit made now
 * would take. In a pre-commit hook of `git commit -- <paths>` the index is the
 * temporary one Git builds, so these are exactly those paths. Same shape as
 * `changedFiles`.
 */
export const stagedFiles = () => {
  const paths = new Set()
  const fields = git(['diff', '--cached', '--name-status', '-z', '--no-renames', 'HEAD']).split(
    '\0',
  )
  // -z --name-status: a status field, then its path.
  for (let i = 0; i + 1 < fields.length; i += 2) if (fields[i + 1] !== '') paths.add(fields[i + 1])
  return [...paths].sort().map(path => ({ path, exists: existsSync(join(root, path)) }))
}

/**
 * `files` with `added` on each that HEAD does not hold: a new file, or the new
 * name of a moved one, whose old name is a deleted file beside it.
 */
export const withAdded = files => {
  if (files.length === 0) return files
  const held = new Set(git(['ls-tree', '-r', '--name-only', '-z', 'HEAD']).split('\0'))
  return files.map(file => ({ ...file, added: file.exists && !held.has(file.path) }))
}

/** The nearest project folder above `path` (repo-relative, posix), if any. */
export const projectOf = path => {
  let dir = dirname(path)
  while (dir !== '.' && dir !== '/') {
    if (existsSync(join(root, dir, 'tsconfig.json'))) return posix(dir)
    dir = dirname(dir)
  }
  return undefined
}

/** `tsconfig.json` allows comments and trailing commas; none here uses them in a string. */
const readConfig = path => {
  const text = readFileSync(path, 'utf8')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/,(\s*[}\]])/g, '$1')
  return JSON.parse(text)
}

/** Project folder -> the project folders it references. */
export const referenceGraph = () => {
  const graph = new Map()
  const all = git([
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    '*tsconfig.json',
  ])
    .split('\n')
    .filter(path => path.endsWith('/tsconfig.json') && existsSync(join(root, path)))
  for (const config of all) {
    const dir = dirname(config)
    const references = (readConfig(join(root, config)).references ?? []).map(reference => {
      const target = resolve(root, dir, reference.path)
      // A reference names a folder or a config file in one.
      return posix(relative(root, target.endsWith('.json') ? dirname(target) : target))
    })
    graph.set(posix(dir), references)
  }
  return graph
}

/** `projects` and every project that references one of them, however far. */
export const withDependents = (projects, graph = referenceGraph()) => {
  const found = new Set(projects)
  for (let grew = true; grew;) {
    grew = false
    for (const [project, references] of graph) {
      if (!found.has(project) && references.some(reference => found.has(reference))) {
        found.add(project)
        grew = true
      }
    }
  }
  return [...found].sort()
}

/** The changed files, or those `named` in place of them, and the projects holding them, `dependents` widening these. */
export const changedProjects = ({ since, dependents = false, named = [] } = {}) => {
  const files =
    named.length > 0
      ? [...new Set(named)].sort().map(path => ({ path, exists: true }))
      : changedFiles({ since })
  const direct = [...new Set(files.flatMap(({ path }) => projectOf(path) ?? []))].sort()
  return { files, projects: dependents ? withDependents(direct) : direct }
}
