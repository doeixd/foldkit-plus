/**
 * A transition bundle carries what decides `Unwritable` (#721): each
 * mutation drops a requirement, its slot or the decoder's check of it, picks
 * a presence field that may itself be null, or bends the host.
 * `pnpm mutate packages/metakit/test/bundle-721-unwritable.mutations.ts`.
 */
const test = 'packages/metakit/test/bundle-721-unwritable.test.ts'
const corpus = 'packages/metakit/test/a4-corpus.test.ts'

export default [
  {
    name: 'a write states no requirement',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: '  return Result.succeed(required)\n',
        replace: '  return Result.succeed([])\n',
      },
    ],
    tests: [test, corpus],
  },
  {
    name: 'a record above the target is not required to hold a value',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: "    required.push({ _tag: 'Present', slot: slot.value })\n",
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'a tag written alone is not required to keep the tag',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: "    required.push({ _tag: 'KeepsTag', slot: ['state', ...at, tag] })\n",
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'a union is not required to hold a variant declaring the field',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: "    required.push({ _tag: 'Variant', slot: ['state', ...at, tag], allowed: tags })\n",
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'a requirement’s slot is not among the slots',
    edits: [
      {
        file: '../src/bundle.ts',
        find: '  writes.flatMap(({ requires }) => (requires ?? []).map(({ slot }) => [slot, root] as const))\n',
        replace: '  []\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'a presence field may itself be null',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: "      if (typeof field.name !== 'string' || mayHoldNoValue(field.type)) continue\n",
        replace: "      if (typeof field.name !== 'string') continue\n",
      },
    ],
    tests: [test],
  },
  {
    name: 'decoding takes requirements its env does not give',
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: '          return requires === JSON.stringify(given.requires ?? [])\n',
        replace: '          return true\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'the host lets a tag written alone change the variant',
    edits: [
      {
        file: 'corpus/replay.ts',
        find: '            KeepsTag: () => value === written[i],\n',
        replace: '            KeepsTag: () => true,\n',
      },
    ],
    tests: [test, corpus],
  },
]
