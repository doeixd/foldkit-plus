/**
 * Security & correctness invariants for hostBatch, hostWire, hostLaw, and
 * targetTableBuilder, broken in turn:
 * `pnpm mutate packages/metakit/test/host-batch-security.mutations.ts`.
 */
const tests = ['packages/metakit/test/host-batch-security.test.ts']

export default [
  {
    name: 'withBatchBounds skips whole-message boundBatchJson check',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `  S.Unknown.pipe(\n    S.check(S.makeFilter(raw => boundBatchJson(raw, limits) ?? true)),\n    S.decodeTo(schema),\n  )`,
        replace: `  schema`,
      },
    ],
    tests,
  },
  {
    name: 'encodeBounded skips whole-message boundBatchJson pre-check before encoding',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `  const err = boundBatchJson(value, limits)\n  if (err !== undefined) return Effect.fail(new HostTransportError({ detail: err }))`,
        replace: `  void limits`,
      },
    ],
    tests,
  },
  {
    name: 'batchResponseSchema drops answers maxLength bound',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `answers: arr(answerEntrySchema(l)).check(maxLen(l.maxNodes)),`,
        replace: `answers: arr(answerEntrySchema(l)),`,
      },
    ],
    tests,
  },
  {
    name: 'answersAgree treats Crashed === Crashed as agreement',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `    Crashed: () => false,`,
        replace: `    Crashed: () => actual._tag === 'Crashed',`,
      },
    ],
    tests,
  },
  {
    name: 'hostedLaw allows empty calls: [] batch',
    edits: [
      {
        file: '../src/hostLaw.ts',
        find: `    if (spec.calls.length === 0) {\n      return yield* Effect.fail(\n        new HostTransportError({ detail: 'hostedLaw requires at least one call' }),\n      )\n    }`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'hostedLaw skips duplicate call id check',
    edits: [
      {
        file: '../src/hostLaw.ts',
        find: `      if (requestIds.has(entry.id)) {\n        return yield* Effect.fail(\n          new HostTransportError({ detail: \`duplicate call id "\${entry.id}" in hostedLaw spec\` }),\n        )\n      }`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'hostedLaw skips target response schema validation',
    edits: [
      {
        file: '../src/hostLaw.ts',
        find: `    const rawTargetResponse = yield* host.runBatch(targetRequest)\n    const encodedTarget = yield* encodeBatchResponse(rawTargetResponse, spec.limits)\n    const targetResponse = yield* decodeBatchResponse(encodedTarget, spec.limits)`,
        replace: `    const targetResponse = yield* host.runBatch(targetRequest)`,
      },
    ],
    tests,
  },
  {
    name: 'wireValuesEqual compares Set elements by insertion order',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `    const buckets = new Map<string, Array<unknown>>()\n    for (const item of b) {\n      const k = wireBucketKey(item, 0)\n      const list = buckets.get(k)\n      if (list !== undefined) list.push(item)\n      else buckets.set(k, [item])\n    }\n    for (const item of a) {\n      const list = buckets.get(wireBucketKey(item, 0))\n      if (list === undefined) return false\n      const idx = list.findIndex(cand => wireValuesEqual(item, cand))\n      if (idx === -1) return false\n      list.splice(idx, 1)\n    }\n    return true`,
        replace: `    const left = Array.from(a)\n    const right = Array.from(b)\n    return left.every((item, index) => wireValuesEqual(item, right[index]))`,
      },
    ],
    tests,
  },
  {
    name: 'hostWire rejects bigint on encode',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `  if (typeof value === 'bigint') {\n    const digits = value.toString()\n    const err = checkDigits(budget, digits, 'BigInt digits')\n    return err !== undefined ? fail(err) : ok({ _id: WIRE_BIG_INT_ID, value: digits })\n  }`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'checkDigits skips MAX_BIGINT_DIGITS cap',
    edits: [
      {
        file: '../src/hostWire.ts',
        find: `  const max = Math.min(budget.limits.maxStringLength, MAX_BIGINT_DIGITS)`,
        replace: `  const max = budget.limits.maxStringLength`,
      },
    ],
    tests,
  },
  {
    name: 'targetTableBuilder skips runtime unknown-key check',
    edits: [
      {
        file: '../src/targetTableBuilder.ts',
        find: `    if (!allowedSet.has(key)) {\n      throw new Error(\`[metakit/targetTable] Table.add: unknown key "\${key}"\`)\n    }`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'targetTableBuilder skips runtime missing-key check on seal',
    edits: [
      {
        file: '../src/targetTableBuilder.ts',
        find: `    if (missing.length > 0) {\n      missing.sort(byCodeUnits)\n      throw new Error(\`[metakit/targetTable] Table.seal: missing keys: \${missing.join(', ')}\`)\n    }`,
        replace: ``,
      },
    ],
    tests,
  },
]
