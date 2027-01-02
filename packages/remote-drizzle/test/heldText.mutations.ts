/**
 * Text holding half of a surrogate pair on its way to a store, left as it was in one place at a time:
 * `pnpm mutate packages/remote-drizzle/test/heldText.mutations.ts`.
 */
const held = '../../entity/src/heldValue.ts'
const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'packages/remote-drizzle/test/heldText.test.ts',
) => ({ name, edits: [{ file, find, replace }], tests: [test] })

export default [
  edit(
    'a value is stored as it was encoded',
    '../../entity/src/write.ts',
    'Result.fromOption(heldValue(encoded),',
    'Result.fromOption(Option.some(encoded),',
  ),
  edit(
    'a text keeps its half',
    held,
    'return Option.some(Node.wellFormed(value))',
    'return Option.some(value)',
  ),
  edit('a key keeps its half', held, 'const name = Node.wellFormed(key)', 'const name = key'),
  edit(
    'of two keys that become one, the last is stored',
    held,
    ' || Object.hasOwn(held, name)',
    '',
  ),
  edit('a record is copied though it holds no half', held, 'same ? value : held', 'held'),
  edit('a value of a class is copied by its keys', held, ' || !isPlain(value)', ''),
  edit(
    'a journal’s edit is stored as it was encoded',
    '../src/index.ts',
    '          heldValue(\n',
    '          Option.some(\n',
  ),
  edit(
    'what the context sets is stored as it was read',
    '../../entity/src/write.ts',
    'Option.flatMap(asRead, heldValue)',
    'asRead',
    'packages/entity/test/viewerPath.test.ts',
  ),
  edit(
    'a draft is stored as it was sent',
    '../../cms-drizzle/src/index.ts',
    'Option.all([heldValue(input.values), heldValue(input.model)])',
    'Option.all([Option.some(input.values), Option.some(input.model)])',
    'packages/cms-drizzle/test/drafts.test.ts',
  ),
]
