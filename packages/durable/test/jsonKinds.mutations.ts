/** `pnpm mutate packages/durable/test/jsonKinds.mutations.ts`. */
const tests = ['packages/durable/test/jsonKinds.test.ts']
const one = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/journal.ts', find, replace }],
  tests,
})

export default [
  one(
    'an operation is stored whatever it encodes to',
    'const stable = value === undefined ? undefined : build(asJson(value))',
    'const stable = value === undefined ? undefined : build(value)',
  ),
  one(
    'a snapshot is stored whatever it encodes to',
    'try: () => JSON.stringify(asJson(snapshotCodec.encode(value))),',
    'try: () => JSON.stringify(snapshotCodec.encode(value)),',
  ),
  one(
    'an object of its own tag is taken',
    "if (tag !== (Array.isArray(value) ? 'Array' : 'Object')) return `a ${tag}`",
    'void tag',
  ),
  one(
    'an object with its own toJSON is taken',
    "return typeof (value as { readonly toJSON?: unknown }).toJSON === 'function'",
    'return false',
  ),
  one(
    'a number JSON has no word for is taken',
    'return Number.isFinite(value) ? undefined : String(value)',
    'return undefined',
  ),
  one(
    'a hole is skipped',
    'for (let at = 0; at < value.length; at++) asJson(value[at], `${path}[${at}]`, within)',
    'value.forEach((each, at) => asJson(each, `${path}[${at}]`))',
  ),
  one('a key holding undefined is refused', 'if (held !== undefined) asJson(', 'asJson('),
  ...[
    {
      name: 'an unkept result is recorded as it is',
      find: "onSome: why => record(key, 'succeeded', undefined, why),",
      replace: "onSome: () => record(key, 'succeeded', value, undefined),",
    },
    {
      name: 'an unkept result is retried',
      find: "onSome: why => record(key, 'succeeded', undefined, why),",
      replace: "onSome: why => record(key, 'failed', undefined, why),",
    },
    {
      name: 'a replay answers for a lost result',
      find: 'if (recorded.value.error !== undefined)',
      replace: 'if (false)',
    },
    {
      name: 'the first run answers the lost result',
      find: 'onSome: message => Effect.fail(new EffectFailedError({ key, message })),',
      replace: 'onSome: () => Effect.succeed(value),',
    },
  ].map(({ name, find, replace }) => ({
    name,
    edits: [{ file: '../src/journal.ts', find, replace }],
    tests: ['packages/durable/test/effectResult.test.ts'],
  })),
]
