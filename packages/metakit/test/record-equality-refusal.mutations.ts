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
        find: '  if (isPlainObject(value)) {\n    if (seen.has(value)) return undefined\n',
        replace:
          '  if (false && isPlainObject(value)) {\n    if (seen.has(value)) return undefined\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'refusedForEquality drops seen guard on plain objects',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (isPlainObject(value)) {\n    if (seen.has(value)) return undefined\n    seen.add(value)\n',
        replace: '  if (isPlainObject(value)) {\n    seen.add(value)\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'refusedForEquality drops seen guard on arrays',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (Array.isArray(value)) {\n    if (seen.has(value)) return undefined\n    seen.add(value)\n',
        replace: '  if (Array.isArray(value)) {\n    seen.add(value)\n',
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
        find: '  if (Array.isArray(value)) {\n    seen.add(value)\n    let out: Array<unknown> | undefined\n',
        replace:
          '  if (false && Array.isArray(value)) {\n    seen.add(value)\n    let out: Array<unknown> | undefined\n',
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
