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
    'effectValue.ts',
    'if (!underOption(value, shape)) return undefined',
    "if (!('~effect/Option' in Object(value))) return undefined",
  ),
  one(
    'what a state holds is an Option where it spells the key',
    'heldOption.ts',
    'isEffectOption(value)',
    'Option.isOption(value)',
  ),
  {
    name: 'an answer that spells the key of a secret is compared as one',
    edits: [
      {
        file: '../src/journalSame.ts',
        find: 'if (isPlain(proto) && isPlain(other)) return',
        replace:
          'if (Redacted.isRedacted(a)) return redacted(a, b, depth, reading)\n  if (isPlain(proto) && isPlain(other)) return',
      },
      {
        file: '../src/journalSame.ts',
        find: '!isEffectRedacted(a) || !isEffectRedacted(b)',
        replace: '!Redacted.isRedacted(a) || !Redacted.isRedacted(b)',
      },
    ],
    tests,
  },
]
