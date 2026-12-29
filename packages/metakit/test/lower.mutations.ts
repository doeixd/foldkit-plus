/**
 * W12 item 13, a definition lowered to plain code, broken in turn:
 * `pnpm mutate packages/metakit/test/lower.mutations.ts`.
 */
const tests = ['packages/metakit/test/lower.test.ts']
const base = '../src/loweredBase.ts'
const ops = '../src/loweredOps.ts'
const rows = '../src/loweredRows.ts'
const hold = '../src/loweredHold.ts'
const step = '../src/loweredStep.ts'
const check = '../src/compileCheck.ts'
const js = '../src/compileJs.ts'
const lower = '../src/compileLower.ts'
const node = '../src/compileNode.ts'
const compileRows = '../src/compileRows.ts'
const table = '../src/keyedTable.ts'
const scope = '../src/compileScope.ts'

export default [
  // Each: the printer then sends a keyed list's plan to `hold`, which holds no table.
  {
    name: 'a plan whose keyed list sits in a field is read as holding none',
    edits: [
      {
        file: scope,
        find: 'Option.all({ fields: members(plan.fields), rest: optional(plan.rest) })',
        replace: 'Option.all({ fields: Option.some(plan.fields), rest: optional(plan.rest) })',
      },
    ],
    tests,
  },
  {
    name: 'a plan whose keyed list is a record value is read as holding none',
    edits: [
      {
        file: scope,
        find: 'Option.all({ fields: members(plan.fields), rest: optional(plan.rest) })',
        replace: 'Option.all({ fields: members(plan.fields), rest: Option.some(plan.rest) })',
      },
    ],
    tests,
  },
  {
    name: 'a plan whose keyed list sits inside an Option or an absence is read as holding none',
    edits: [
      {
        file: scope,
        find: 'return Option.map(optional(plan.inner), inner => ({ ...plan, inner }))',
        replace: 'return Option.some(plan)',
      },
    ],
    tests,
  },
  {
    name: 'a plan whose keyed list sits in a variant is read as holding none',
    edits: [
      {
        file: scope,
        find: 'return Option.map(members(plan.members), each => ({ ...plan, members: each }))',
        replace: 'return Option.some(plan)',
      },
    ],
    tests,
  },
  {
    name: 'a read keeps -0',
    edits: [
      {
        file: base,
        find: '  if (value === 0) return 0\n  if (typeof value',
        replace: '  if (typeof value',
      },
    ],
    tests,
  },
  {
    name: 'an integer result past the safe range is not refused',
    edits: [
      {
        file: ops,
        find: 'if (isInteger(result) && !isSafeInteger(result))',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'and/or do not let a decided operand win over null',
    edits: [{ file: ops, find: 'if (includes(args, decided)) return decided', replace: '' }],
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
        file: '../src/keyedTable.ts',
        find: 'if (ordOf(table, key) !== undefined) return reject(duplicate(table.keyField, key))',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a list written over a keyed one is not checked for two rows of one key',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: 'const keys = keysOfRows(field, held, keyOf, reject)',
        replace: 'const keys = held.map(keyOf)',
      },
    ],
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
        file: '../src/loweredStep.ts',
        find: 'if (held !== undefined && !matchesTag(held.tag, value))',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'an integer input check takes any finite number',
    edits: [
      {
        file: '../src/compileCheck.ts',
        find: "Int: () => J.invoke(use(unit, 'isSafeInteger'), [value]),",
        replace: "Int: () => J.invoke(use(unit, 'isFiniteNumber'), [value]),",
      },
    ],
    tests,
  },
  {
    name: 'an emitted record ignores its condition',
    edits: [
      {
        file: '../src/compileEmit.ts',
        find: "onSome: when => [J.when(J.binary('===', lower(at, when), J.value(true)), body)],",
        replace: 'onSome: () => body,',
      },
    ],
    tests,
  },
  {
    name: 'a write that changed the state is not reported',
    edits: [
      {
        file: '../src/compileLower.ts',
        find: "J.run(J.invoke(use(unit, 'push'), [J.name('writes'), target])),",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a patch of a keyed list keeps the row it replaced',
    edits: [
      {
        file: compileRows,
        find: "J.member(J.name(result), '0')",
        replace: "J.member(J.name(one), '0')",
      },
    ],
    tests,
  },
  {
    name: 'a pinned fold reads every row instead',
    edits: [
      {
        file: compileRows,
        find: 'if (Option.isNone(pin) || Option.exists(declared, field => field !== pin.value.field))\n    return J.sequence([read, scan])',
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
        find: '    key === was\n      ? from.index\n',
        replace: '    key === key\n      ? from.index\n',
      },
    ],
    tests,
  },
  {
    name: 'an append takes the order key of the last row',
    edits: [
      {
        file: table,
        find: 'ordsOf(node)[node.size - 1]! + 1',
        replace: 'ordsOf(node)[node.size - 1]!',
      },
    ],
    tests,
  },
  {
    name: 'the index counts one slot too many below a key',
    edits: [
      {
        file: '../src/keyedIndex.ts',
        find: '0x01010101) >>> 24) | 0',
        replace: '0x01010101) >>> 24) + 1',
      },
    ],
    tests,
  },
  {
    name: 'a write changes the table it was given in place',
    edits: [
      {
        file: '../src/keyedTree.ts',
        find: '  const kids = copied(kidsOf(tree))\n  kids[at] = updated(',
        replace: '  const kids = kidsOf(tree) as Array<Tree>\n  kids[at] = updated(',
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
    // Both helper names now read tables. Pass the table itself straight to the loop.
    edits: [
      {
        file: compileRows,
        find: "J.invoke(use(unit, keyed ? 'keyedRows' : 'rows'), [J.value(id), J.name(list)])",
        replace: "keyed ? J.name(list) : J.invoke(use(unit, 'rows'), [J.value(id), J.name(list)])",
      },
    ],
    tests,
  },
  // The reader review of 2026-12-05 (H1 to H3, M1, L1).
  {
    name: 'a write of the whole state reads a key before its first segment',
    edits: [
      {
        file: '../src/loweredStep.ts',
        find: "  if (target.length === 0) {\n    if (value === ABSENT) throw new Blocked(target, 'cannot be deleted: write the whole value')\n    // cast: the whole state written is the state the transition's writes give\n    return same(state, value) ? state : (value as State)\n  }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a written value holds its keyed lists as arrays',
    edits: [
      {
        file: lower,
        find: '        const printed = printableHoldPlan(holdPlan, refuser(atScope, write.value.node), leaf)',
        replace:
          "        const printed: import('./lowered.js').Plan = { _tag: 'Fields', fields: [] }",
      },
    ],
    tests,
  },
  {
    name: 'the hold leaves the fields of a record written whole',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: '        const kept = holdAt(\n          phase,\n          keyed,\n          effect,\n          record[field],\n          entry[1],\n          fieldBefore(prevRec, field),\n          state,\n        )',
        replace: '        const kept = record[field]',
      },
    ],
    tests,
  },
  {
    name: 'the hold leaves the fields of a variant',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'return holdAt(phase, keyed, effect, value, member[1], samePrev, state)',
        replace: 'return value',
      },
    ],
    tests,
  },
  {
    name: 'a fold or an append through a union field reads an array',
    edits: [
      {
        file: '../src/passes/heldAsts.ts',
        find: "  if (found.some(decl => decl.structured !== undefined)) {\n    return refuse('a union mixing a structured keyed list with another list')\n  }\n  return MAYBE_KEYED",
        replace:
          "  if (found.some(decl => decl.structured !== undefined)) {\n    return refuse('a union mixing a structured keyed list with another list')\n  }\n  return NONE_KEYED",
      },
    ],
    tests,
    survives:
      'a path whose Schema says none falls through to scope.mayBeKeyed, which answers maybe for the same union field, and no other caller classifies a list by its Schema alone: the answer is the same either way',
  },
  {
    name: 'an operator lowers a list a union field may hold keyed as a value',
    edits: [
      {
        file: node,
        find: "if (args.some(arg => keyedSourceOf(scope, arg).kind !== 'none'))",
        replace: "if (args.some(arg => keyedSourceOf(scope, arg).kind === 'declared'))",
      },
    ],
    tests,
  },
  {
    name: 'a fold that writes a keyed table gives an array',
    edits: [
      {
        file: '../src/loweredEdit.ts',
        find: 'pageEdit(reader, () => foldedRows(reader, list, rows))',
        replace: 'rows',
      },
    ],
    tests,
  },
  {
    name: 'in-process executeModule drops short-circuit on &&',
    edits: [
      {
        file: js,
        find: "      if (op === '&&') {\n        const l = evalJs(left, frame)\n        return l ? evalJs(right, frame) : l\n      }",
        replace:
          "      if (op === '&&') {\n        const l = evalJs(left, frame)\n        const r = evalJs(right, frame)\n        return l && r\n      }",
      },
    ],
    tests,
  },
  {
    name: 'an input list check passes over holes',
    edits: [
      {
        file: base,
        find: 'for (let index = 0; index < list.length; index++) if (!test(list[index])) return false\n  return true',
        replace: 'return list.every(element => test(element))',
      },
    ],
    tests,
  },
  {
    name: 'a Match refusal names the subject before text is made well formed',
    edits: [
      {
        // The given subject has already passed through read when Match compares it.
        file: base,
        find: "if (typeof value === 'string') return wellFormed(value)",
        replace: "if (typeof value === 'string') return value",
      },
    ],
    tests,
  },
  {
    name: 'a compiled machine finds an arm by its tag unread as text',
    edits: [
      {
        file: '../src/loweredStep.ts',
        find: "typeof held !== 'string' && typeof held !== 'number'",
        replace: "typeof held !== 'string'",
      },
    ],
    tests,
  },
  {
    name: 'an operator lowers a keyed list operand as a value',
    edits: [
      {
        file: node,
        find: "if (args.some(arg => keyedSourceOf(scope, arg).kind !== 'none'))\n    return refuse(scope, `${op.id} of a keyed list`, call)",
        replace: '',
      },
    ],
    tests,
  },
]
