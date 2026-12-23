/**
 * Zero-Effect observed-write fold (`loweredObserved.ts`) and scalar replay in
 * `transitionObserve.ts`, broken in turn:
 * `pnpm mutate packages/metakit/test/lowered-observed.mutations.ts`.
 */
const tests = ['packages/metakit/test/lowered-observed.test.ts']
const observed = '../src/loweredObserved.ts'
const table = '../src/loweredObservedTable.ts'
const interp = '../src/transitionObserveReplay.ts'
const schema = '../src/transitionObserveSchema.ts'

export default [
  {
    name: 'a page puts the members of a written set in another order than the one written',
    edits: [
      {
        file: observed,
        find: 'return new Set(nextValue)',
        replace: 'return new Set([...nextValue].reverse())',
      },
    ],
    tests,
  },
  {
    name: 'hold leaves a scalar keyed array as a plain array',
    edits: [
      {
        file: table,
        find: "    case 'Keyed':\n      return holdKeyed(value, plan.row, plan.fallbackOnIllTyped, rows =>\n        keyedScalar(plan.field, rows),\n      )",
        replace: "    case 'Keyed':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'hold leaves a structured keyed array as a plain array',
    edits: [
      {
        file: table,
        find: "    case 'KeyedStructured':\n      return holdKeyed(value, plan.row, plan.fallbackOnIllTyped, rows =>\n        keyedStructured(plan.selector, rows),\n      )",
        replace: "    case 'KeyedStructured':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'canonicalKey does not sort struct key fields',
    edits: [
      {
        file: '../src/keyRow.ts',
        find: 'const keys = sorted(ownNames(record))',
        replace: 'const keys = ownNames(record)',
      },
    ],
    tests,
  },
  {
    name: 'canonicalKey admits NUL and lone surrogates in structured keys',
    edits: [
      {
        file: table,
        find: "if (typeof value === 'string') return !(hasNul(value) || holdsLoneSurrogate(value))",
        replace: "if (typeof value === 'string') return true",
      },
    ],
    tests,
  },
  {
    name: 'planAt resolves Variants against the old state instead of returning the Variants node at path end',
    edits: [
      {
        file: table,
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
        find: '  if (isTable(prior) && Array.isArray(nextValue)) {\n    return rebuildTable(prior, rebuildTableRows(prior, nextValue))\n  }',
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
        find: 'return next.move(heldKey.value, inserted.index)',
        replace: 'return next',
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved leaves a JSON-parsed membership array as a plain array over a HeldList',
    edits: [
      {
        file: schema,
        find: '    if (isHeldList(prior) && Array.isArray(next)) {\n      const rebuilt = prior.rebuild(rebuildHeldListRows(prior, next, depth, ancestors))\n      if (isRefusal(rebuilt)) throw rebuilt\n      return rebuilt\n    }',
        replace: '',
      },
    ],
    tests,
  },
]
