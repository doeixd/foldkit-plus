/**
 * Mutations for W9 Bout 1 hashers (`hash.ts`, `policyHash.ts`, `keptHash.ts`, `languageHash.ts`):
 * `pnpm mutate packages/metakit/test/tooling-hashes.mutations.ts` checks that
 * `tooling-hashes.test.ts` kills every mutation.
 */
const tests = ['packages/metakit/test/tooling-hashes.test.ts']

export default [
  {
    name: 'policyHash drops inputSchema from payload',
    edits: [
      {
        file: '../src/policyHash.ts',
        find: "    const input =\n      policy.inputSchema === undefined\n        ? null\n        : yield* interfaceOfAst(policy.inputSchema.ast, 'policy.input')",
        replace: '    const input = null',
      },
    ],
    tests,
  },
  {
    name: 'policyHash leaves rules unsorted',
    edits: [
      {
        file: '../src/policyHash.ts',
        find: 'const ruleEntries = Object.entries(policy.rules).sort(([a], [b]) => byCodeUnits(a, b))',
        replace: 'const ruleEntries = Object.entries(policy.rules)',
      },
    ],
    tests,
  },
  {
    name: 'policyHash leaves disclosures unsorted',
    edits: [
      {
        file: '../src/policyHash.ts',
        find: '    const disclosures = [...policy.disclosures]\n      .sort(compareDisclosures)',
        replace: '    const disclosures = [...policy.disclosures]',
      },
    ],
    tests,
  },
  {
    name: 'keptHash drops SortOp.complete',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: '          complete: s.complete,',
        replace: '          complete: true,',
      },
    ],
    tests,
  },
  {
    name: 'keptHash drops Sum integerOnly',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: '          integerOnly: f.integerOnly,',
        replace: '          integerOnly: true,',
      },
    ],
    tests,
  },
  {
    name: 'keptHash drops Min nullable',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: "        Effect.map(({ value, where }) => ({\n          _tag: 'Min',\n          value,\n          where,\n          nullable: f.nullable === true,\n        })),",
        replace:
          "        Effect.map(({ value, where }) => ({\n          _tag: 'Min',\n          value,\n          where,\n          nullable: false,\n        })),",
      },
    ],
    tests,
  },
  {
    name: 'keptHash hashes FallbackOp instead of failing Unhashable(opaque)',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: '    Fallback: fb =>\n      Effect.fail(\n        new Unhashable({\n          reason: \'opaque\',\n          detail: `fallback operator "${fb.name}": ${fb.reason}`,\n        }),\n      ),',
        replace:
          "    Fallback: fb => Effect.succeed({ _tag: 'Fallback', name: fb.name, reason: fb.reason }),",
      },
    ],
    tests,
  },
  {
    name: 'keptHash skips RowTerm.binder normalization',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'export const normalizeRowTerm = (term: RowTerm<never, unknown>): Node.Node =>\n  term.binder === undefined\n    ? term.node\n    : Node.Rows({',
        replace:
          'export const normalizeRowTerm = (term: RowTerm<never, unknown>): Node.Node =>\n  term.binder !== undefined\n    ? term.node\n    : Node.Rows({',
      },
    ],
    tests,
  },
  {
    name: 'keptHash drops primitive nulls on Reduce.op',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: "      kind: 'primitive',\n      opId,\n      nulls: op.nulls,",
        replace: "      kind: 'primitive',\n      opId,\n      nulls: 'strict',",
      },
    ],
    tests,
  },
  {
    name: 'keptHash drops primitive claims on Reduce.op',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: '      claims: claimsPayload(op.claims),',
        replace: '      claims: {},',
      },
    ],
    tests,
  },
  {
    name: 'languageHash drops primitive nulls',
    edits: [
      {
        file: '../src/languageHash.ts',
        find: '      nulls: descriptor.nulls,',
        replace: "      nulls: 'strict',",
      },
    ],
    tests,
  },
  {
    name: 'languageHash drops primitive claims',
    edits: [
      {
        file: '../src/languageHash.ts',
        find: '      claims: claimsPayload(descriptor.claims),',
        replace: '      claims: {},',
      },
    ],
    tests,
  },
  {
    name: 'languageHash uses executable instead of contract for derived ops',
    edits: [
      {
        file: '../src/languageHash.ts',
        find: "      const contract = yield* operationContract(descriptor, executable)\n      return { kind: 'derived', contract: contract.hash }",
        replace: "      return { kind: 'derived', contract: executable }",
      },
    ],
    tests,
  },
  {
    name: 'languageHash leaves family names unsorted',
    edits: [
      {
        file: '../src/languageHash.ts',
        find: 'const familyNames = Object.keys(language.families).sort(byCodeUnits)',
        replace: 'const familyNames = Object.keys(language.families)',
      },
    ],
    tests,
  },
]
