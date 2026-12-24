/** Mutations for `same-data-callers.test.ts`: `pnpm mutate packages/metakit/test/same-data-callers.mutations.ts`. */

const each = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'same-data-callers',
) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})

export default [
  each(
    'union selection distinguishes the sign of zero',
    'writeHolds',
    'matchesTag(each, currentTag))\n      if (matched === undefined)',
    'Object.is(each, currentTag))\n      if (matched === undefined)',
  ),
  each(
    'two hold plans are compared as text',
    'writeHolds',
    '!sameData(describeHoldPlan(candidate, refs), firstDesc)',
    'JSON.stringify(describeHoldPlan(candidate, refs)) !== JSON.stringify(firstDesc)',
  ),
  each(
    'the hold of a field is compared as text',
    'writeHoldsJoin',
    'sameData(describeHoldPlan(compiled.plan), hold.descriptor)',
    'JSON.stringify(describeHoldPlan(compiled.plan)) === JSON.stringify(hold.descriptor)',
  ),
  each(
    'a check that cannot be compared is the same',
    'checksHeld',
    "SameValues.$is('Same')(",
    "!SameValues.$is('Differs')(",
  ),
  each(
    'every check of the operand is asked of its argument',
    'checksHeld',
    'flatChecks(target.checks).every(need =>\n    have.some(check =>',
    'have.every(check =>\n    flatChecks(target.checks).some(need =>',
  ),
  each(
    'the node a check stands on is left out',
    'checksHeld',
    '{ check, on: source }',
    '{ check, on: target }',
  ),
  each(
    'two answers of a language are compared as text',
    'syntax',
    'sameAnswer(expected.success, actual.success)',
    'JSON.stringify(expected.success) === JSON.stringify(actual.success)',
    'syntax',
  ),
]
