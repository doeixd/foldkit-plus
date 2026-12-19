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
        file: '../src/prove/fits.ts',
        find: '    whereAbsent: () => call(isNullOp, Node.Path({ segments: info.segments, ast: Option.none() })),',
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
    // The solver assumes a written field's parent holds a value (a step under one that holds none is refused).
    name: 'the prover lets null onto a required key fit',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '    refused: () => false,',
        replace: '    refused: () => true,',
      },
    ],
    tests,
  },
  {
    name: 'the checker refutes a literal null onto an optional key whatever its presence',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: 'if ((literal ?? null) !== null || !absence.forms.omitted) return refuted()',
        replace: 'if (true) return refuted()',
      },
    ],
    tests,
  },
  {
    name: 'the checker proves a literal null onto an optional key it knows is held',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "          onSome: absent =>\n            !absent\n              ? refuted()\n              : absence.nullWrite === 'whereAbsent'\n                ? proved('zone')\n                : undecided('imprecise', `${nullMsg} omitted`, Path.format(info.segments)),",
        replace: "          onSome: () => proved('zone'),",
      },
    ],
    tests,
  },
]
