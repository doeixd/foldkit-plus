const toolingFile = '../src/tooling.ts'
const definitionsFile = '../src/toolingDefinitions.ts'
const obligationsFile = '../src/toolingObligations.ts'
const analysisFile = '../src/toolingAnalysis.ts'
const manifestFile = '../src/toolingManifest.ts'
const tests = ['packages/metakit/test/tooling-obligations.test.ts']

export default [
  {
    name: 'MK005 diagnostic is emitted for unimplemented transition-spec definitions',
    edits: [
      {
        file: toolingFile,
        find: "if (info.kind === 'transition-spec' && !relations.implementsContractIds.has(info.id)) {\n        diags.push({",
        replace: 'if (false) {\n        diags.push({',
      },
    ],
    tests,
  },
  {
    name: 'Unimplemented obligation is emitted for unimplemented transition-spec definitions',
    edits: [
      {
        file: obligationsFile,
        find: "if (!implementsContractIds.has(info.id)) {\n        put({\n          id: info.id,\n          kind: info.kind,\n          claim: 'contract:implements',\n          status: ClaimStatus.Unimplemented({",
        replace:
          "if (false) {\n        put({\n          id: info.id,\n          kind: info.kind,\n          claim: 'contract:implements',\n          status: ClaimStatus.Unimplemented({",
      },
    ],
    tests,
  },
  {
    name: 'Unknown(not-yet-verified) is emitted for implemented transition-spec definitions',
    edits: [
      {
        file: obligationsFile,
        find: "status: ClaimStatus.Unknown({\n            reason: 'not-yet-verified',",
        replace: "status: ClaimStatus.Unimplemented({\n            detail: 'not-yet-verified',",
      },
    ],
    tests,
  },
  {
    name: 'Trusted(Opaque) obligation is emitted for non-portable definitions',
    edits: [
      {
        file: obligationsFile,
        find: 'if (!info.portable) {\n      const trustedBy = Match.value(raw).pipe(',
        replace: 'if (false) {\n      const trustedBy = Match.value(raw).pipe(',
      },
    ],
    tests,
  },
  {
    name: 'Unsupported obligation is emitted when target has unsupportedNodes',
    edits: [
      {
        file: obligationsFile,
        find: 'for (const target of targets) {\n      const targetName = formatReadinessTarget(target)',
        replace:
          'for (const target of []) {\n      const targetName = formatReadinessTarget(target)',
      },
    ],
    tests,
  },
  {
    name: 'entryParts includes ensuresClauses for TransitionContract',
    edits: [
      {
        file: analysisFile,
        find: '...contract.ensuresClauses.map((clause, i) => ({\n        label: `ensures:${i}`,\n        node: nodeOf(clause),\n      })),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Tooling.obligations accepts SemanticIndexService directly without failing',
    edits: [
      {
        file: toolingFile,
        find: 'if (isSemanticIndex(indexOrEntries)) {\n    return indexOrEntries.obligations(options)\n  }',
        replace:
          'if (false) {\n    return (indexOrEntries as SemanticIndexService).obligations(options)\n  }',
      },
    ],
    tests,
  },
  {
    name: 'Definition.* rejects unexpected option keys (e.g. a definition passed as 2nd arg)',
    edits: [
      {
        file: definitionsFile,
        find: 'if (!ALLOWED_OPTION_KEYS.has(key)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'manifest includes canonical nodes for TransitionContract',
    edits: [
      {
        file: manifestFile,
        find: 'contract: spec,\n          nodes: yield* nodeTexts(parts),',
        replace: 'contract: spec,\n          nodes: [],',
      },
    ],
    tests,
  },
]
