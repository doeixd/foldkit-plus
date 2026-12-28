/**
 * Mutations for record equality refusal (`refusedForEquality`) and recursive
 * lone-surrogate normalization (`textIdentity`) in `packages/metakit/src/nodeText.ts`.
 * `pnpm mutate packages/metakit/test/record-equality-refusal.mutations.ts`.
 */
const test = 'packages/metakit/test/record-equality-refusal.test.ts'

export default [
  {
    name: 'refusedForEquality does not inspect plain objects',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (isComparedRecord(value)) {\n    if (member !== undefined && Object.getOwnPropertySymbols(value).length > 0) member.held = true\n    for (const key of comparisonKeys(value)) {\n      const refused = refusedForEqualityInner(at, value[key], seen, finite, apart, open, member)',
        replace:
          '  if (false && isComparedRecord(value)) {\n    if (member !== undefined && Object.getOwnPropertySymbols(value).length > 0) member.held = true\n    for (const key of comparisonKeys(value)) {\n      const refused = refusedForEqualityInner(at, value[key], seen, finite, apart, open, member)',
      },
    ],
    tests: [test],
  },
  {
    name: 'refusedForEquality drops seen guard on plain objects and arrays',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '    if (seen.has(value)) return undefined\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'textIdentity does not normalize plain objects',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (isPlainObject(value)) {\n    walk.memo.set(value, value)\n    let out: Record<string, unknown> | undefined\n',
        replace:
          '  if (false && isPlainObject(value)) {\n    walk.memo.set(value, value)\n    let out: Record<string, unknown> | undefined\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'textIdentity does not normalize arrays',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (list !== undefined) {\n    walk.memo.set(value, value)\n',
        replace: '  if (false && list !== undefined) {\n    walk.memo.set(value, value)\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'textIdentity keeps the provisional entry after visiting a plain object',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '    const result = out ?? value\n    walk.memo.set(value, result)\n    return result\n  }\n  return value\n}\n',
        replace: '    return out ?? value\n  }\n  return value\n}\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'textIdentity drops null-prototype preservation',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: 'Object.getPrototypeOf(value) === null ? Object.create(null) : {}',
        replace: '{}',
      },
    ],
    tests: [test],
  },
]
