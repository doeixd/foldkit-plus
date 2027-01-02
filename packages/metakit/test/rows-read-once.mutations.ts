/**
 * Each way a partial reader would read a row a second time, or hand an implementation the plain
 * record of an instance it was read from.
 */
const rows = ['packages/metakit/test/rows-read-once.test.ts']
const instance = ['packages/metakit/test/foreign-instance.test.ts']

export default [
  {
    name: 'an operator is given the converted list a place holds',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'onSome: held => applyCallOp(op, [held, ...values.slice(1)], args, reads)',
        replace: 'onSome: () => applyCallOp(op, values, args, reads)',
      },
    ],
    tests: rows,
  },
  {
    name: 'a fold is given the converted list a place holds',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: 'const sourceValue = Option.orElse(stored, () => found)',
        replace: 'const sourceValue = isRefusedForRow ? stored : found',
      },
    ],
    tests: rows,
  },
  {
    name: 'no row is known as one a term made',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'else computed.add(rows.binder)',
        replace: 'else computed.delete(rows.binder)',
      },
    ],
    tests: rows,
  },
  {
    name: 'a list of a made row is taken for one a place holds',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'readsMade(source, reads) ? Option.none() : lookupHeld(partial, source, reads)',
        replace: 'lookupHeld(partial, source, reads)',
      },
    ],
    tests: [...rows, 'packages/metakit/test/set-row-option.test.ts'],
  },
  {
    name: 'a filtered list is taken for one a term made',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'Option.filter(evaluated(source, partial, foreign, reads), isReading)',
        replace: 'Option.none()',
      },
    ],
    tests: ['packages/metakit/test/residual-row-reads.test.ts'],
  },
  {
    name: 'evaluation hands over the record of an instance',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'if (Node.isForeign(op)) return argumentOf(op, i, value)',
        replace: 'if (Node.isForeign(op)) return openedWhole(value)',
      },
    ],
    tests: instance,
  },
  {
    name: 'a judge hands over the record of an instance',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: 'ofArgs || isInstance',
        replace: 'ofArgs',
      },
    ],
    tests: instance,
  },
  {
    name: 'a residual hands over the record of an instance',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'ofArgs || asksHeld(op, index)',
        replace: 'ofArgs',
      },
    ],
    tests: instance,
  },
  {
    name: 'a prepared rule hands over the record of an instance',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'args.some((_, index) => asksHeld(op, index))',
        replace: 'args.length < 0',
      },
    ],
    tests: instance,
  },
  {
    name: 'a fold left open keeps its source as a value where its body asks for an instance',
    edits: [
      {
        file: '../src/ops/waits.ts',
        find: 'asksHeld(at.op, index)',
        replace: 'index < 0',
      },
    ],
    tests: instance,
  },
  {
    name: 'evaluation reads the rows of a made row again',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: '!byPath || rowsOpened(over, source, reads)',
        replace: '!byPath',
      },
    ],
    tests: rows,
  },
  {
    name: 'a row taken of a filtered list is the record of an instance',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: "(op.id === 'arr.at' && operand === 0) ||",
        replace: '',
      },
    ],
    tests: instance,
  },
  {
    name: 'a read an outer fold binds is taken for one inside the argument',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'bound !== undefined && inside.has(bound)',
        replace: 'bound !== undefined',
      },
    ],
    tests: instance,
  },
  {
    name: 'a value held as nothing in two forms is handed over as one of them',
    edits: [
      {
        file: '../src/ops/foreignArgument.ts',
        find: "given.value === 'unknown' || some(given.inside, holdsNullTwoWays)",
        replace: "given.value === 'unknown'",
      },
    ],
    tests: instance,
  },
  {
    name: 'a part whose Schema says nothing is handed over as a term reads it',
    edits: [
      {
        file: '../src/ops/foreignArgument.ts',
        find: `? undefined
        : given.inside`,
        replace: `? given.value === 'unknown' ? [] : undefined
        : given.inside`,
      },
    ],
    tests: instance,
  },
]
