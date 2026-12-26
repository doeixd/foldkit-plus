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
  change(
    'what one arm writes is taken to be evaluated whichever arm is taken',
    'return ask([...reachAll, ...evaluated], goals, elapsed)',
    "const inArms = writes.flatMap(({ value }) => (Node.$is('If')(value) ? [scalarDefined(value.then)] : []))\n      return ask([...reachAll, ...evaluated, ...inArms], goals, elapsed)",
  ),
  change(
    'what a patch writes to a row is taken to be evaluated where it takes no row',
    'return ask([...reachAll, ...evaluated], goals, elapsed)',
    "const inRows = writes.flatMap(({ value }) => (Node.$is('Rows')(value) ? value.set.map(([, each]) => scalarDefined(each)) : []))\n      return ask([...reachAll, ...evaluated, ...inRows], goals, elapsed)",
  ),
]
