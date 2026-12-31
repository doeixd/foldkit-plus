/** `pnpm mutate packages/metakit/test/relation-rows-written.mutations.ts` */
const tests = ['packages/metakit/test/relation-rows-written.test.ts']

export default [
  {
    name: "the writer's plan leaves out only named keys, keeping a relation's symbol",
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '  if (closed || rest.signatures.length > 0) {\n    for (const key of ownKeys(record)) {',
        replace:
          '  if (closed || rest.signatures.length > 0) {\n    for (const key of Object.keys(record)) {',
      },
    ],
    tests,
  },
  {
    name: "the lowered hold leaves out only named keys, keeping a relation's symbol",
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: '        const keys = ownKeys(record)',
        replace: '        const keys = Object.keys(record)',
      },
    ],
    tests,
  },
  {
    name: 'a declared symbol is not among the known keys, so the plan leaves it out',
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: '  const known = declaredKeys(structs.flatMap(s => s.propertySignatures.map(prop => prop.name)))',
        replace:
          "  const known = declaredKeys(structs.flatMap(s => s.propertySignatures.flatMap(prop => typeof prop.name === 'string' ? [prop.name] : [])))",
      },
    ],
    tests,
  },
]
