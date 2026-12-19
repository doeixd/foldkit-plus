/**
 * Mutation spec for W9 Steps 1–2 Security Review fixes (H1–H3, M1–M4, L1–L5).
 * Run with `pnpm mutate packages/metakit/test/tooling-w9-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/tooling-w9-review.test.ts']

export default [
  {
    name: 'H1: collectExactReadDisplays stops at short-circuiting call args',
    edits: [
      {
        file: '../src/toolingRelationKinds.ts',
        find: 'if (i > 0 && shortCircuit) break',
        replace: 'if (false) break',
      },
    ],
    tests,
  },
  {
    name: 'H1: collectExactReadDisplays stops after refusable call args',
    edits: [
      {
        file: '../src/toolingRelationKinds.ts',
        find: 'if (!cannotRefuse(args[i]!)) break',
        replace: 'if (false) break',
      },
    ],
    tests,
  },
  {
    name: 'H1: emitReads intersects with exactReads and rejects wildcard Exact',
    edits: [
      {
        file: '../src/toolingRelationKinds.ts',
        find: '!norm.hasWildcard && (exactReads === undefined || exactReads.has(norm.display))',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'H1: Policy downgrades subsequent always clauses and rule bodies after non-trivial always',
    edits: [
      {
        file: '../src/toolingRelationsWalk.ts',
        find: 'if (!isTrivialTrue(expr.node)) alwaysUncond = false',
        replace: 'if (false) alwaysUncond = false',
      },
    ],
    tests,
  },
  {
    name: 'H2: scrubFlatWitness masks nested Redacted paths under non-root keys',
    edits: [
      {
        file: '../src/toolingVerifyWitness.ts',
        find: 'out[key] = maskRedactedPaths(sanitizeForJson(value), segments, redactedPaths)',
        replace: 'out[key] = sanitizeForJson(value)',
      },
    ],
    tests,
  },
  {
    name: 'H3: impact() iterates multi-hop data-flow to a fixpoint',
    edits: [
      {
        file: '../src/toolingRelations.ts',
        find: 'frontier = nextFrontier',
        replace: 'frontier = []',
      },
    ],
    tests,
  },
  {
    name: 'H3: impact() propagates unknown across data-flow edges',
    edits: [
      {
        file: '../src/toolingRelations.ts',
        find: 'for (const reader of dataFlowReadersOf(unknownFrontier, knownOrUnknown)) {',
        replace: 'for (const reader of [] as ReadonlyArray<DeclarationId>) {',
      },
    ],
    tests,
  },
  {
    name: 'M1: dataFlowCertainty rejects wildcard reader path from Exact',
    edits: [
      {
        file: '../src/toolingRelations.ts',
        find: 'return !writer.path.hasWildcard && !reader.path.hasWildcard ? Certainty.Exact() : Certainty.May()',
        replace: 'return !writer.path.hasWildcard ? Certainty.Exact() : Certainty.May()',
      },
    ],
    tests,
  },
  {
    name: 'M2: kept@1 records bound discriminant in hashTerm',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'bound: term.binder !== undefined,',
        replace: 'bound: true,',
      },
    ],
    tests,
  },
  {
    name: 'M4: Transition downgrades wildcard WritesPath to May',
    edits: [
      {
        file: '../src/toolingRelationsWalk.ts',
        find: 'const cert = norm.hasWildcard ? Certainty.May() : baseCert',
        replace: 'const cert = baseCert',
      },
    ],
    tests,
  },
  {
    name: 'M4: Machine fallback arm marks writes May rather than Exact',
    edits: [
      {
        file: '../src/toolingRelationsWalk.ts',
        find: 'const wMust = fp !== undefined ? fp.writes.must.map(segmentsOf) : []',
        replace:
          "const wMust = fp !== undefined ? fp.writes.must.map(segmentsOf) : arm.writes.map(w => ['state', ...w.target])",
      },
    ],
    tests,
  },
  {
    name: 'L1: cliUsageText guards topic lookup with Object.hasOwn',
    edits: [
      {
        file: '../src/toolingCliParse.ts',
        find: 'if (Option.isSome(topic) && Object.hasOwn(topics, topic.value)) {',
        replace: 'if (Option.isSome(topic) && topics[topic.value] !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'L2: Kept.Join checks isTypedRelation before reading from.ast',
    edits: [
      {
        file: '../src/toolingRelationsWalk.ts',
        find: 'sourceAst = isTypedRelation(rel)\n            ? Option.some(rel.from.ast)\n            : Option.some(j.relation.row.ast)',
        replace: 'sourceAst = Option.some(j.relation.from.ast)',
      },
    ],
    tests,
  },
  {
    name: 'L3: obligations CLI provides makeNodeFsEvidenceLayer when --evidence-dir is passed',
    edits: [
      {
        file: '../src/toolingCli.ts',
        find: 'yield* obligationsEffect.pipe(\n              Effect.provide(makeNodeFsEvidenceLayer(realEvidenceDir.value)),\n            )',
        replace: 'yield* obligationsEffect',
      },
    ],
    tests,
  },
  {
    name: 'L5: kept@1 includes op.returns for primitive ops',
    edits: [
      {
        file: '../src/keptHash.ts',
        find: 'returns: op.returns,',
        replace: 'returns: "fixed",',
      },
    ],
    tests,
  },
  {
    name: 'L5: language@1 includes descriptor.returns for primitive ops',
    edits: [
      {
        file: '../src/languageHash.ts',
        find: 'returns: descriptor.returns,',
        replace: 'returns: "fixed",',
      },
    ],
    tests,
  },
]
