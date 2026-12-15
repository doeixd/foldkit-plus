const toolingFile = '../src/tooling.ts'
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
        find: '...contract.ensuresClauses.map((clause, i) => ({\n        label: `ensures:${i}`,\n        node: clause.node,\n      })),',
        replace: '',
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
