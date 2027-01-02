const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/ops/sameAnswer.ts', find, replace }],
  tests: ['packages/metakit/test/referee-forms.test.ts'],
})

export default [
  edit('trust the reported length', "dataOf(rows, 'length')", 'rows.length'),
  edit(
    'accept a foreign table',
    "if (typeof rows === 'string') return unsupported(rows)",
    "if (typeof rows === 'string') return value",
  ),
  edit('accept a false set', "return unsupported('a value without set members')", 'return []'),
  edit('trust an unordered list after a read', 'if (unorderedList(value))', 'if (false)'),
  edit('trust an Option accessor as a value', "if (option?.read === 'accessor')", 'if (false)'),
  edit('lose set form before an outer sort', 'return [members, true]', 'return [members, false]'),
  edit('include attached fields in answers', 'ownNames(value)', 'Reflect.ownKeys(value)'),
  edit('compare a set without an order', 'if (unorderedList(members))', 'if (false)'),
  edit('accept a value outside equality', 'if (refusal) throw refusal', 'void refusal'),
  edit(
    'accept a cycle as a leaf',
    "if (known === visiting) return unsupported('a value that holds itself')",
    'if (known === visiting) return null',
  ),
]
