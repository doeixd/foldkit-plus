const tests = ['packages/metakit/test/artifact-security-38g.test.ts']

export default [
  {
    name: 'boundJson drops total visited-value budget',
    edits: [
      {
        file: '../src/artifactWire.ts',
        find: "    if (visited > maxJsonValues) {\n      return new ArtifactLimitError({ kind: 'nodes', limit: maxJsonValues, actual: visited })\n    }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'decodeExpr disables boundJson string limit with Infinity',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: 'yield* boundJson(raw, { ...limits, maxStringLength: Math.max(limits.maxStringLength, 80) }, -3)',
        replace: 'yield* boundJson(raw, { ...limits, maxStringLength: Infinity }, -3)',
      },
    ],
    tests,
  },
  {
    name: 'decodeExpr drops onExcessProperty error',
    edits: [
      {
        file: '../src/artifactDecode.ts',
        find: "const { nodes } = yield* decodeWire(raw, { onExcessProperty: 'error' }).pipe(",
        replace: 'const { nodes } = yield* decodeWire(raw).pipe(',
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
        file: '../src/bundleDecode.ts',
        find: "    if (bundle.slots.length > profile.limits.maxNodes) {\n      return yield* new ArtifactLimitError({\n        kind: 'nodes',\n        limit: profile.limits.maxNodes,\n        actual: bundle.slots.length,\n      })\n    }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'decodeBundle drops Transition writes length bound',
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: "      if (bundle.writes.length > profile.limits.maxNodes) {\n        return yield* new ArtifactLimitError({\n          kind: 'nodes',\n          limit: profile.limits.maxNodes,\n          actual: bundle.writes.length,\n        })\n      }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'decodeBundle drops Transition emits length bound',
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: "      if (bundle.emits.length > profile.limits.maxNodes) {\n        return yield* new ArtifactLimitError({\n          kind: 'nodes',\n          limit: profile.limits.maxNodes,\n          actual: bundle.emits.length,\n        })\n      }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'decodeBundle drops Transition interface size bound',
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: "      if (interfaceSize > maxInterfaceSize) {\n        return yield* new ArtifactLimitError({\n          kind: 'nodes',\n          limit: maxInterfaceSize,\n          actual: interfaceSize,\n        })\n      }",
        replace: '',
      },
    ],
    tests,
  },
]
