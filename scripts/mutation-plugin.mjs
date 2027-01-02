/**
 * `pnpm mutate`'s edits, applied to modules as Vite loads them, never to the
 * files: a crash leaves nothing mutated, and another session in the worktree
 * sees the source as it is. Each edit that applies is recorded in the marker
 * file, so the runner (`mutate.mjs`) can tell a mutation that never reached a
 * module from one the tests survived. Without `FOLDKIT_MUTATION` it does
 * nothing.
 *
 * `vitest.shared.ts` gives it to every test run. A test that runs a Vite
 * build of its own passes it too, so a mutation reaches that build
 * (`examples/auth/test/split.test.ts`); a Worker esbuild bundles takes
 * `workerMutation` (`examples/cloudflare/src/stack.ts`). A Node process has them
 * already in what it runs and in each file it reads (`mutation-child.mjs`), so a
 * test that reads a source as text needs nothing. A program that is not Node
 * (tsrs, Rolldown, esbuild) and a file copied whole are not reached: a test that
 * runs a copy writes it from `mutatedText`.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Vite's ids use forward slashes and keep a query; Windows paths are case-blind.
const pathOf = id =>
  resolve(id.split('?')[0]).split(String.fromCharCode(92)).join('/').toLowerCase()

/** Where the hook of `mutation-child.mjs` keeps the `readFileSync` that gives a file as it is on the disk. */
export const UNEDITED = Symbol.for('foldkit-mutation-unedited')
const onDisk = path => (readFileSync[UNEDITED] ?? readFileSync)(path, 'utf8')

let known = { raw: undefined, paths: new Set() } // state: the files the run's edits are for, read once
/** Whether this run edits the file at `path`. */
export const isEdited = path => {
  const raw = process.env['FOLDKIT_MUTATION']
  if (raw === undefined) return false
  if (known.raw !== raw)
    known = { raw, paths: new Set(JSON.parse(raw).map(({ file }) => pathOf(file))) }
  return known.paths.has(pathOf(path))
}

/** @returns {import('vite').Plugin} */
export const mutation = () => {
  const raw = process.env['FOLDKIT_MUTATION']
  const marker = process.env['FOLDKIT_MUTATION_MARKER']
  if (raw === undefined || marker === undefined) return { name: 'foldkit-mutation' }
  const edits = JSON.parse(raw)
  return {
    name: 'foldkit-mutation',
    enforce: 'pre',
    transform: (code, id) => edited(code, id, edits, marker),
  }
}

/**
 * The same edits, for a Worker esbuild bundles (`Stack`'s `plugins`), which
 * Vite never loads.
 *
 * @returns {import('esbuild').Plugin}
 */
export const workerMutation = () => ({
  name: 'foldkit-mutation',
  setup: build => {
    const raw = process.env['FOLDKIT_MUTATION']
    const marker = process.env['FOLDKIT_MUTATION_MARKER']
    if (raw === undefined || marker === undefined) return
    const edits = JSON.parse(raw)
    build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
      if (!isEdited(path)) return undefined
      // Node's read hook can already have applied the edit. Returning undefined
      // for that text would send esbuild back to the original file on disk.
      const contents = edited(onDisk(path), path, edits, marker)
      return contents === undefined ? undefined : { contents, loader: 'ts' }
    })
  },
})

/**
 * The same edits, for a TypeScript compiler host: a program reads the edited
 * source, which Vitest never typechecks, so a mutation of a published
 * signature is visible to a test that builds a program (the type census,
 * `packages/metakit/test/type-composition-census.test.ts`). The host is
 * changed in place, since `createCompilerHost`'s methods read each other
 * through it, and returned.
 *
 * @template {{ readFile: (path: string) => string | undefined }} Host
 * @param {Host} host
 * @returns {Host}
 */
export const typescriptMutation = host => {
  const readFile = host.readFile.bind(host)
  host.readFile = path => {
    const code = readFile(path)
    return code === undefined ? undefined : mutatedText(path, code)
  }
  return host
}

/**
 * The text of the file at `path` (`code`, or what the disk holds) with the
 * edits for it; as it is outside a mutated run.
 *
 * @param {string} path
 * @param {string} code
 */
export const mutatedText = (path, code = readFileSync(path, 'utf8')) => {
  const raw = process.env['FOLDKIT_MUTATION']
  const marker = process.env['FOLDKIT_MUTATION_MARKER']
  if (raw === undefined || marker === undefined) return code
  return edited(code, path, JSON.parse(raw), marker) ?? code
}

/**
 * `code` with each edit for `id` applied, recording each that applied in
 * `marker`; undefined when none did. Code read from the disk has them already
 * (`mutation-child.mjs`), and is not edited again: a replacement may hold the
 * text it was put for.
 *
 * @param {string} code
 * @param {string} id
 * @param {ReadonlyArray<{ file: string, find: string, replace: string, all: boolean }>} edits
 * @param {string} marker
 */
const edited = (code, id, edits, marker) => {
  const path = pathOf(id)
  const own = edits.flatMap((edit, index) => (pathOf(edit.file) === path ? [{ edit, index }] : []))
  if (own.length === 0) return undefined
  const applied = []
  const put = text =>
    own.reduce((next, { edit, index }) => {
      if (!next.includes(edit.find)) return next
      applied.push(index)
      return edit.all
        ? next.split(edit.find).join(edit.replace)
        : next.replace(edit.find, () => edit.replace)
    }, text)
  if (code === put(onDisk(own[0].edit.file))) return undefined
  applied.length = 0
  const next = put(code)
  for (const index of applied) appendFileSync(marker, `${index}${String.fromCharCode(10)}`)
  return next === code ? undefined : next
}
