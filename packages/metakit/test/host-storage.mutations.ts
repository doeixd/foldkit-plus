const tests = ['packages/metakit/test/host-storage.test.ts']

const change = (name: string, module: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${module}.ts`, find, replace }],
  tests,
})

export default [
  change(
    'the budget treats a typed program as a wire payload',
    'hostBatchTake',
    "depth === 0 && key === 'program'",
    'false',
  ),
  change(
    'the program costs no nodes',
    'hostBatchTake',
    'if (++visited > maxTotal)',
    'if (!program && ++visited > maxTotal)',
  ),
  change(
    'host states compare by logical equality',
    'hostBatch',
    'sameStored(state, actual.state)',
    'sameAnswer(state, actual.state)',
  ),
  change(
    'host writes compare by logical equality',
    'hostBatch',
    'sameStored(writes, actual.writes)',
    'sameAnswer(writes, actual.writes)',
  ),
  change(
    'host emits compare as stored',
    'hostBatch',
    'sameAnswer(emitted, actual.emitted)',
    'sameStored(emitted, actual.emitted)',
  ),
  change(
    'the reference bypasses the batch codec',
    'hostLaw',
    'Effect.flatMap(referenceHost.runBatch(refRequest), roundTrip)',
    'referenceHost.runBatch(refRequest)',
  ),
  change(
    'the batch keeps the live None',
    'hostBatchTake',
    'if (option) {',
    'if (option && Option.isSome(option)) {',
  ),
  change(
    'the batch keeps the live Date',
    'hostBatchTake',
    'const out = new Date(time)',
    'const out = value',
  ),
  change(
    'the wire silently loses extra fields on Sets and Dates',
    'transitionObserveSchema',
    "if (keys.length) return 'unexpected wire field'",
    '',
  ),
  change('the batch revisits shared data', 'hostBatchTake', 'copies.get(at) ?? at', 'at'),
  change(
    'a symbol key silently disappears',
    'transitionObserveSchema',
    "if (typeof key === 'symbol') return 'a symbol key cannot be sent on the wire'",
    "if (typeof key === 'symbol') continue",
  ),
  change(
    'a list loses its named field',
    'transitionObserveSchema',
    "return 'a named array field cannot be sent on the wire'",
    'continue',
  ),
  change(
    'a hidden field silently disappears',
    'transitionObserveSchema',
    "if (!field?.enumerable) return 'a hidden field cannot be sent on the wire'",
    'if (!field?.enumerable) continue',
  ),
  change(
    'an accessor becomes undefined',
    'transitionObserveSchema',
    "if (!hasOwn(field, 'value')) return 'an accessor cannot be sent on the wire'",
    '',
  ),
  change(
    'a sparse array passes',
    'transitionObserveSchema',
    'length !== undefined && items !== length',
    'false',
  ),
]
