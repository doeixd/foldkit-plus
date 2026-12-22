/** What `effect-look-alike.test.ts` catches. Run with `pnpm mutate packages/metakit/test/effect-look-alike.mutations.ts`. */
const tests = ['packages/metakit/test/effect-look-alike.test.ts']
const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    'a reader takes a record that spells the key for an Option it reads',
    'loweredOption.ts',
    'if (!isEffectOption(value)) return undefined',
    "if (!('~effect/Option' in Object(value))) return undefined",
  ),
  one(
    'what a state holds is an Option where it spells the key',
    'heldOption.ts',
    'isEffectOption(value)',
    'Option.isOption(value)',
  ),
  one(
    'a recorded value that spells the key of a secret is compared as one',
    'historyWitness.ts',
    'if (isEffectRedacted(a) || isEffectRedacted(b)) {',
    'if (Redacted.isRedacted(a) || Redacted.isRedacted(b)) {',
  ),
]
