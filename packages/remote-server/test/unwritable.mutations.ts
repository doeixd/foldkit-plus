/**
 * What a server answers of an input its Entity does not accept, broken in turn:
 * `pnpm mutate packages/remote-server/test/unwritable.mutations.ts`.
 */
const tests = ['packages/remote-server/test/unwritable.test.ts']

export default [
  {
    name: 'an input that does not fit is an internal failure',
    edits: [
      {
        file: '../src/index.ts',
        find: 'Effect.mapError(Effect.fromResult(bound), ({ field, message }) =>',
        replace:
          'Effect.map(Effect.sync(() => Result.getOrThrow(bound)), ({ field, message }: any) =>',
      },
    ],
    tests,
  },
  {
    name: 'the refusal does not name the field',
    edits: [
      {
        file: '../src/index.ts',
        find: 'refusedAs({ rule: Option.none(), message, path: [field] })',
        replace: 'refusedAs({ rule: Option.none(), message, path: [] })',
      },
    ],
    tests,
  },
]
