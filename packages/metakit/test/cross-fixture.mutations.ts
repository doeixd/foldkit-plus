const contract = ['packages/metakit/test/cross-fixture-contract-call.test.ts']
const structured = ['packages/metakit/test/cross-fixture-structured.test.ts']
const invalidLaw = ['packages/metakit/test/cross-fixture-invalid-law.test.ts']

export default [
  {
    name: 'a decoder takes a field descriptor no receiver Schema accounts for as no descriptor',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: '          if (expectedPlan === undefined) {\n            return Effect.fail(\n              schemaError(\n                \'Call.args[0]\',\n                `rec.make field "${entry[0]}" carries a hold descriptor with no matching receiver Schema`,\n              ),\n            )\n          }',
        replace:
          '          if (expectedPlan === undefined) {\n            rebuilt.push(entry.slice(0, 3))\n            changed = true\n            continue\n          }',
      },
    ],
    tests: structured,
  },
  {
    name: 'an encoder writes a node once for each place that holds it',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: 'if (known !== undefined) return Effect.succeed(known)\n        const height',
        replace: 'if (known === -1) return Effect.succeed(known)\n        const height',
      },
    ],
    tests: structured,
  },
  {
    name: 'a guarded call stops checking the where clause',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'for (const w of parts.whereClauses) {',
        replace: 'for (const w of [] as typeof parts.whereClauses) {',
      },
    ],
    tests: contract,
  },
  {
    name: 'a guarded call stops checking the ensures clause',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'for (const e of parts.ensuresClauses) {',
        replace: 'for (const e of [] as typeof parts.ensuresClauses) {',
      },
    ],
    tests: contract,
  },
  {
    name: 'a verified policy permits a claim no evidence backs',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: '    return Option.none()\n  }\n\nconst boundTo',
        replace:
          "    return Option.some({ assurance: 'claim', evidence: Option.none() })\n  }\n\nconst boundTo",
      },
    ],
    tests: invalidLaw,
  },
  {
    name: 'attestation issues evidence for a broken claim',
    edits: [
      {
        file: '../src/ops/lawEquations.ts',
        find: '  const evidence =',
        replace: '  for (const result of results) held.push(result.claim)\n  const evidence =',
      },
    ],
    tests: invalidLaw,
  },
  {
    name: 'SQL writes a match with no fallback arm as if it had none',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: '${e.length === 0 ? Sql.empty : q` ELSE ${e}`}',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/cross-fixture-tagged-match.test.ts'],
  },
  {
    name: 'the codec writes an element read as the distance from the innermost fold, whichever fold it reads',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: 'scope.length - 1 - scope.lastIndexOf(bound)',
        replace: '0',
      },
    ],
    tests: ['packages/metakit/test/cross-fixture-nested-bindings.test.ts'],
  },
  {
    name: 'a tag match reads its tag with no root',
    edits: [
      {
        file: '../src/exprMatch.ts',
        find: '    ...(root === undefined ? {} : { root }),',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/cross-fixture-tagged-match.test.ts'],
  },
]
