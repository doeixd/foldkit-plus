const contextFile = '../src/toolingContext.ts'
const obligationsFile = '../src/toolingObligations.ts'
const formatFile = '../src/toolingFormat.ts'
const jsonFile = '../src/valueJson.ts'
const tests = ['packages/metakit/test/tooling-context-format.test.ts']

export default [
  {
    name: 'context collects contract histories from TransitionContract',
    edits: [
      {
        file: contextFile,
        find: "if (entry._tag === 'TransitionContract') {\n    entry.contract.histories.forEach((h, i) => {",
        replace: 'if (false) {\n    entry.contract.histories.forEach((h, i) => {',
      },
    ],
    tests,
  },
  {
    name: 'context collects unknownReasons from Certainty.Unknown facts',
    edits: [
      {
        file: contextFile,
        find: 'Unknown: ({ reason }) => {\n        unknownReasons.add(reason)\n      },',
        replace: 'Unknown: () => {},',
      },
    ],
    tests,
  },
  {
    name: 'obligations merges evidence records over static claims',
    edits: [
      {
        file: obligationsFile,
        find: 'if (options?.evidence !== undefined) {\n    for (const record of options.evidence) {\n      if (selectedIds.has(record.id)) {\n        put(record)\n      }\n    }\n  }',
        replace: 'if (false) {}',
      },
    ],
    tests,
  },
  {
    name: 'obligations filters merged evidence to selectedIds',
    edits: [
      {
        file: obligationsFile,
        find: 'if (selectedIds.has(record.id)) {\n        put(record)\n      }',
        replace: 'put(record)',
      },
    ],
    tests,
  },
  {
    name: 'obligations emits Trusted for primitive Operation',
    edits: [
      {
        file: obligationsFile,
        find: "if (raw._tag === 'Operation' && raw.operation.definition === undefined) {",
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'obligations emits Trusted for Policy.allRows disclosures',
    edits: [
      {
        file: obligationsFile,
        find: "if (raw._tag === 'Policy') {\n      for (const d of raw.policy.disclosures) {",
        replace: 'if (false) {\n      for (const d of raw.policy.disclosures) {',
      },
    ],
    tests,
  },
  {
    name: 'sanitizeForJson scrubs runtime Redacted values to REDACTED_MARKER',
    edits: [
      {
        file: jsonFile,
        find: 'if (Redacted.isRedacted(value)) return REDACTED_MARKER',
        replace: 'if (false) return REDACTED_MARKER',
      },
    ],
    tests,
  },
  {
    name: 'sanitizeForJson converts BigInt to string',
    edits: [
      {
        file: jsonFile,
        find: "case 'bigint':\n      return value.toString()",
        replace: "case 'bigint':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'sanitizeForJson detects circular references and unmarks active objects for shared DAGs',
    edits: [
      {
        file: jsonFile,
        find: "if (active.has(obj)) return '[Circular]'",
        replace: "if (false) return '[Circular]'",
      },
    ],
    tests,
  },
  {
    name: 'sanitizeForJson unmarks active objects so shared non-circular objects serialize normally',
    edits: [
      {
        file: jsonFile,
        find: 'active.delete(obj)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'formatContext json encodes relation as kind.name rather than raw address',
    edits: [
      {
        file: formatFile,
        find: 'relation: edge.relation.name,',
        replace: 'relation: edge.relation.address,',
      },
    ],
    tests,
  },
]
