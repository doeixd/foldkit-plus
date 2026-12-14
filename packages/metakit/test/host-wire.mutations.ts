/**
 * Mutation spec for bounded `WireValue` codec and `Host` batch protocol:
 * `pnpm mutate packages/metakit/test/host-wire.mutations.ts`.
 */
const tests = ['packages/metakit/test/host-wire.test.ts']

export default [
  {
    name: 'colliding metakit/ record _id skips escaping',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `      if (Object.hasOwn(value, '_id') && isReservedId(value._id)) {`,
        replace: `      if (false && Object.hasOwn(value, '_id') && isReservedId(value._id)) {`,
      },
    ],
    tests,
  },
  {
    name: 'maxDepth check is skipped',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `  if (depth > budget.limits.maxDepth)\n    return`,
        replace: `  if (false && depth > budget.limits.maxDepth)\n    return`,
      },
    ],
    tests,
  },
  {
    name: 'maxNodes check is skipped',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `  if (budget.nodes > budget.limits.maxNodes)\n    return`,
        replace: `  if (false && budget.nodes > budget.limits.maxNodes)\n    return`,
      },
    ],
    tests,
  },
  {
    name: 'maxStringLength check is skipped',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `  value.length > budget.limits.maxStringLength`,
        replace: `  false && value.length > budget.limits.maxStringLength`,
      },
    ],
    tests,
  },
  {
    name: '__proto__ key is accepted on decode',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `  for (const key of Object.keys(record)) {\n    if (key === '__proto__') return Result.fail('wire record key "__proto__" is forbidden')\n    const keyErr = checkString(budget, key, 'wire record key')\n    if (keyErr !== undefined) return Result.fail(keyErr)\n    const decoded = decodeNode(record[key], depth + 1, budget)`,
        replace: `  for (const key of Object.keys(record)) {\n    if (false && key === '__proto__') return Result.fail('wire record key "__proto__" is forbidden')\n    const keyErr = checkString(budget, key, 'wire record key')\n    if (keyErr !== undefined) return Result.fail(keyErr)\n    const decoded = decodeNode(record[key], depth + 1, budget)`,
      },
    ],
    tests,
  },
  {
    name: 'sentinel excess properties are ignored',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `  if (keys.length !== expected.length) return false`,
        replace: `  if (keys.length < expected.length) return false`,
      },
    ],
    tests,
  },
  {
    name: 'raw -0 and non-finite numbers pass decode',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `    if (!Number.isFinite(wire) || Object.is(wire, -0)) {`,
        replace: `    if (false && (!Number.isFinite(wire) || Object.is(wire, -0))) {`,
      },
    ],
    tests,
  },
  {
    name: 'Set is flattened to plain array on encode',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `      return Result.succeed({ _id: WIRE_SET_ID, values: items })`,
        replace: `      return Result.succeed(items)`,
      },
    ],
    tests,
  },
  {
    name: 'batch decode ignores excess properties',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `const STRICT_DECODE = { onExcessProperty: 'error' as const }`,
        replace: `const STRICT_DECODE = { onExcessProperty: 'ignore' as const }`,
      },
    ],
    tests,
  },
  {
    name: 'inProcessHost accepts duplicate call ids',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `        if (seenIds.has(entry.id)) {`,
        replace: `        if (false && seenIds.has(entry.id)) {`,
      },
    ],
    tests,
  },
  {
    name: 'inProcessHost skips expectedIdentity check',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `        options?.expectedIdentity !== undefined &&\n        request.identity !== options.expectedIdentity`,
        replace: `        false &&\n        options?.expectedIdentity !== undefined &&\n        request.identity !== options.expectedIdentity`,
      },
    ],
    tests,
  },
  {
    name: 'inProcessHost skips call-to-program kind check',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `        if (!callMatchesProgram(request.program, entry.call)) {`,
        replace: `        if (false && !callMatchesProgram(request.program, entry.call)) {`,
      },
    ],
    tests,
  },
]
