/**
 * An optional peer may name only a package of ours. npm holds an optional
 * peer's range against any copy in the tree, so a page that never imports it
 * still fails to install beside another package's version of the library
 * (row 306). A library somebody else publishes is a required peer, or a plain
 * dependency, of a small package of ours that adapts it.
 *
 *   node scripts/peers-check.mjs
 *
 * `exceptions` lists the optional peers from before the rule. It only shrinks:
 * an entry that no manifest holds fails, and so does one that the previous list lacks.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFlags, takeArguments } from './flags.mjs'

const file = 'scripts/peer-exceptions.json'

/** What is wrong with `manifests`, one line each; `before` is the list of exceptions they may not grow. */
export const problemsOf = (manifests, allowed, before) => {
  const ours = new Set(manifests.map(({ name }) => name))
  const held = manifests
    .filter(manifest => manifest.private !== true)
    .flatMap(({ name, peerDependenciesMeta = {} }) =>
      Object.entries(peerDependenciesMeta)
        .filter(([peer, { optional }]) => optional === true && !ours.has(peer))
        .map(([peer]) => ({ name, peer, entry: `${name} ${peer}` })),
    )
  const entries = new Set(held.map(({ entry }) => entry))
  return [
    ...held
      .filter(({ entry }) => !Object.hasOwn(allowed, entry))
      .map(
        ({ name, peer }) =>
          `${name}: the optional peer ${peer} is not a package of ours, so npm refuses an install beside another version of it. Move what imports it to a package of its own, which requires it.`,
      ),
    ...Object.keys(allowed)
      .filter(entry => !entries.has(entry))
      .map(entry => `scripts/peers-check.mjs: no manifest holds "${entry}"; remove the exception.`),
    ...Object.keys(allowed)
      .filter(entry => before !== undefined && !before.includes(entry))
      .map(
        entry => `scripts/peers-check.mjs: "${entry}" is a new exception; the list only shrinks.`,
      ),
  ]
}

const root = join(fileURLToPath(import.meta.url), '../..')

const manifestsIn = base =>
  readdirSync(join(base, 'packages'))
    .map(name => join(base, 'packages', name, 'package.json'))
    .filter(path => existsSync(path))
    .map(path => JSON.parse(readFileSync(path, 'utf8')))

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

// CI checks a range after checkout. HEAD alone would compare the file with itself.
// Include every change so removing and then restoring an exception fails too.
export const priorExceptions = (range, read = git) => {
  const base = range?.split('..')[0] ?? 'HEAD'
  const revisions = read('ls-tree', base, '--', file) ? [base] : []
  if (range) {
    const changes = read('rev-list', '--reverse', '--first-parent', range, '--', file)
    if (changes) revisions.push(...changes.split('\n'))
  }
  let before
  for (const rev of revisions) {
    const table = JSON.parse(read('show', rev + ':' + file))
    before =
      before === undefined
        ? Object.keys(table)
        : before.filter(entry => Object.hasOwn(table, entry))
  }
  return before
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const exceptions = JSON.parse(readFileSync(join(root, file), 'utf8'))
  const {
    names: [range],
  } = takeArguments('peers-check', args => readFlags(args, {}, { most: 1 }))
  const before = priorExceptions(range)
  const problems = problemsOf(manifestsIn(root), exceptions, before)
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  console.log(`peers: ${Object.keys(exceptions).length} exceptions left, no other optional peer`)
}
