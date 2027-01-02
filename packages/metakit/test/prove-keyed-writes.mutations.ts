/**
 * Mutations for what the prover and the checker say of a keyed list's key:
 * `pnpm mutate packages/metakit/test/prove-keyed-writes.mutations.ts`
 */
const tests = ['packages/metakit/test/prove-keyed-writes.test.ts']

export default [
  {
    name: 'a literal list a keyed list takes is no longer shown to fit',
    edits: [
      // Explicit keyed admission is a fallback after the ordinary write proof.
      {
        file: '../src/abstract/fits.ts',
        find: 'if (storesExactly(info.ast, literal))',
        replace: 'if (!Array.isArray(literal) && storesExactly(info.ast, literal))',
      },
      {
        file: '../src/abstract/fits.ts',
        find: "      if (keyed === 'fits') return proved('concrete')",
        replace: "      if (keyed === 'fits') return refuted()",
      },
    ],
    tests,
  },
  {
    name: 'a literal list that repeats a key is refuted, though the step refuses it',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "      if (keyed === 'duplicate') {",
        replace:
          "      if (keyed === 'duplicate' && Array.isArray(literal) && literal.length < 0) {",
      },
    ],
    tests,
  },
  {
    name: 'a copy of a keyed list is no longer shown to fit',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "      Option.exists(source, s => membersWithin(s.ast, info.ast))\n        ? proved('zone')\n        : state.gap(reason, show(value)),",
        replace: '      state.gap(reason, show(value)),',
      },
    ],
    tests,
  },
  {
    name: 'a copy of a plain list is taken to fit a keyed list',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "      Option.exists(source, s => membersWithin(s.ast, info.ast))\n        ? proved('zone')\n        : state.gap(reason, show(value)),",
        replace: "      proved('zone'),",
      },
    ],
    tests,
  },
]
