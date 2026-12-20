/**
 * The rules gate: `pnpm mutate scripts/test/rules.mutations.ts`.
 */
const gate = '../rules.mjs'
const table = '../rules-table.mjs'
const docs = '../design-docs-check.mjs'
const attribute = '../rules-attribute.mjs'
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
        find: "  9: { checks: ['census:base-boundary'] },",
        replace: "  9: { review: 'planted' },",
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
    name: 'a finding naming a committed file is theirs',
    edits: [
      {
        file: attribute,
        find: '    if (paths.some(path => committed.has(path))) return undefined\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a finding naming only unmodified files is theirs',
    edits: [
      { file: attribute, find: '    if (theirs.length === 0) return undefined\n', replace: '' },
    ],
    tests,
  },
  {
    name: 'no findings is theirs',
    edits: [
      { file: attribute, find: '  if (findings.length === 0) return undefined\n', replace: '' },
    ],
    tests,
  },
  {
    name: 'a census failure naming no module is dropped',
    edits: [
      {
        file: attribute,
        find: 'return named.length === 0 ? [[]] : named',
        replace: 'return named',
      },
    ],
    tests,
  },
  {
    name: 'a census reads tokens only against the repository root',
    edits: [
      {
        file: attribute,
        find: "  return at === null ? [''] : ['', `${at[1]}/src`,",
        replace: "  return at === null ? [''] : ['',",
      },
    ],
    tests,
  },
  {
    name: 'a mutation spec is judged without its anchor file',
    edits: [
      {
        file: attribute,
        find: '    return [[spec, ...(edited === undefined ? [] : [edited])]]',
        replace: '    return [[spec]]',
      },
    ],
    tests,
  },
  {
    name: 'a name nobody exports is theirs',
    edits: [
      {
        file: attribute,
        find: 'return files.some(each => each.length === 0) ? [UNKNOWN] : [...new Set(files.flat())]',
        replace: 'return [...new Set(files.flat())]',
      },
    ],
    tests,
  },
  {
    name: 'the inventory names no export',
    edits: [
      {
        file: attribute,
        find: "  if (name === 'inventory') return inventoryFindings(output, exporters)\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'CRLF output is read as it comes',
    edits: [
      {
        file: attribute,
        find: "const output = raw.replaceAll('\\r\\n', '\\n')",
        replace: 'const output = raw',
      },
    ],
    tests,
  },
  {
    name: 'an attributed failure fails the gate',
    edits: [
      {
        file: gate,
        find: '    } else if (other !== undefined) {',
        replace: '    } else if (false) {',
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
        find: '    } else if (\n      guard.test(klass) &&',
        replace: '    } else if (\n      false &&\n      guard.test(klass) &&',
      },
    ],
    tests,
  },
  {
    name: 'a range judges commits written before the rule',
    edits: [
      {
        file: message,
        find: "git(['rev-list', '--no-merges', range, `^${since}`])",
        replace: "git(['rev-list', '--no-merges', range])",
      },
    ],
    tests,
  },
  {
    name: 'a census-named test leaves the gate and is recorded nowhere',
    edits: [
      {
        file: gate,
        find: "  'census:check-builtins': {",
        replace: "  'census:check-builtins-gone': {",
      },
      {
        file: gate,
        find: '`${metakit}test/check-builtins.test.ts`,',
        replace: '`${metakit}test/check-builtins-gone.test.ts`,',
      },
    ],
    tests,
  },
  {
    name: 'a CI-only entry loses its reason',
    edits: [
      {
        file: table,
        find: "    'runs SQLite and Postgres (PGlite): too slow for a commit',\n  'packages/metakit/test/kernel-ops",
        replace: "    'slow',\n  'packages/metakit/test/kernel-ops",
      },
    ],
    tests,
  },
  {
    name: 'a CI-only entry names a file that is not there',
    edits: [
      {
        file: table,
        find: "'packages/metakit/test/kernel-asks.test.ts'",
        replace: "'packages/metakit/test/kernel-asks-gone.test.ts'",
      },
    ],
    tests,
  },
  {
    name: 'a CI-only file is also a gate check',
    edits: [
      {
        file: gate,
        find: "'census:seams-map': census(",
        replace:
          "'census:ci-only': census(`${metakit}test/kernel-ops.test.ts`, metakitSrcOr()),\n  'census:seams-map': census(",
      },
    ],
    tests,
  },
  {
    name: 'a hook with nothing staged reads the working tree',
    edits: [
      {
        file: gate,
        find: 'commit || staged.length > 0 ? staged : working()',
        replace: 'staged.length > 0 ? staged : working()',
      },
    ],
    tests,
  },
  {
    name: 'a long list of paths goes to one command line',
    edits: [{ file: gate, find: 'length + added > limit', replace: 'false' }],
    tests,
  },
  {
    name: 'the format check takes its paths on the command line',
    edits: [
      {
        file: gate,
        find: "{ command: ['npx', 'oxfmt', '--check'], paths: files }",
        replace: "{ command: ['npx', 'oxfmt', '--check', ...files], paths: [] }",
      },
    ],
    tests,
  },
]
