/**
 * Mutations proving the null-write tests catch each part of the fit of a null
 * written onto an optional key:
 *   `pnpm mutate packages/metakit/test/prove-optional-null-write.mutations.ts`
 */
const tests = ['packages/metakit/test/prove-optional-null-write.test.ts']

export default [
  {
    name: 'the prover lets null onto an optional key fit where the key is held',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '    whereAbsent: () => absent(info.segments),',
        replace: '    whereAbsent: () => true,',
      },
    ],
    tests,
  },
  {
    name: 'the prover reads an optional key that takes undefined as absent where it reads null',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: '  else if (optional && !admitsUndefined) nullWrite',
        replace: '  else if (optional) nullWrite',
      },
    ],
    tests,
  },
  {
    name: 'the prover lets null onto a required key fit wherever a parent may be absent',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '    refused: () => parentMayBeAbsent && absent(parent),',
        replace: '    refused: () => parentMayBeAbsent,',
      },
    ],
    tests,
  },
  {
    name: 'the checker refutes a literal null onto an optional key whatever its presence',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '  SchemaAST.isOptional(info.ast) && !flat(info.ast).some(SchemaAST.isUndefined)',
        replace: '  false',
      },
    ],
    tests,
  },
  {
    name: 'the checker proves a literal null onto an optional key it knows is held',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "        onSome: absent => (absent ? proved('zone') : refuted()),",
        replace: "        onSome: () => proved('zone'),",
      },
    ],
    tests,
  },
]
