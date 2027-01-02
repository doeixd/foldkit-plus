/** Mutations of the order of a record's keys: `pnpm mutate packages/metakit/test/key-order.mutations.ts`. */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/key-order.test.ts'],
})

export default [
  mutation(
    'a canonical text has its keys as they were given',
    'hash',
    'Object.keys(record).sort(byCodeUnits)',
    'Object.keys(record)',
  ),
  mutation(
    'Rec.make lists its fields as they were given',
    'ops/rec',
    'args: fieldArgs(entries, leftOut)',
    'args: fieldArgs(Object.keys(given).flatMap(key => entries.filter(([name]) => name === key)), leftOut)',
  ),
]
