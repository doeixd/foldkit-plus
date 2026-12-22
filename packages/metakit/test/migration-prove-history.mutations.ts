/**
 * Mutation spec for W12 item 11 Phases 3 & 4 (`Prove.implies`, `Prove.direction`,
 * `Prove.schemaDirection`, `Prove.migration`, `Prove.roundTrip`, `Prove.machineMigration`,
 * `History.replaySegment`, `History.crossSegment`, `History.upcastCommand`):
 * `pnpm mutate packages/metakit/test/migration-prove-history.mutations.ts`.
 */
const tests = ['packages/metakit/test/migration-prove-history.test.ts']

export default [
  {
    name: 'checkImplies skips assuming antecedent',
    edits: [
      {
        file: '../src/abstract/implies.ts',
        find: `  state.assume(ant)\n  if (!state.propagate()) return proved('zone')`,
        replace: `  if (!state.propagate()) return proved('zone')`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.direction swaps Weaker and Stronger',
    edits: [
      {
        file: '../src/prove/direction.ts',
        find: `onSome: w => ChangeDirection.Weaker({ forward, backward, witness: w }),`,
        replace: `onSome: w => ChangeDirection.Stronger({ forward, backward, witness: w }),`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.direction collapses Unknown into Equal',
    edits: [
      {
        file: '../src/prove/direction.ts',
        find: `Unknown: ({ reason }) => ChangeDirection.Unknown({ forward, backward, reason }),`,
        replace: `Unknown: () => ChangeDirection.Equal({ forward, backward }),`,
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'Prove.schemaDirection skips unmodelled declaration check (false Equal on Redacted)',
    edits: [
      {
        file: '../src/prove/schemaDirection.ts',
        find: `    if (!sameAst(a, b) || hasAnyChecks(a) || hasAnyChecks(b)) {\n      return Result.fail(\`unmodelled declaration at "\${formatPlace(path)}"\`)\n    }`,
        replace: `    if (false && (!sameAst(a, b) || hasAnyChecks(a) || hasAnyChecks(b))) {\n      return Result.fail(\`unmodelled declaration at "\${formatPlace(path)}"\`)\n    }`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.schemaDirection skips array element check (false Equal on Array elements)',
    edits: [
      {
        file: '../src/prove/schemaDirection.ts',
        find: `    for (let i = 0; i < a.rest.length; i++) {\n      if (!sameAst(a.rest[i]!, b.rest[i]!)) {\n        return Result.fail(\`array element differs at "\${formatPlace([...path, '*'])}"\`)\n      }\n    }`,
        replace: `    for (let i = 0; i < a.rest.length; i++) {\n      void a.rest[i]\n    }`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.schemaDirection ignores scalar Kind check mismatch (Int vs Finite)',
    edits: [
      {
        file: '../src/prove/schemaDirection.ts',
        find: `    if (!sameKindSets(kindSetOf(a), kindSetOf(b))) {\n      return Result.fail(\`scalar kind checks differ at "\${formatPlace(path)}"\`)\n    }`,
        replace: `    if (false && !sameKindSets(kindSetOf(a), kindSetOf(b))) {\n      return Result.fail(\`scalar kind checks differ at "\${formatPlace(path)}"\`)\n    }`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.schemaDirection ignores genuinely unread checks',
    edits: [
      {
        file: '../src/prove/schemaDirection.ts',
        find: `    const unreadAfter = afterExtracted.unread.find(isGenuineUnread)\n    if (unreadAfter !== undefined) {`,
        replace: `    const unreadAfter = undefined\n    if (unreadAfter !== undefined) {`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.migration drops ensures goal',
    edits: [
      {
        file: '../src/prove/migration.ts',
        find: `      const ensuresGoals = Option.isSome(m.ensures)\n        ? [substituteRoot(m.ensures.value.node, 'to', m.transform.node)]\n        : []`,
        replace: `      const ensuresGoals: ReadonlyArray<Node.Node> = []`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.roundTrip fails to decline multi-absent field when equivalence omitted',
    edits: [
      {
        file: '../src/prove/migration.ts',
        find: `  if (absentFormCount(ast) > 1) {`,
        replace: `  if (false && absentFormCount(ast) > 1) {`,
      },
    ],
    tests,
  },
  {
    // Another guard declines it still, as an unknown declaration: only the reason tells.
    name: 'Prove.roundTrip does not know a Redacted field for one',
    edits: [
      { file: '../src/prove/migration.ts', find: '    isRedactedLeafAst(ast) ||', replace: '' },
    ],
    tests,
  },
  {
    name: 'Prove.schemaDirection reads structs of different keys as one',
    edits: [
      {
        file: '../src/prove/schemaDirection.ts',
        find: 'if (propsA.size !== propsB.size) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'History.crossSegment skips brand check',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `    if (!isBrandedHistory(segment)) {\n      return yield* new CrossSegmentError({\n        reason: 'unbranded',\n        detail: 'segment is not a branded in-process History',\n      })\n    }`,
        replace: `    if (false && !isBrandedHistory(segment)) {\n      return yield* new CrossSegmentError({\n        reason: 'unbranded',\n        detail: 'segment is not a branded in-process History',\n      })\n    }`,
      },
    ],
    tests,
  },
  {
    name: 'History.crossSegment skips drifted-pins check',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `    if (Option.isSome(drift)) {\n      return yield* new CrossSegmentError({ reason: 'drifted-pins', detail: drift.value })\n    }`,
        replace: `    if (false && Option.isSome(drift)) {\n      return yield* new CrossSegmentError({ reason: 'drifted-pins', detail: drift.value })\n    }`,
      },
    ],
    tests,
  },
  {
    name: 'History.crossSegment skips non-identity redacted-read check',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `    if (Option.isSome(badRead)) {\n      return yield* new CrossSegmentError({\n        reason: 'redacted-read',\n        detail: \`migration transform applies a non-identity read to redacted place "\${badRead.value.join('.')}" overwritten with REDACTED_MARKER\`,\n      })\n    }`,
        replace: `    if (false && Option.isSome(badRead)) {\n      return yield* new CrossSegmentError({\n        reason: 'redacted-read',\n        detail: \`migration transform applies a non-identity read to redacted place "\${badRead.value.join('.')}" overwritten with REDACTED_MARKER\`,\n      })\n    }`,
      },
    ],
    tests,
  },
  {
    name: 'History.upcastCommand allows Retire arm instead of refusing',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: `    Retire: ({ reason }) =>\n      Result.fail(new UpcastRefused({ migration, arm, why: 'Retired', at: [], reason })),`,
        replace: `    Retire: () => Result.succeed({ _tag: 'Sent', arm, input: inputCopy, supplied: suppliedCopy } as SentCommand<M2>),`,
      },
    ],
    tests,
  },
]
