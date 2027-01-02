const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/transitionHash.ts', find, replace }],
  tests: ['packages/metakit/test/semantics-claims-hashes.test.ts'],
})

export default [
  edit(
    'the recorded supplied check is taken from the input',
    "supplied: recordedChecks('supplied'),",
    "supplied: recordedChecks('input'),",
  ),
  edit(
    'the first recorded state owner is omitted',
    'Effect.forEach(entry.owners,',
    'Effect.forEach(entry.owners.slice(1),',
  ),
  edit(
    'a loaded write omits its variant requirements',
    'variant === undefined ? null : variantPayload(variant)',
    'null',
  ),
  edit(
    'a loaded write loses the hold rebuilt from its absence rule',
    'hold: holdPayload(holds ?? optionHold)',
    'hold: holdPayload(holds)',
  ),
]
