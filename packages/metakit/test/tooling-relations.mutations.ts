/**
 * Mutation spec for W9 Bout 2 (`Kit.Ref` validation, `AmbiguousDeclarationError`,
 * `Certainty.Exact` vs `May` vs `Unknown` soundness rules, `SchemaAST` identity,
 * transitive `unknown` propagation in `impact()`, and `decodeManifest` referential integrity).
 * Run with `pnpm mutate packages/metakit/test/tooling-relations.mutations.ts`.
 */
const tests = ['packages/metakit/test/tooling-relations.test.ts']

export default [
  {
    name: 'Definition.* rejects non-Kit.Ref inputs at runtime',
    edits: [
      {
        file: '../src/toolingDefinitions.ts',
        find: 'if (!isRef(ref)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'resolveId reports AmbiguousDeclarationError on colliding shorthands',
    edits: [
      {
        file: '../src/tooling.ts',
        find: 'if (matches.length > 1) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'CallsOperation marks non-first operand of short-circuiting ops as May',
    edits: [
      {
        file: '../src/toolingRelationKinds.ts',
        find: 'if (i > 0 && shortCircuit) argUncond = false',
        replace: 'if (false) argUncond = false',
      },
    ],
    tests,
  },
  {
    name: 'CallsOperation marks call after refusable sibling operand as May',
    edits: [
      {
        file: '../src/toolingRelationKinds.ts',
        find: 'if (argUncond && !cannotRefuse(args[i]!)) argUncond = false',
        replace: 'if (false) argUncond = false',
      },
    ],
    tests,
  },
  {
    name: 'WritesReadField requires identical SchemaAST identity for Certainty.Exact',
    edits: [
      {
        file: '../src/toolingRelations.ts',
        find: 'if (writer.path.schemaAst.value !== reader.path.schemaAst.value) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Transition.ensures reads are always May with detail "ensures"',
    edits: [
      {
        file: '../src/toolingRelationsWalk.ts',
        find: "emitReads(readsAt(ens, Root.Env), rootAsts, stateAst, true, Option.some('ensures'), facts)",
        replace:
          "emitReads(readsAt(ens, Root.Env), rootAsts, stateAst, false, Option.some('ensures'), facts)",
      },
    ],
    tests,
  },
  {
    name: 'Policy rule reads are Exact only when in every rule must-set',
    edits: [
      {
        file: '../src/toolingRelationsWalk.ts',
        find: '(ruleMustSets.length > 0 && ruleMustSets.every(s => s.has(norm.display)))',
        replace: '(ruleMustSets.length > 0 && ruleMustSets.some(s => s.has(norm.display)))',
      },
    ],
    tests,
  },
  {
    name: 'Kept FallbackOp emits Unknown ReadsPath fact',
    edits: [
      {
        file: '../src/toolingRelationsWalk.ts',
        find: 'if (hasFallback) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'impact() propagates unknown transitively over reverse dependency edges',
    edits: [
      {
        file: '../src/toolingRelations.ts',
        find: 'for (const dep of reverseBfs(unknownSet, knownSet)) {',
        replace: 'for (const dep of [] as Array<DeclarationId>) {',
      },
    ],
    tests,
  },
  {
    name: 'decodeManifest rejects duplicate definition contracts',
    edits: [
      {
        file: '../src/toolingDiff.ts',
        find: 'if (contracts.has(def.contract)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'decodeManifest rejects names pointing to unknown contract',
    edits: [
      {
        file: '../src/toolingDiff.ts',
        find: 'if (!contracts.has(contract)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'decodeManifest rejects definition references pointing to unknown contract',
    edits: [
      {
        file: '../src/toolingDiff.ts',
        find: 'if (!contracts.has(ref)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
] as const
