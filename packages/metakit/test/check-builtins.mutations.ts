/**
 * Rows 243 and 244: mutations of the source guard's own rules and of how it
 * finds the modules a step runs, each killed by `check-builtins.test.ts`. The
 * guard reads the modules' source from disk, which a mutation (applied in
 * memory to loaded modules) never changes, so its rules are what is mutated.
 */
const guard = './support/builtinGuard.ts'
const tests = ['packages/metakit/test/check-builtins.test.ts']

const rule = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: guard, find, replace }],
  tests,
})

export default [
  rule('the guard lets a module-level collection through', '    atLoad: true,\n', ''),
  rule(
    'the guard lets for…of through',
    'offends: code => /\\bfor \\((const|let|var) [^;]* of /.test(code),',
    'offends: () => false,',
  ),
  rule(
    'the guard lets `.at`, `.call`, `.apply` and `.bind` through',
    '|values|at|replace|',
    '|values|replace|',
  ),
  rule(
    "the guard lets a collection's method through on any receiver",
    '          !allowed.records.has(receiver),\n',
    '          false,\n',
  ),
  rule(
    "the guard lets a capital receiver's static through",
    '/^[A-Z]/.test(receiver) && !trusted(receiver, allowed)',
    'false',
  ),
  rule(
    'the guard lets an optional call through',
    'offends: code => /\\?\\.\\(/.test(code),',
    'offends: () => false,',
  ),
  rule(
    'the guard lets a spread into a list through',
    'offends: code => /(?<!\\{\\s*)\\.\\.\\.[A-Za-z_$([]/.test(code),',
    'offends: () => false,',
  ),
  rule(
    'the guard lets instanceof through',
    'offends: code => /\\binstanceof\\b/.test(code),',
    'offends: () => false,',
  ),
  rule(
    'the guard lets `in` through',
    'offends: code => /(?<!\\[\\s*[\\w$]+|#[\\w$]+)\\s+in\\s+/.test(code),',
    'offends: () => false,',
  ),
  rule(
    "the guard reads a string's text as code",
    `    if (char === "'" || char === '"') {`,
    '    if (false) {',
  ),
  rule(
    'the guard takes any comment as a reviewed line',
    '/\\/\\/.*\\b(at (load|definition)|frozen method|reads the chain)\\b/.test(line)',
    '/\\/\\//.test(line)',
  ),
  // Following imports past an exception changes which modules the test names, one test each, so
  // the runner reads such a mutation as invalid, never killed: "the closure holds every entry …
  // and no exception" asserts the exception stays out instead.
]
