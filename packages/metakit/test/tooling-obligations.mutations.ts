const toolingFile = '../src/tooling.ts'
const analysisFile = '../src/toolingAnalysis.ts'
const manifestFile = '../src/toolingManifest.ts'
const tests = ['packages/metakit/test/tooling-obligations.test.ts']

export default [
  {
    name: 'MK005 diagnostic is emitted for transition-spec definitions',
    edits: [
      {
        file: toolingFile,
        find: "if (info.kind === 'transition-spec') {\n              diags.push({",
        replace: 'if (false) {\n              diags.push({',
      },
    ],
    tests,
  },
  {
    name: 'Unimplemented obligation is emitted for transition-spec definitions',
    edits: [
      {
        file: toolingFile,
        find: "if (info.kind === 'transition-spec') {\n              out.push({",
        replace: 'if (false) {\n              out.push({',
      },
    ],
    tests,
  },
  {
    name: 'Opaque obligation is emitted for non-portable definitions',
    edits: [
      {
        file: toolingFile,
        find: 'if (!info.portable) {\n              out.push({',
        replace: 'if (false) {\n              out.push({',
      },
    ],
    tests,
  },
  {
    name: 'Unsupported obligation is emitted when target has unsupportedNodes',
    edits: [
      {
        file: toolingFile,
        find: 'if (target !== undefined) {\n              const raw = rawById.get(info.id)!\n              const ready = readinessForEntry(raw, target)\n              for (const u of ready.unsupportedNodes) {\n                out.push({',
        replace:
          'if (false) {\n              const raw = rawById.get(info.id)!\n              const ready = readinessForEntry(raw, target)\n              for (const u of ready.unsupportedNodes) {\n                out.push({',
      },
    ],
    tests,
  },
  {
    name: 'entryParts includes ensuresClauses for TransitionContract',
    edits: [
      {
        file: analysisFile,
        find: '...contract.ensuresClauses.map((clause, i) => ({\n          label: `ensures:${i}`,\n          node: clause.node,\n        })),',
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
