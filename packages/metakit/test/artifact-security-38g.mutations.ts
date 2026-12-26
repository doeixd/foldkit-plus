const tests = ['packages/metakit/test/artifact-security-38g.test.ts']

export default [
  {
    name: 'takeArtifact has no limit on text',
    edits: [
      {
        file: '../src/artifactWire.ts',
        find: 'maxString: Math.max(limits.maxStringLength, 80),',
        replace: 'maxString: Infinity,',
      },
    ],
    tests,
  },
  {
    name: 'decodeExpr drops onExcessProperty error',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: "decodeWire(openTaken(taken), { onExcessProperty: 'error' }).pipe(",
        replace: 'decodeWire(openTaken(taken)).pipe(',
      },
    ],
    tests,
  },
  {
    name: 'measureTable ignores Call/Match/Rows fanout',
    edits: [
      {
        file: '../src/artifactEntry.ts',
        find: "    if (fanout > maxFanout) {\n      return Effect.fail(\n        new ArtifactLimitError({ kind: 'nodes', limit: maxFanout, actual: fanout }),\n      )\n    }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'boundStrings skips Path.read strings',
    edits: [
      {
        file: '../src/artifactEntry.ts',
        find: '      Path: ({ segments, read }) => [...segments, ...literal(read)],',
        replace: '      Path: ({ segments }) => segments,',
      },
    ],
    tests,
  },
  {
    name: 'boundStrings skips Call.op.id and Call.calls strings',
    edits: [
      {
        file: '../src/artifactEntry.ts',
        find: "      Call: ({ op, calls }) => [op.id, ...(typeof calls === 'string' ? [calls] : [])],",
        replace: '      Call: () => [],',
      },
    ],
    tests,
  },
  {
    name: 'ArtifactClaimError echoes unbounded claimed text',
    edits: [
      {
        file: '../src/artifactClaims.ts',
        find: 'const bounded = (text: string): string =>\n  text.length <= MAX_DETAIL_TEXT\n    ? text\n    : `${text.slice(0, MAX_DETAIL_TEXT)}… (${text.length} chars)`',
        replace: 'const bounded = (text: string): string => text',
      },
    ],
    tests,
  },
  {
    name: 'chooseRead falls back to JSON.stringify when canonical fails',
    edits: [
      {
        file: '../src/artifactClaims.ts',
        find: '  Effect.fromResult(canonical(value)).pipe(\n    Effect.mapError(error =>\n      refusedRead(at, `${whose} at ${at} is not canonical JSON: ${why(error)}`),\n    ),\n  )',
        replace:
          '  Effect.fromResult(canonical(value)).pipe(Effect.orElseSucceed(() => JSON.stringify(value)))',
      },
    ],
    tests,
  },
  {
    name: 'decodeBundle drops slots length bound',
    edits: [
      {
        file: '../src/bundleCheck.ts',
        find: '  if (bundle.slots.length > limits.maxNodes) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'decodeBundle drops Transition writes length bound',
    edits: [
      {
        file: '../src/bundleCheck.ts',
        find: '    if (bundle.writes.length > limits.maxNodes) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'decodeBundle drops Transition emits length bound',
    edits: [
      {
        file: '../src/bundleCheck.ts',
        find: '    if (bundle.emits.length > limits.maxNodes) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'decodeBundle drops Transition interface size bound',
    edits: [
      {
        file: '../src/bundleCheck.ts',
        find: '    if (interfaceSize > maxInterfaceSize) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
]
