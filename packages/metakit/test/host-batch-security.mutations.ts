/**
 * Security & correctness invariants for hostBatch, hostWire, hostLaw, and
 * targetTableBuilder, broken in turn:
 * `pnpm mutate packages/metakit/test/host-batch-security.mutations.ts`.
 */
const tests = ['packages/metakit/test/host-batch-security.test.ts']

export default [
  {
    name: 'decodeBounded skips whole-message boundBatchJson pre-check',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: `  const err = boundBatchJson(raw, resolved)\n  if (err !== undefined) return Effect.fail(new HostTransportError({ detail: err }))`,
        replace: `  void boundBatchJson`,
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
        find: `    const right = Array.from(b)\n    const matched = new Array<boolean>(right.length).fill(false)\n    for (const item of a) {\n      const idx = right.findIndex((cand, i) => !matched[i] && wireValuesEqual(item, cand))\n      if (idx === -1) return false\n      matched[idx] = true\n    }\n    return true`,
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
        find: `  if (typeof value === 'bigint') {\n    const digits = value.toString()\n    const strErr = checkString(budget, digits, 'BigInt digits')\n    return strErr !== undefined ? fail(strErr) : ok({ _id: WIRE_BIG_INT_ID, value: digits })\n  }`,
        replace: ``,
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
