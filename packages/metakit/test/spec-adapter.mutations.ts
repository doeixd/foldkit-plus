const mutate = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './support/specStep.ts', find, replace }],
  tests: ['packages/metakit/test/spec-adapter.test.ts'],
})

export default [
  mutate(
    'trust a transition by tag before checking its identity',
    '!Transition.isTransition(transition)',
    "transition._tag !== 'Transition'",
  ),
  mutate(
    'give every write the first value',
    'value: Path.nodeOf(value)',
    'value: Path.nodeOf(writes[0]?.value ?? value)',
  ),
]
