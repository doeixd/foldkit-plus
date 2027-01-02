/**
 * What each script of `scripts/` is asked:
 * `pnpm mutate scripts/test/scriptArguments.mutations.ts`.
 */
const tests = ['scripts/test/scriptArguments.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../${file}`, find, replace }],
  tests,
})

export default [
  edit(
    'a script that reads its own arguments is not found',
    'test/scriptArguments.test.ts',
    String.raw`/\bargv\b|\bparseArgs\b/`,
    String.raw`/\bparseArgs\b/`,
  ),
  edit('a problem with the arguments is a pass', 'flags.mjs', 'process.exit(2)', 'process.exit(0)'),
  edit('rules: two changes to judge at once', 'rules.mjs', 'modes.length > 1', 'false'),
  edit(
    'rules: --files with no path judges nothing',
    'rules.mjs',
    'if (flags.files && names',
    'if (false && names',
  ),
  edit(
    'rules: a path without --files is dropped',
    'rules.mjs',
    '!flags.files && names',
    'false && names',
  ),
  edit(
    'rules: --since beside --staged is dropped',
    'rules.mjs',
    "flags.since !== undefined && modes.some(name => name !== 'changed')",
    'false',
  ),
  edit(
    'rules: --message wins over --message-file without a word',
    'rules.mjs',
    "flags.message !== undefined && flags['message-file'] !== undefined",
    'false',
  ),
  edit(
    'commit-message: the second of two messages is dropped',
    'commit-message-check.mjs',
    'names.length + Object.keys(flags).length !== 1',
    'names.length + Object.keys(flags).length < 1',
  ),
  edit(
    'design-docs: a path the lint does not cover is counted as checked',
    'design-docs-check.mjs',
    'if (not.length > 0)',
    'if (false)',
  ),
  edit(
    'design-docs: nothing named is nothing lacking',
    'design-docs-check.mjs',
    '(flags.all === true) === names.length > 0',
    'flags.all === true && names.length > 0',
  ),
  edit('cached: a check with no inputs runs', 'cached.mjs', 'pathspecs.length === 0', 'false'),
  edit('cached: --no-cache is dropped', 'cached.mjs', "flags['no-cache'] === true", 'false'),
  edit(
    'bundle-report: a landing route no --route names is dropped',
    'bundle-report.mjs',
    '!route.some(',
    'route.length === 0 && !route.some(',
  ),
  edit(
    'bundle-report: what a Worker does not read is dropped',
    'bundle-report.mjs',
    'ofWorker && (',
    'false && (',
  ),
  edit(
    'bundle-report: --worker wins over --server',
    'bundle-report.mjs',
    'server && worker !== undefined',
    'false',
  ),
  edit(
    'bundle-report: --rebuild of a Worker entry is dropped',
    'bundle-report.mjs',
    'worker !== undefined && rebuild',
    'false',
  ),
  edit(
    'a project with no src passes with nothing checked',
    'programs.mjs',
    "!existsSync(join(base, dir, 'src'))",
    'false',
  ),
  edit(
    'a folder inside a project is a project',
    'programs.mjs',
    '[^/]+$/.test(dir)',
    '[^/]+/.test(dir)',
  ),
  edit(
    'declared-any: a package not built passes',
    'declared-any.mjs',
    'unbuilt.length > 0',
    'false',
  ),
  edit(
    'docs-check: a document it does not read passes',
    'docs-check.mjs',
    'unread.length > 0',
    'false',
  ),
  {
    name: 'docs-check: with no block to compile it starts the compiler all the same',
    // The compiler's path goes too: started here, `tsc -b` would build the repository.
    edits: [
      {
        file: '../docs-check.mjs',
        find: 'projects.length === 0 ? nothing',
        replace: 'false ? nothing',
      },
      { file: '../docs-check.mjs', find: "'bin', 'tsc'", replace: "'bin', 'no-tsc'" },
    ],
    tests,
  },
  edit(
    'evidence: a root with no source passes',
    'evidence-check.mjs',
    '!scanned.some(',
    'false && scanned.some(',
  ),
]
