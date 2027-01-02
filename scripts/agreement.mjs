/**
 * The gate's `agreement` check (row 302 B, plan rule 48): the generated tests
 * that ask every reader of a shared meaning for its answer and compare it with
 * the reference's. A change to one reader alone turns them red, so a commit
 * that touches a file they load runs them.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'

const PACKAGE = 'packages/metakit'

/** The tests that compare readers, by the name of what they compare: a new part of one is taken with it. */
const COMPARES =
  /^(?:small-agreement|spec-step|step-readers|reader-agreement|same-answer-laws|shape-fact)[\w-]*\.test\.ts$/

/** The agreement tests of the tree in `base`. */
export const agreementTests = base =>
  existsSync(join(base, PACKAGE, 'test'))
    ? readdirSync(join(base, PACKAGE, 'test'))
        .filter(name => COMPARES.test(name))
        .sort()
        .map(name => `${PACKAGE}/test/${name}`)
    : []

/** A module's specifiers, but for those of an `import type` or `export type`, which load nothing. */
const SPECIFIER =
  /(?<=^|[;\n])\s*(?:import|export)\s+(?!type\b)[^'"`;]*?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g

/**
 * Every file of the tree in `base` that `entries` load, themselves included:
 * their imports, followed through relative paths and the package's own exports,
 * and the manifest those are read from.
 */
export const loadedBy = (base, entries) => {
  const manifest = JSON.parse(readFileSync(join(base, PACKAGE, 'package.json'), 'utf8'))
  const exported = new Map(
    Object.entries(manifest.exports).map(([subpath, entry]) => [
      manifest.name + subpath.slice(1),
      posix.join(PACKAGE, entry['foldkit-plus:source']),
    ]),
  )
  const fileOf = (from, specifier) => {
    if (!specifier.startsWith('.')) return exported.get(specifier)
    const path = posix.join(posix.dirname(from), specifier)
    return [path.replace(/\.js$/, '.ts'), path].find(file =>
      statSync(join(base, file), { throwIfNoEntry: false })?.isFile(),
    )
  }
  // A set yields what is added while it is walked: the closure, each file once.
  const files = new Set(entries)
  for (const file of files) {
    if (!/\.[cm]?[jt]s$/.test(file)) continue
    for (const [, named, dynamic] of readFileSync(join(base, file), 'utf8').matchAll(SPECIFIER)) {
      const found = fileOf(file, named ?? dynamic)
      if (found !== undefined) files.add(found)
    }
  }
  return files.add(`${PACKAGE}/package.json`)
}

/**
 * How many run at once: fixed, since other sessions commit on the same
 * machine. The set is about four minutes of work, its longest file 50 s, so
 * more workers save little (measured 2026-12-21: 73 s with five).
 */
export const WORKERS = 5

/** The tests to run for a change set, or none when it touches no file they load. */
export const agreementFor = ({ touched, base }) => {
  const tests = agreementTests(base)
  if (tests.length === 0) return []
  const loaded = loadedBy(base, tests)
  return touched.some(path => loaded.has(path)) ? tests : []
}
