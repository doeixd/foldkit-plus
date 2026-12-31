const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-list-marks.test.ts'],
})

export default [
  edit(
    'accept both copies of a list mark',
    'Array.isArray(value) || proto === null || proto === Object.prototype',
    'false',
  ),
  edit(
    'let an inherited mark vouch for a carrier',
    'LIST_MARKS.some(mark => Object.hasOwn(value, mark))',
    'LIST_MARKS.some(mark => mark in value)',
  ),
  edit(
    'read a list mark from a getter',
    'LIST_MARKS.some(mark => Object.hasOwn(value, mark))',
    'LIST_MARKS.some(mark => Reflect.get(value, mark))',
  ),
  edit(
    'refuse even a genuine whole list',
    'Array.isArray(value) || proto === null || proto === Object.prototype',
    'true',
  ),
  edit(
    'count positions on a forged marked array',
    'markedList(value) ?? Result.succeed(value)',
    'Result.succeed(value)',
  ),
]
