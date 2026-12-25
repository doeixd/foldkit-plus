/**
 * A design states its seams (plan rule 47): the design documents written
 * since that rule carry a *Seams* section and a decision line, and a design
 * note that has been reviewed links its review.
 *
 * Linted, by path (the cutoff is where rule 47 landed, commit `CUTOFF`):
 *
 * - a decision row `docs/design/metakit/decisions/<n>.md`, n >= 292: a Seams
 *   heading or bold lead, and a `## Decision` heading followed by its
 *   `**decided …**` (or `**open …**`) line;
 * - a W12 item `docs/design/metakit/workstreams/W12/item-<n>.md`, n >= 73: a
 *   Seams heading or lead, and a status line naming the row it was decided in
 *   (`Decided in [row 292]`);
 * - a design note `docs/design/*-DESIGN.md` that did not exist at `CUTOFF`: a
 *   Seams section, a `**Status**` line naming its decision row, and, where the
 *   note says it was reviewed, a link to the review.
 *
 * Older files are not linted: they predate the rule, and each gains its
 * section when a change reopens it as a new row or note.
 *
 *   node scripts/design-docs-check.mjs <path...>   lint these (others are ignored)
 *   node scripts/design-docs-check.mjs --all       lint every file the cutoff covers
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFlags, takeArguments } from './flags.mjs'

const root = resolve(import.meta.dirname, '..')

/** Rule 47's commit, and the first row and W12 item written under it. */
export const CUTOFF = { commit: '9af86bf2022ec1335fa494cf52f775d329ec9dd0', row: 292, item: 73 }

const decisionPath = /^docs\/design\/metakit\/decisions\/(\d+)\.md$/
const itemPath = /^docs\/design\/metakit\/workstreams\/W12\/item-(\d+)\.md$/
const notePath = /^docs\/design\/[^/]+-DESIGN\.md$/

/**
 * The design notes that stood at `CUTOFF`, asked from `cwd`. The commit gate asks from a
 * tree inside the checkout, where git lists only that folder's files unless told otherwise.
 */
export const notesAtCutoff = (cwd, commit = CUTOFF.commit) => {
  const listed = spawnSync(
    'git',
    ['ls-tree', '--full-tree', '--name-only', `${commit}:docs/design`],
    { cwd, encoding: 'utf8' },
  )
  const names = (listed.stdout ?? '').split('\n').filter(name => name !== '')
  // With none listed every old note would count as new.
  if (listed.status !== 0 || names.length === 0)
    throw new Error(`design-docs: cannot list the notes at ${commit}: ${listed.stderr}`)
  return new Set(names.map(name => `docs/design/${name}`))
}

let atCutoff
const existedAtCutoff = path => (atCutoff ??= notesAtCutoff(root)).has(path)

/** Which kind of design document a repo-relative path is, if the lint covers it. */
export const kindOf = (path, isOld = existedAtCutoff) => {
  const decision = decisionPath.exec(path)
  if (decision !== null) return Number(decision[1]) >= CUTOFF.row ? 'decision' : undefined
  const item = itemPath.exec(path)
  if (item !== null) return Number(item[1]) >= CUTOFF.item ? 'item' : undefined
  if (notePath.test(path)) return isOld(path) ? undefined : 'note'
  return undefined
}

// `## Seams` (numbered or not), `**Seams**`, `*Seams*`, or either as a list item's lead.
const seams = /^(?:#{1,6}[ \t]+(?:[\d.]+[ \t]+)?Seams\b|[ \t]*(?:[-*][ \t]+)?(?:\*\*|\*)Seams\b)/m
const decisionHeading = /^## Decision[ \t]*$/m
const decidedLine = /^\*\*(?:decided|open|deferred|superseded)\b/im
const decidedInRow = /\bDecided in \[row \d+\]/
const statusLine = /^\*\*Status\b[^\n]*/m
const namesRow = /\brows? \d+\b|decisions\/\d+\.md/
// Reviewed, as against written for a review: "after the review", "addressing the review", "reviewed".
const saysReviewed = /\b(?:after|addressing|following)\b[^.]*\breview\b|\breviewed\b/i
// A link (markdown or a quoted path) to a file whose name says it is a review.
const reviewLink = /\]\([^)\s]*review[^)\s]*\.md[^)]*\)|`[^`\s]*review[^`\s]*\.md`/i

/** What a document of `kind` lacks; empty when it passes. */
export const problemsOf = (kind, text) => {
  const problems = []
  if (!seams.test(text)) {
    problems.push('no Seams section (a "## Seams" heading or a **Seams** lead; rule 47)')
  }
  if (kind === 'decision') {
    if (!decisionHeading.test(text) || !decidedLine.test(text.split(decisionHeading)[1] ?? '')) {
      problems.push('no decision line (a "## Decision" heading, then "**decided <date> by …**")')
    }
  } else if (kind === 'item') {
    if (!decidedInRow.test(text)) {
      problems.push('no decision line (its status names the row: "Decided in [row N]")')
    }
  } else {
    const status = statusLine.exec(text)?.[0]
    // The note's head: what comes before its first section.
    const head = text.split(/^## /m)[0]
    if (status === undefined || !namesRow.test(head)) {
      problems.push(
        'no decision line (a "**Status**" line, and its decision row named before the first section)',
      )
    }
    const reviewed =
      (status !== undefined && saysReviewed.test(status)) || /^\*\*Reviews?\b/m.test(text)
    if (reviewed && !reviewLink.test(text)) {
      problems.push('reviewed, but no link to the review (a path or link to its review file)')
    }
  }
  return problems
}

/** Every file `--all` lints. */
export const everyLinted = () => {
  const listed = dir =>
    existsSync(join(root, dir)) ? readdirSync(join(root, dir)).map(name => `${dir}/${name}`) : []
  return [
    ...listed('docs/design/metakit/decisions'),
    ...listed('docs/design/metakit/workstreams/W12'),
    ...listed('docs/design'),
  ].filter(path => kindOf(path) !== undefined)
}

/** Lints `paths` (repo-relative); those the lint does not cover, or that are gone, are skipped. */
export const check = paths =>
  paths.flatMap(path => {
    const kind = kindOf(path)
    if (kind === undefined || !existsSync(join(root, path))) return []
    return problemsOf(kind, readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n')).map(
      problem => `${path}: ${problem}`,
    )
  })

/** The documents to lint, or the `problem` with what was asked. */
export const readArguments = args => {
  const { problem, flags, names } = readFlags(args, { all: 'switch' })
  if (problem !== undefined) return { problem }
  if ((flags.all === true) === names.length > 0)
    return { problem: 'pass the documents to lint, or --all' }
  if (flags.all) return { paths: everyLinted() }
  const paths = names.map(path => path.replaceAll('\\', '/'))
  const not = paths.filter(path => kindOf(path) === undefined || !existsSync(join(root, path)))
  if (not.length > 0) return { problem: `no document the lint covers: ${not.join(', ')}` }
  return { paths }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const paths = takeArguments('design-docs', readArguments).paths
  const found = check(paths)
  for (const line of found) console.error(line)
  console.log(
    found.length === 0
      ? `design-docs: ${paths.length} documents checked, none lacking`
      : `\ndesign-docs: ${found.length} problems`,
  )
  process.exit(found.length === 0 ? 0 : 1)
}
