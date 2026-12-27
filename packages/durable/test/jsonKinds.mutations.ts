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
  one('an object of its own tag is taken', "if (tag !== 'Object') return `a ${tag}`", 'void tag'),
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
    'for (let at = 0; at < value.length; at++) asJson(value[at], `${path}[${at}]`)',
    'value.forEach((each, at) => asJson(each, `${path}[${at}]`))',
  ),
  one('a key holding undefined is refused', 'if (held !== undefined) asJson(', 'asJson('),
]
