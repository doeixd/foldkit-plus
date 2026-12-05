/**
 * `@doeixd/metakit/artifact` guards broken in turn:
 * `pnpm mutate packages/metakit/test/artifact.mutations.ts` checks that a test
 * fails for every one.
 */
const tests = ['packages/metakit/test/artifact.test.ts']

export default [
  {
    name: 'encodeExpr allows Opaque nodes instead of failing',
    edits: [
      {
        file: '../src/artifactTable.ts',
        find: `          Opaque: ({ name }) =>
            Effect.fail(
              new UnsupportedNodeError({
                nodeTag: 'Opaque',
                detail: \`opaque node "\${name}" cannot be serialized as a portable artifact\`,
              }),
            ),`,
        replace: `          Opaque: () => Effect.succeed({ _tag: 'Lit' as const, value: null } satisfies ArtifactEntry),`,
      },
    ],
    tests,
  },
  {
    name: 'registry ignores conflicting duplicate operations',
    edits: [
      {
        file: '../src/artifactRegistry.ts',
        find: `        if (existing !== undefined) {
          if (!compatibleOps(existing, op)) {`,
        replace: `        if (existing !== undefined) {
          if (false && !compatibleOps(existing, op)) {`,
      },
    ],
    tests,
  },
  {
    name: 'decode skips allowlist check for foreign operations',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: `      if (!Node.isForeignAllowed(key, foreignAllow)) {
        return Effect.fail(`,
        replace: `      if (false && !Node.isForeignAllowed(key, foreignAllow)) {
        return Effect.fail(`,
      },
    ],
    tests,
  },
  {
    name: 'decode skips arity validation',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'yield* checkArity(resolvedOp, rebuiltArgs)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'decode skips result type compatibility check',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: `    const inferredKind = inferNodeKind(decodedNode)
    if (!kindCompatible(inferredKind, options.result.ast)) {`,
        replace: `    const inferredKind = inferNodeKind(decodedNode)
    if (false && !kindCompatible(inferredKind, options.result.ast)) {`,
      },
    ],
    tests,
  },
  {
    name: 'decode skips path scope validation',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: `            const resolved = resolveRootSegment(segments)
            if (Option.isNone(resolved)) {`,
        replace: `            const resolved = resolveRootSegment(segments)
            if (false && Option.isNone(resolved)) {`,
      },
    ],
    tests,
  },
  {
    name: 'evidenceKey caches across unidentified foreign implementations',
    edits: [
      {
        file: '../src/artifactEvidence.ts',
        find: `        const identity = identities.get(key)!
        if (Option.isNone(identity)) return Effect.succeed(Option.none())`,
        replace: `        const identity = identities.get(key)!
        if (false && Option.isNone(identity)) return Effect.succeed(Option.none())`,
      },
    ],
    tests,
  },
  {
    name: 'Language.compose silently overwrites conflicting slots',
    edits: [
      {
        file: '../src/language.ts',
        find: 'if (existingSlot !== undefined && !sameOperation(existingSlot, op)) {',
        replace: 'if (false && existingSlot !== undefined && !sameOperation(existingSlot, op)) {',
      },
    ],
    tests,
  },
  {
    name: 'Language.readiness marks Opaque nodes as supported in SQL',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: `      Opaque: ({ name }) => {
        portable = false
        if (target._tag !== 'js') {`,
        replace: `      Opaque: ({ name }) => {
        portable = false
        if (false && target._tag !== 'js') {`,
      },
    ],
    tests,
  },
  {
    name: 'Language.readiness returns a suspended report',
    edits: [
      {
        file: '../src/languageReadiness.ts',
        find: "import { Match, Option } from 'effect'",
        replace: "import { Effect, Match, Option } from 'effect'",
      },
      {
        file: '../src/languageReadiness.ts',
        find: '): ReadinessReport => {',
        replace: '): Effect.Effect<ReadinessReport> => Effect.sync(() => {',
      },
      {
        file: '../src/languageReadiness.ts',
        find: '    unsupportedNodes: unsupported,\n  }\n}',
        replace: '    unsupportedNodes: unsupported,\n  }\n})',
      },
    ],
    tests,
  },
]
