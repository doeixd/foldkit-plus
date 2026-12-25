/**
 * What a declared write may compute a served member from, broken in turn:
 * `pnpm mutate packages/remote-server/test/discloses.mutations.ts`.
 */
const tests = ['packages/remote-server/test/discloses.test.ts']
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/index.ts', find, replace }],
  tests,
})

export default [
  edit(
    'a server is made whatever a write computes from',
    'if (read.length === 0 || unserved.length === 0) continue',
    'continue',
  ),
  edit(
    'a member nobody is served needs a word too',
    'if (read.length === 0 || unserved.length === 0) continue',
    'if (unserved.length === 0) continue',
  ),
  edit(
    'the other names of a column are not looked at',
    'const into = [field.key, ...(writer.storedWith?.(field.key) ?? [])]',
    'const into = [field.key]',
  ),
  edit('a member computed from itself needs a word', '.filter(key => !into.includes(key))', ''),
  edit(
    'what is disclosed is not believed',
    'const from = flow.from.filter(key => !said.has(key))',
    'const from = flow.from',
  ),
  edit('a stale declaration stands', 'if (stale.length > 0) {', 'if (false) {'),
  edit(
    "another Entity's field of the same name will do",
    'owner.token !== write.input.entity.identity.token ||',
    '',
  ),
  edit(
    'who asks is not looked at',
    'if (!(yield* showsAll(writer.entity, from))) {',
    'if (false) {',
  ),
  edit(
    'what the filter may hide counts as shown',
    'return allowed.filter(field => !hidden.has(field))',
    'return allowed',
  ),
]
