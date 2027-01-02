const check = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/conformanceMigration.ts', find, replace }],
  tests: ['packages/metakit/test/conformance-machine-migration.test.ts'],
})

export default [
  check(
    'arms that claim nothing are checked too',
    "disposition._tag === 'Retire' || !disposition.commutes",
    "disposition._tag === 'Retire'",
  ),
  check(
    'a case one route refuses counts as refused by both',
    'if (Result.isFailure(stepThenMigrate) && Result.isFailure(migrateThenStep))',
    'if (Result.isFailure(stepThenMigrate) || Result.isFailure(migrateThenStep))',
  ),
  check(
    'states are not compared',
    'sameStored(stepThenMigrate.success.state, migrateThenStep.success.state) &&',
    '',
  ),
  check(
    'emitted records are not compared',
    '&&\n        sameStored(stepThenMigrate.success.emitted, migrateThenStep.success.emitted)',
    '',
  ),
  check('a migration with no arm marked passes', 'Option.isNone(untested) &&', ''),
  check('an arm no case of which both accept passes', '&& Option.isNone(arm.untested)', ''),
  check(
    'the old step is run without the implementations',
    '[own(supplied), { foreign }]',
    '[own(supplied)]',
  ),
  check(
    'the migration after the step is run without the implementations',
    'carry()(after, foreign)',
    'carry()(after, undefined)',
  ),
  check(
    'the migration before the step is run without the implementations',
    'carry()(own(state), foreign)',
    'carry()(own(state), undefined)',
  ),
  check(
    'the upcast is run without the implementations',
    '{ foreign },\n              ),',
    '{},\n              ),',
  ),
  check(
    'the new step is run without the implementations',
    '[sent.supplied, { foreign }]',
    '[sent.supplied]',
  ),
  check(
    'the new step is supplied nothing the upcast passed on',
    '[sent.supplied, { foreign }]',
    '[{} as never, { foreign }]',
  ),
  check('a missing implementation is not reported', 'fault = Option.some(ran.failure.message)', ''),
  {
    ...check('the seed is not used to pick cases', 'generator(seed)', 'generator(1)'),
    survives:
      'the same seed draws the values, so two seeds already try different cases; no report says which positions were picked',
  },
  check('samples is ignored', 'options?.samples ?? 200', '200'),
  {
    ...check(
      'every reader is handed one value',
      'const own = snapshotPayloadOnce',
      'const own = <A>(value: A): A => value',
    ),
    survives:
      'every reader a route runs copies what it is handed as it admits it, so no operation can reach a drawn value; the copies keep that true of a reader that stops',
  },
]
