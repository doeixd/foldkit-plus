/**
 * Which mutation specs an edit of a file can break, found by a search of their
 * text: importing them all to read their edits takes most of `mutate:check`'s time.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const isSpec = path => /\.mutations\.(?:ts|mjs)$/.test(path)

const isCode = path => /\.[cm]?[jt]sx?$/.test(path)

/** A file's name as a spec spells it: a helper may add the folder and a source file's extension. */
const nameOf = path => {
  const base = path.slice(path.lastIndexOf('/') + 1)
  return isCode(base) ? base.slice(0, base.lastIndexOf('.')) : base
}

/**
 * Every spec in the repository at `root`: those git tracks and those it has not
 * been told of yet. Tracked files alone left a spec unchecked until its first
 * commit, which is when its anchors are newest and least read.
 */
export const everySpec = (root, env = process.env) => {
  const listed = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '*.mutations.ts', '*.mutations.mjs'],
    { cwd: root, env, encoding: 'utf8' },
  )
  if (listed.status !== 0) throw new Error(`git ls-files failed:\n${listed.stderr}`)
  // A tracked spec deleted and not yet committed is listed still.
  return [...new Set(listed.stdout.split('\n').filter(Boolean))].filter(path =>
    existsSync(resolve(root, path)),
  )
}

/** The modules beside a spec that it imports, where a helper may hold part of it. */
export const besideOf = spec =>
  [...readFileSync(spec, 'utf8').matchAll(/^import [^'"]*['"](\.[^'"]+)['"]/gm)].flatMap(
    ([, from]) => {
      const path = join(dirname(spec), from.replace(/\.js$/, '.ts'))
      return existsSync(path) ? [path] : []
    },
  )

/** A spec's text with that of each module beside it that it imports, where a helper may hold the names. */
export const textOf = spec =>
  [spec, ...besideOf(spec)].map(path => readFileSync(path, 'utf8')).join('\n')

/** Whether `text` names any of `files`, as a whole name: `solve` is not in `resolve`. */
export const namesAny = files => {
  const names = files.map(file => nameOf(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const named = new RegExp(`(?<![\\w$-])(?:${names.join('|')})(?![\\w$-])`)
  return text => named.test(text)
}
