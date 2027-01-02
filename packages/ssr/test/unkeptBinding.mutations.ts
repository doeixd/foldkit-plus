/** Mutations for bindings JSON would not keep: `pnpm mutate packages/ssr/test/unkeptBinding.mutations.ts`. */
export default [
  {
    name: 'a binding is written whatever it encodes to',
    find: 'if (Option.isSome(lost)) {',
    replace: 'if (false) {',
    file: '../src/ssr.ts',
  },
  {
    name: 'an object of its own tag is taken',
    find: "if (tag !== (Array.isArray(value) ? 'Array' : 'Object')) return",
    replace: 'if (false) return',
    file: '../../surface/src/jsonForm.ts',
  },
  {
    name: 'a number JSON has no word for is taken',
    find: 'return Number.isFinite(value) ? Option.none() : Option.some(String(value))',
    replace: 'return Option.none()',
    file: '../../surface/src/jsonForm.ts',
  },
].map(({ name, file, find, replace }) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/ssr/test/bindings.test.ts'],
}))
