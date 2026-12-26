/** Mutations of what a step that goes through says of the values it writes (`prove/transition.ts`). */
const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/prove/transition.ts', find, replace }],
  tests: ['packages/metakit/test/written-value-defined.test.ts'],
})

export default [
  change(
    'a written value is not taken to be evaluated',
    'ask([...reachAll, ...evaluated], goals, elapsed)',
    'ask(reachAll, goals, elapsed)',
  ),
  change(
    'a written value is taken to be more than evaluated',
    '? [scalarDefined(value)]',
    '? [call(notOp, call(isNullOp, value))]',
  ),
]
