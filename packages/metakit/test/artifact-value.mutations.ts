/**
 * `Artifact.decodeValue`, broken in turn:
 * `pnpm mutate packages/metakit/test/artifact-value.mutations.ts`.
 */
const tests = ['packages/metakit/test/artifact-value.test.ts']
const broken = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/artifactValue.ts', find, replace }],
  tests,
})

export default [
  broken(
    'the Schema reads what the caller holds',
    '(schema)(openTaken(got.taken), {',
    '(schema)((void openTaken, raw), {',
  ),
  broken(
    'a key the Schema does not name is dropped',
    "onExcessProperty: 'error'",
    "onExcessProperty: 'ignore'",
  ),
  broken(
    "the caller's limits are not asked",
    'resolveLimits(limits)',
    '(void limits, resolveLimits())',
  ),
  broken('values have no limit', 'maxValues: maxNodes', 'maxValues: (void maxNodes, Infinity)'),
  broken(
    'text has no limit',
    'maxString: maxStringLength',
    'maxString: (void maxStringLength, Infinity)',
  ),
  broken(
    'a refusal of the way in is a value',
    ': Effect.fail(wireRefused(got.refusal))',
    ': Effect.succeed(wireRefused(got.refusal) as never)',
  ),
  {
    name: "the message says what the caller's Schema said of the value",
    edits: [
      {
        file: '../src/artifactSchema.ts',
        find: "return this.phase === 'value'",
        replace: "return this.detail === ''",
      },
    ],
    tests,
  },
  broken(
    "a refusal of the caller's Schema is not known from one of the way in",
    "phase: 'value'",
    "phase: 'schema'",
  ),
]
