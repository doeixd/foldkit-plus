/**
 * The rules gate: `pnpm mutate scripts/test/rules.mutations.ts`.
 */
const gate = '../rules.mjs'
const table = '../rules-table.mjs'
const docs = '../design-docs-check.mjs'
const message = '../commit-message-check.mjs'
const tests = ['scripts/test/rules.test.ts']

export default [
  {
    name: 'a rule of the plan missing from the table',
    edits: [
      {
        file: table,
        find: "  47: { checks: ['design-docs', 'census:seams-map'] },\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'review only grows past its recorded count',
    edits: [
      {
        file: table,
        find: "  4: { checks: ['evidence'] },",
        replace: "  4: { review: 'planted' },",
      },
    ],
    tests,
  },
  {
    name: 'a census runs whatever the change touched',
    edits: [
      {
        file: gate,
        find: '} else if (all || touched.some(',
        replace: '} else if (true || touched.some(',
      },
    ],
    tests,
  },
  {
    name: 'a document inside a project is typechecked',
    edits: [{ file: gate, find: 'touched.filter(compiled).flatMap(', replace: 'touched.flatMap(' }],
    tests,
  },
  {
    name: 'a deleted file runs no census',
    edits: [
      {
        file: gate,
        find: 'touched.some(path => check.reads(path)',
        replace: 'present.some(path => check.reads(path)',
      },
    ],
    tests,
  },
  {
    name: 'a quarantined failure fails the gate',
    edits: [
      {
        file: gate,
        find: '    } else if (held !== undefined) {',
        replace: '    } else if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a quarantined check that passes keeps its entry',
    edits: [
      {
        file: gate,
        find: 'if (status === 0 && held !== undefined && all) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a closed issue keeps its quarantine',
    edits: [
      { file: gate, find: '    if (closed.has(entry.issue)) {', replace: '    if (false) {' },
    ],
    tests,
  },
  {
    name: 'a design document without Seams passes',
    edits: [{ file: docs, find: '  if (!seams.test(text)) {', replace: '  if (false) {' }],
    tests,
  },
  {
    name: 'a reviewed design note need not link its review',
    edits: [
      {
        file: docs,
        find: '    if (reviewed && !reviewLink.test(text)) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a fix needs no class',
    edits: [
      {
        file: message,
        find: '  if (!isFix.test(subject.trim())) return []',
        replace: '  return []',
      },
    ],
    tests,
  },
  {
    name: 'a guard need not name its test',
    edits: [
      {
        file: message,
        find: '    } else if (guard.test(klass) && !/\\b(?:construction|one answer)\\b/i.test(klass) && !guardNamed.test(klass)) {',
        replace: '    } else if (false) {',
      },
    ],
    tests,
  },
]
