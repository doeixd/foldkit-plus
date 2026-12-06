/**
 * Zero-Effect observed-write fold (`loweredObserved.ts`) and scalar replay in
 * `transitionObserve.ts`, broken in turn:
 * `pnpm mutate packages/metakit/test/lowered-observed.mutations.ts`.
 */
const tests = ['packages/metakit/test/lowered-observed.test.ts']
const observed = '../src/loweredObserved.ts'
const interp = '../src/transitionObserve.ts'

export default [
  {
    name: 'hold leaves a scalar keyed array as a plain array',
    edits: [
      {
        file: observed,
        find: "    case 'Keyed':\n      return Array.isArray(value) ? keyedScalar(plan.field, value) : value",
        replace: "    case 'Keyed':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'hold leaves a structured keyed array as a plain array',
    edits: [
      {
        file: observed,
        find: "    case 'KeyedStructured':\n      return Array.isArray(value) ? keyedStructured(plan.selector, value) : value",
        replace: "    case 'KeyedStructured':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'canonicalKey does not sort struct key fields',
    edits: [
      {
        file: observed,
        find: 'const keys = Object.keys(record).sort(byCodeUnits)',
        replace: 'const keys = Object.keys(record)',
      },
    ],
    tests,
  },
  {
    name: 'canonicalKey admits NUL and lone surrogates in structured keys',
    edits: [
      {
        file: observed,
        find: "if (value.includes('\\u0000') || LONE_SURROGATE.test(value)) return undefined",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'planAt resolves Variants against the old state instead of returning the Variants node at path end',
    edits: [
      {
        file: observed,
        find: '  if (index === path.length) return plan',
        replace: "  if (index === path.length && plan._tag !== 'Variants') return plan",
      },
    ],
    tests,
  },
  {
    name: 'applyObserved forgets to rebuild a JSON array written over an existing KeyedTable without a plan',
    edits: [
      {
        file: observed,
        find: 'if (isTable(prior) && Array.isArray(nextValue)) nextValue = rebuildTable(prior, nextValue)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'keyed-insert always appends instead of inserting at write.index',
    edits: [
      {
        file: observed,
        find: 'const to = Math.max(0, Math.min(list.size, write.index))',
        replace: 'const to = list.size',
      },
    ],
    tests,
  },
  {
    name: 'keyed-insert accepts a row whose key does not match write.key',
    edits: [
      {
        file: observed,
        find: "if (!Object.is(rowKey, key))\n      throw new Error('[metakit] applyObserved: the inserted row has a different key')",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'keyed-remove silently succeeds when the row is absent',
    edits: [
      {
        file: observed,
        find: "if (ord === undefined) throw new Error('[metakit] applyObserved: the removed row is absent')",
        replace: 'if (ord === undefined) return list',
      },
    ],
    tests,
  },
  {
    name: 'keyed-field forgets to refuse a duplicate key on rename',
    edits: [
      {
        file: observed,
        find: 'if (nextKey !== key && ordOf(list, nextKey) !== undefined)\n      throw new Error(`[metakit] applyObserved: ${where} refused`)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved skips moving a scalar keyed-insert to write.index',
    edits: [
      {
        file: interp,
        find: 'return next.move(heldKey.value, write.index)',
        replace: 'return next',
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved leaves a JSON-parsed membership array as a plain array over a HeldList',
    edits: [
      {
        file: interp,
        find: 'isHeldList(prior) && Array.isArray(write.value) ? prior.rebuild(write.value) : write.value',
        replace: 'write.value',
      },
    ],
    tests,
  },
]
