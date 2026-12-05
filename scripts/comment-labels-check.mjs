/**
 * A comment in `packages/metakit/src` says why in words. It names no issue
 * (`#703`), decision row (`row 41`), ledger entry (`K7`, `P18`), workstream
 * (`W4`), plan section (`§5.2`) or numbered rule (`rule 11`): those belong in
 * the changelog and the plan, which can be kept true, where a label in code goes
 * stale and sends a reader to a document for what the comment should say.
 *
 * A line is a comment line when it starts with `//`, `/*` or `*`, or holds a
 * `// ` after code. A string that looks like one is a false finding; reword it.
 *
 * A file another piece of work is rewriting is in `debt` with the owner; an
 * entry that no longer matches a finding fails the check, so the list only
 * shrinks.
 *
 *   node scripts/comment-labels-check.mjs   list findings; exit 1 if there are any
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** A label that names a document, and what it is. */
export const labels = [
  [/(?<![\w&])#\d{2,4}\b/, 'an issue number'],
  [/\brows? \d+\b/, 'a decision row'],
  [/\bdecision rows?\b/, 'a decision row'],
  [/\b[KTPWB]\d{1,2}\b/, 'a ledger, workstream or step label'],
  [/§\s?\d/, 'a plan section'],
  [/\bitem \d+\b/, 'a workstream item'],
  [/\brules? \d+\b/, 'a plan rule'],
]

/** Files with a label in a comment that other work owns, each with who. */
export const debt = {
  'bundle.ts': 'item 38 splits and rewrites it',
  'path.ts': 'the K25 and K28 work rewrites its ancestor record',
  'artifactSchema.ts': 'item 38 rewrites the artifact modules',
  'hashSha256.ts': 'item 38 writes it',
  'operationSchema.ts': 'item 41 (d) rewrites it',
}

const commentOf = line => {
  const text = line.trim()
  if (text.startsWith('//') || text.startsWith('/*') || text.startsWith('*')) return text
  const at = line.indexOf(' // ')
  return at === -1 ? undefined : line.slice(at)
}

/** The labels in the comments of `source`, as `{ line, label, what }`. */
export const labelsIn = source => {
  const found = []
  source.split('\n').forEach((line, index) => {
    const comment = commentOf(line)
    if (comment === undefined) return
    for (const [pattern, what] of labels) {
      const hit = pattern.exec(comment)
      if (hit !== null) found.push({ line: index + 1, label: hit[0], what })
    }
  })
  return found
}

const sourcesUnder = dir =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(path => path.endsWith('.ts') && !path.split('/').some(part => part.startsWith('.')))

/** The problems under `root`: each label in a file not in `debt`, and each `debt` entry that holds none. */
export const check = root => {
  const src = join(root, 'packages', 'metakit', 'src')
  const problems = []
  const held = new Set()
  for (const path of sourcesUnder(src)) {
    const found = labelsIn(readFileSync(join(src, path), 'utf8'))
    if (found.length > 0 && Object.hasOwn(debt, path)) held.add(path)
    else
      for (const { line, label, what } of found)
        problems.push(
          `${relative(root, join(src, path)).replaceAll('\\', '/')}:${line}  "${label}" is ${what}: say the reason in words`,
        )
  }
  for (const path of Object.keys(debt))
    if (!held.has(path)) problems.push(`debt: ${path} holds no label in a comment now; remove it`)
  return problems
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const problems = check(fileURLToPath(new URL('..', import.meta.url)))
  for (const problem of problems) console.log(problem)
  if (problems.length > 0) {
    console.error(`\n${problems.length} problems (see scripts/comment-labels-check.mjs).`)
    process.exit(1)
  }
}
