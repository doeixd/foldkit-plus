/** `pnpm mutate packages/metakit/test/relation-rows-written.mutations.ts` */
const tests = ['packages/metakit/test/relation-rows-written.test.ts']

export default [
  {
    name: "the writer's plan leaves out only named keys, keeping a relation's symbol",
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '  if (closed) {\n    for (const key of ownKeys(record)) {',
        replace: '  if (closed) {\n    for (const key of Object.keys(record)) {',
      },
    ],
    tests,
  },
  {
    name: "the lowered hold leaves out only named keys, keeping a relation's symbol",
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: '        for (const key of ownKeys(record)) {',
        replace: '        for (const key of Object.keys(record)) {',
      },
    ],
    tests,
  },
  {
    name: 'a declared symbol is not among the known keys, so the plan leaves it out',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '  const known = new Set(member.propertySignatures.map(property => property.name))',
        replace:
          "  const known = new Set(member.propertySignatures.flatMap(property => typeof property.name === 'string' ? [property.name] : []))",
      },
    ],
    tests,
  },
]
