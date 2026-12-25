/**
 * The rules gate: `pnpm mutate scripts/test/rules.mutations.ts`.
 */
const gate = '../rules.mjs'
const table = '../rules-table.mjs'
const docs = '../design-docs-check.mjs'
const attribute = '../rules-attribute.mjs'
const message = '../commit-message-check.mjs'
const tree = '../rules-tree.mjs'
const agreement = '../agreement.mjs'
const specFiles = '../spec-files.mjs'
const tests = ['scripts/test/rules.test.ts']

export default [
  {
    name: 'a file in one slot fails the run',
    edits: [
      {
        file: tree,
        find: '!(error instanceof InstallFailed) || error.file === undefined',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'an install that fails for the commit is tried in every slot',
    edits: [{ file: tree, find: 'FILE_ERROR.exec(output)?.[0]', replace: "'a file'" }],
    tests,
  },
  {
    name: 'slots a file stopped are said to be in use',
    edits: [{ file: tree, find: 'stopped.length === 0', replace: 'true' }],
    tests,
  },
  {
    name: 'a test that walks the source is neither a gate check nor recorded',
    edits: [{ file: gate, find: 'test/unknown-tags.test.ts', replace: 'test/file-size.test.ts' }],
    tests,
  },
  {
    name: 'a test that lists a folder loses its CI-only line',
    edits: [
      {
        file: table,
        find: "  'packages/metakit/test/given-bound.test.ts':",
        replace: "  'packages/metakit/test/file-size.test.ts':",
      },
    ],
    tests,
  },
  {
    name: 'a new test file does not run the rules table',
    edits: [{ file: gate, find: '(file.added || !file.exists)', replace: '!file.exists' }],
    tests,
  },
  {
    name: 'a deleted test file does not run the rules table',
    edits: [{ file: gate, find: '(file.added || !file.exists)', replace: 'file.added' }],
    tests,
  },
  {
    name: 'every edited test file runs the rules table',
    edits: [{ file: gate, find: '(file.added || !file.exists) && ', replace: '' }],
    tests,
  },
  {
    name: 'every file of a change counts as new',
    edits: [
      {
        file: '../changed-projects.mjs',
        find: 'added: file.exists && !held.has(file.path)',
        replace: 'added: file.exists',
      },
    ],
    tests,
  },
  {
    name: 'a commit is judged by the working tree’s list of checks',
    edits: [
      {
        file: gate,
        find: '      const gate = await gateOf(held.dir)',
        replace: '      await gateOf(held.dir)\n      const gate = { judgeCommit }',
      },
    ],
    tests,
  },
  {
    name: 'a tree whose list drops the check of the list is let through',
    edits: [{ file: gate, find: " || gate.checks?.['rules-table'] === undefined", replace: '' }],
    tests,
  },
  {
    name: 'the agreement check runs a hand-kept part of its tests',
    edits: [{ file: agreement, find: '|step-readers|', replace: '|step-readers-conformance|' }],
    tests,
  },
  {
    name: 'the agreement check runs only when a test of it is touched',
    edits: [
      {
        file: agreement,
        find: '  const files = new Set(entries)\n  for (const file of files) {',
        replace: '  const files = new Set(entries)\n  for (const file of []) {',
      },
    ],
    tests,
  },
  {
    name: 'the agreement check counts what a type import names as loaded',
    edits: [{ file: agreement, find: '(?!type\\b)', replace: '' }],
    tests,
  },
  {
    name: 'the agreement check loses what the package exports',
    edits: [
      { file: agreement, find: 'return exported.get(specifier)', replace: 'return undefined' },
    ],
    tests,
  },
  {
    name: 'the agreement check takes every core',
    edits: [{ file: gate, find: '            `--maxWorkers=${WORKERS}`,\n', replace: '' }],
    tests,
  },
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
    name: 'the old design notes are looked for in the folder asked from',
    edits: [{ file: docs, find: "'--full-tree', ", replace: '' }],
    tests,
  },
  {
    name: 'old design notes that cannot be listed are taken for new ones',
    edits: [{ file: docs, find: 'listed.status !== 0 || names.length === 0', replace: 'false' }],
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
        find: "{ command: ['node', bin.oxfmt, '--check'], paths: files }",
        replace: "{ command: ['node', bin.oxfmt, '--check', ...files], paths: [] }",
      },
    ],
    tests,
  },
  {
    name: 'a check is chosen by the working tree’s files',
    edits: [
      {
        file: gate,
        find: "readFileSync(join(base, path), 'utf8').includes('issuer')",
        replace: "readFileSync(join(root, path), 'utf8').includes('issuer')",
      },
    ],
    tests,
  },
  {
    name: 'mutation specs are found in the working tree',
    edits: [
      {
        file: gate,
        find: 'readdirSync(join(base, dir), { withFileTypes: true })',
        replace: 'readdirSync(join(root, dir), { withFileTypes: true })',
      },
    ],
    tests,
  },
  {
    name: 'a mirror has no packages of its own',
    edits: [{ file: tree, find: '      install({ dir, at, clean })\n', replace: '' }],
    tests,
  },
  {
    name: 'a mirror keeps the packages of an earlier commit',
    edits: [
      {
        file: tree,
        find: "readFileSync(stamp, 'utf8') === from",
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'a mirror installs again for every commit',
    edits: [{ file: tree, find: '  writeFileSync(stamp, from)\n', replace: '' }],
    tests,
  },
  {
    name: 'an install runs the tree’s scripts',
    edits: [
      { file: tree, find: ' --prefer-offline --ignore-scripts', replace: ' --prefer-offline' },
    ],
    tests,
  },
  {
    name: 'an install rewrites a lockfile the commit left behind',
    edits: [
      { file: tree, find: 'install --frozen-lockfile', replace: 'install --no-frozen-lockfile' },
    ],
    tests,
  },
  {
    name: 'a failed install is judged as one that worked',
    edits: [
      {
        file: tree,
        find: 'if (done.status !== 0) throw new InstallFailed',
        replace: 'if (false) throw new InstallFailed',
      },
    ],
    tests,
  },
  {
    name: 'only the first project is typechecked',
    edits: [
      {
        file: gate,
        find: "'scripts/typecheck-fast.mjs', ...projects]",
        replace: "'scripts/typecheck-fast.mjs', projects[0]]",
      },
    ],
    tests,
  },
  {
    name: 'a mirror is judged as the working tree',
    edits: [
      {
        file: attribute,
        find: 'const read = tree === undefined ? { output, paths: foreign } :',
        replace: 'const read = true ? { output, paths: foreign } :',
      },
    ],
    tests,
  },
  {
    name: 'a file in the mirror is read as the working tree’s',
    edits: [
      {
        file: attribute,
        find: 'if (!within(root, full) || within(tree, full)) return token',
        replace: 'if (!within(root, full)) return token',
      },
    ],
    tests,
  },
  {
    name: 'the named paths are taken from HEAD',
    edits: [
      {
        file: tree,
        find: "  git(['update-index', '--add', '--remove', '-z', '--stdin'], {",
        replace: "  false && git(['update-index', '--add', '--remove', '-z', '--stdin'], {",
      },
    ],
    tests,
  },
  {
    name: 'the recipe’s index is not read',
    edits: [
      {
        file: tree,
        find: "export const stagedIndex = ({ root, env }) => gitPath(root, env, 'index')",
        replace:
          "export const stagedIndex = ({ root, env }) => gitPath(root, withoutGit(env), 'index')",
      },
    ],
    tests,
  },
  {
    name: 'the mutate step takes only the specs the commit holds',
    edits: [
      {
        file: gate,
        find: 'held.has(spec) || reached(textOf(join(base, spec)))',
        replace: 'held.has(spec)',
      },
    ],
    tests,
  },
  {
    name: 'a spec is found only by a path it spells with the folder',
    edits: [{ file: specFiles, find: '`(?<![\\\\w$-])(?:', replace: '`/(?:' }],
    tests,
  },
  {
    name: 'the names a helper beside the spec holds are not read',
    edits: [
      { file: specFiles, find: "return [text, ...beside].join('\\n')", replace: 'return text' },
    ],
    tests,
  },
  {
    name: 'a spec that edits a file it does not spell is let through',
    edits: [{ file: '../mutate.mjs', find: 'if (!namesAny([file])(text))', replace: 'if (false)' }],
    tests: ['scripts/test/mutate.test.ts'],
  },
  {
    name: 'what a check left in a mirror stays',
    edits: [
      {
        file: tree,
        find: "      git(['clean', '-ffdxq', '-e', 'node_modules'], { cwd: dir, env: at })\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'two runs share a mirror',
    edits: [{ file: tree, find: '    if (!take(lock)) continue', replace: '    take(lock)' }],
    tests,
  },
  {
    name: 'a slot whose run is gone stays taken',
    edits: [{ file: tree, find: ': !alive(pid)', replace: ': false' }],
    tests,
  },
]
