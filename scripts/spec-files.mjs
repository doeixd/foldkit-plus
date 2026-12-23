/**
 * Which mutation specs an edit of a file can break, found by a search of their
 * text: importing them all to read their edits takes most of `mutate:check`'s time.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const isSpec = path => /\.mutations\.(?:ts|mjs)$/.test(path)

const isCode = path => /\.[cm]?[jt]sx?$/.test(path)

/** A file's name as a spec spells it: a helper may add the folder and a source file's extension. */
const nameOf = path => {
  const base = path.slice(path.lastIndexOf('/') + 1)
  return isCode(base) ? base.slice(0, base.lastIndexOf('.')) : base
}

/** A spec's text with that of each module beside it that it imports, where a helper may hold the names. */
export const textOf = spec => {
  const text = readFileSync(spec, 'utf8')
  const beside = [...text.matchAll(/^import [^'"]*['"](\.[^'"]+)['"]/gm)].flatMap(([, from]) => {
    const path = join(dirname(spec), from.replace(/\.js$/, '.ts'))
    return existsSync(path) ? [readFileSync(path, 'utf8')] : []
  })
  return [text, ...beside].join('\n')
}

/** Whether `text` names any of `files`, as a whole name: `solve` is not in `resolve`. */
export const namesAny = files => {
  const names = files.map(file => nameOf(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const named = new RegExp(`(?<![\\w$-])(?:${names.join('|')})(?![\\w$-])`)
  return text => named.test(text)
}
