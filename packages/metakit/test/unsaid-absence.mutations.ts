/** `pnpm mutate packages/metakit/test/unsaid-absence.mutations.ts`. */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/unsaid-absence.test.ts'],
})

export default [
  mutation(
    'an opened null is stored as a none wherever an Option is held',
    'absenceWrite',
    "if (isNestedOption || isNullableOption) return 'unsaid'",
    '',
  ),
  mutation(
    'an Option of an Option is given a none',
    'absenceWrite',
    'if (isNestedOption || isNullableOption)',
    'if (isNullableOption)',
  ),
  mutation(
    'what stood there decides for a null that does not say',
    'placeBefore',
    "before === NothingStood || write === 'unsaid'",
    'before === NothingStood',
  ),
  mutation(
    'a step says only that its next state is no value of the Schema',
    'transitionStep',
    'detail: unsaidAt(target, refusal.detail)',
    'detail: refusal.detail',
  ),
  mutation(
    'a page does not name the place',
    'loweredHold',
    'unsaidAt(target, error.detail)',
    'error.detail',
  ),
  mutation(
    'a migration says only that its value is none of the Schema',
    'migrationRun',
    'refusesUnsaid(held)',
    'false',
  ),
  mutation(
    'a compiled migration says only that its value is none of the Schema',
    'compileMigration',
    'Option.isNone(collapsedIn(toAst))',
    'true',
  ),
  mutation(
    'a function says only that its result is none of its Schema',
    'fnRun',
    'return value failed return Schema validation${refusedAs(gave.failure)}',
    'return value failed return Schema validation',
  ),
  mutation(
    'a record read as another place declares it is opened though nothing changes',
    'ops/enteredAs',
    'if (entered === opened)',
    'if (entered === opened) return entered\n  if (Object.is(value, again))',
  ),
  mutation(
    'an append to a list a term made appends its items again',
    'ops/eval',
    'applyCallOp(op, [parts.slice(0, -1), parts.at(-1)], args, reads)',
    'parts.reduce((list, part) => applyCallOp(op, [list, part], args, reads), [])',
  ),
  mutation(
    'the items of a list are not asked at the positions they may land at',
    'ops/lostApart',
    '.slice(elements.length)\n                  .map(',
    '.slice(taken.list.elements.length)\n                  .map(',
  ),
]
