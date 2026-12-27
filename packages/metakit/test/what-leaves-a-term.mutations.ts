/**
 * In what form a value leaves a term.
 * `pnpm mutate packages/metakit/test/what-leaves-a-term.mutations.ts`
 */
const tests = ['packages/metakit/test/what-leaves-a-term.test.ts']
const of = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
export default [
  of(
    'an evaluator gives what it holds',
    'ops/eval.ts',
    'return takes === undefined ? openedWhole(value) : value',
    'return value',
  ),
  of(
    'a write opens what it is given',
    'writeHoldRun.ts',
    'const value = givenTo(given, plan === undefined ? Option.none() : plan.place, valueBefore(before))',
    'const value = givenTo(given, Option.none(), valueBefore(before))',
  ),
  of(
    'a last map stores its row as it is read',
    'keptReceive.ts',
    'storeAt(heldPlaceOf(built))',
    'storeAt(Option.none())',
  ),
  of(
    'a migration opens what it passes on',
    'migrationStore.ts',
    'Option.flatMap(plan, ({ place }) => place),',
    'Option.none(),',
  ),
  of(
    'an operation is given what is read',
    'ops/foreignArgument.ts',
    'openedFor(value, op.args?.[index]?.ast)',
    'openedFor(value)',
  ),
]
