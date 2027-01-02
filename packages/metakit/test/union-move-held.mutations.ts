const mutation = (name: string, find: string, replace: string, file = '../src/directHeld.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/union-move-held.test.ts'],
})

export default [
  mutation(
    'the full walk repeats the source declaration',
    'takes(copy, seen.once)',
    'takes(copy, (_, __, ask) => ask())',
    '../src/placeGuide.ts',
  ),
  mutation(
    'each occurrence repeats the destination declaration',
    'const admitted = keptOfMade<boolean>()',
    'const admitted = (_: object, ask: () => boolean) => ask()',
  ),
  mutation(
    'a complete choice trusts the Option representation without running its declaration',
    'read(at, value, shape)',
    'true',
  ),
  mutation('a write trusts the source Option type', 'return takesHeld(type, value)', 'return true'),
]
