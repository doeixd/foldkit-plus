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
        find: '  if (isPlainObject(value)) {\n    for (const key of Object.keys(value)) {\n      const refused = refusedForEqualityInner(at, value[key], seen, finite)',
        replace:
          '  if (false && isPlainObject(value)) {\n    for (const key of Object.keys(value)) {\n      const refused = refusedForEqualityInner(at, value[key], seen, finite)',
      },
    ],
    tests: [test],
  },
  {
    name: 'refusedForEquality drops seen guard on plain objects and arrays',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: "  if (value === null || typeof value !== 'object' || seen.has(value)) return undefined\n  seen.add(value)",
        replace:
          "  if (value === null || typeof value !== 'object') return undefined\n  seen.add(value)",
      },
    ],
    tests: [test],
  },
  {
    name: 'textIdentity does not normalize plain objects',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (isPlainObject(value)) {\n    seen.add(value)\n    let out: Record<string, unknown> | undefined\n',
        replace:
          '  if (false && isPlainObject(value)) {\n    seen.add(value)\n    let out: Record<string, unknown> | undefined\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'textIdentity does not normalize arrays',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (list !== undefined) {\n    seen.add(value)\n',
        replace: '  if (false && list !== undefined) {\n    seen.add(value)\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'textIdentity does not release seen or memoize after visiting a plain object',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '    seen.delete(value)\n    const result = out ?? value\n    memo.set(value, result)\n    return result\n  }\n  return value\n}\n',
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
