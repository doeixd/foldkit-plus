/**
 * W12 item 13, a definition lowered to plain code, broken in turn:
 * `pnpm mutate packages/metakit/test/lower.mutations.ts`.
 */
const tests = ['packages/metakit/test/lower.test.ts']
const base = '../src/loweredBase.ts'
const ops = '../src/loweredOps.ts'
const rows = '../src/loweredRows.ts'
const step = '../src/loweredStep.ts'
const check = '../src/compileCheck.ts'
const lower = '../src/compileLower.ts'
const node = '../src/compileNode.ts'
const table = '../src/keyedTable.ts'

export default [
  {
    name: 'a read keeps -0',
    edits: [
      {
        file: base,
        find: 'value === undefined ? null : value === 0 ? 0 : value',
        replace: 'value === undefined ? null : value',
      },
    ],
    tests,
  },
  {
    name: 'an integer result past the safe range is not refused',
    edits: [
      {
        file: ops,
        find: 'if (Number.isInteger(result) && !Number.isSafeInteger(result))',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'and/or do not let a decided operand win over null',
    edits: [{ file: ops, find: 'if (args.includes(decided)) return decided', replace: '' }],
    tests,
  },
  {
    name: 'any is refused by a refusal on a row before one that passes',
    edits: [{ file: rows, find: 'refused ??= refusalOf(error)', replace: 'throw error' }],
    tests,
  },
  {
    name: 'an append to a keyed list takes a key a row holds',
    edits: [
      {
        file: rows,
        find: 'if (ordOf(list, key) !== undefined) throw duplicate(list.keyField, key)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a list written over a keyed one is not checked for two rows of one key',
    edits: [{ file: rows, find: 'if (seen.has(key)) throw duplicate(field, key)', replace: '' }],
    tests,
  },
  {
    name: 'a write under a parent holding no value invents one',
    edits: [
      {
        file: step,
        find: 'if (current === null || current === undefined)\n',
        replace: 'if (false)\n',
      },
    ],
    tests,
  },
  {
    name: 'a union tag written alone changes the variant',
    edits: [
      {
        file: step,
        find: 'if (held !== undefined && !Object.is(held.tag, value))',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'an integer input check takes any finite number',
    edits: [
      {
        file: check,
        find: "Int: () => J.invoke(J.member(J.name('Number'), 'isSafeInteger'), [value]),",
        replace: "Int: () => J.invoke(J.member(J.name('Number'), 'isFinite'), [value]),",
      },
    ],
    tests,
  },
  {
    name: 'an emitted record ignores its condition',
    edits: [
      {
        file: lower,
        find: "onSome: when => J.when(J.binary('===', lower(at, when), J.value(true)), [push]),",
        replace: 'onSome: () => push,',
      },
    ],
    tests,
  },
  {
    name: 'a write that changed the state is not reported',
    edits: [
      {
        file: lower,
        find: "J.run(J.invoke(J.member(J.name('writes'), 'push'), [target])),",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a patch of a keyed list keeps the row it replaced',
    edits: [
      {
        file: node,
        find: "J.member(J.name(result), '0'),",
        replace: "J.member(J.name(one), '0'),",
      },
    ],
    tests,
  },
  {
    name: 'a pinned fold reads every row instead',
    edits: [
      {
        file: node,
        find: 'if (Option.isNone(pin) || pin.value.field !== keyed.value) return J.sequence([read, scan])',
        replace: 'return J.sequence([read, scan])',
      },
    ],
    tests,
    survives:
      'equivalent on a list held by its key: every other row holds a valid key unequal to the pinned one, so its test is false without refusing; the pin is what makes the step read one row, which keyed-step-time and the each-reads test measure',
  },
  // The keyed table a page holds a keyed list in (`keyedTable.ts`).
  {
    name: 'a replacement under another key leaves the index at the old key',
    edits: [
      {
        file: table,
        find: '  key === was\n    ? table.index\n',
        replace: '  key === key\n    ? table.index\n',
      },
    ],
    tests,
  },
  {
    name: 'an append takes the order key of the last row',
    edits: [
      {
        file: table,
        find: 'node.ords[node.size - 1]! + 1',
        replace: 'node.ords[node.size - 1]!',
      },
    ],
    tests,
  },
  {
    name: 'the index counts one slot too many below a key',
    edits: [{ file: table, find: '0x01010101) >>> 24) | 0', replace: '0x01010101) >>> 24) + 1' }],
    tests,
  },
  {
    name: 'a write changes the table it was given in place',
    edits: [
      {
        file: table,
        find: '  const kids = tree.kids.slice()\n  kids[at] = updated(',
        replace: '  const kids = tree.kids as Array<Tree>\n  kids[at] = updated(',
      },
    ],
    tests,
  },
  {
    name: 'a pinned fold finds no row',
    edits: [
      {
        file: rows,
        find: 'return ord === undefined ? [] : [rowAt(list, ord)]',
        replace: 'return []',
      },
    ],
    tests,
  },
  {
    name: 'a fold over a keyed list reads it as an array',
    edits: [{ file: node, find: "Option.isSome(keyed) ? 'keyedRows' : 'rows'", replace: "'rows'" }],
    tests,
  },
  {
    name: 'an operator lowers a keyed list operand as a value',
    edits: [
      {
        file: node,
        find: 'if (args.some(keyedValued)) return refuse(scope, `${op.id} of a keyed list`)',
        replace: '',
      },
    ],
    tests,
  },
]
