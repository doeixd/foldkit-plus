/**
 * Mutations for a tuple's position as one term (row 228): `Arr.at` building
 * the position's path, how it prints, SQL's element read of it, the read of
 * it after a list write, and the solver's reading of a tuple and a write into
 * one position by position:
 * `pnpm mutate packages/metakit/test/tuple-position.mutations.ts`.
 */
const tests = ['packages/metakit/test/tuple-position.test.ts']
const shown = [
  'packages/metakit/test/tuple-position.test.ts',
  'packages/metakit/test/for-show.test.ts',
]
const proved = ['packages/metakit/test/prove-tuple-write.test.ts']

export default [
  {
    name: 'Arr.at builds an element read over a tuple path at a literal index',
    edits: [
      {
        file: '../src/ops/arrIndex.ts',
        find: "    if (isPath(list) && Node.$is('Lit')(indexNode) && typeof indexNode.value === 'number') {",
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a position prints as a field',
    edits: [
      {
        file: '../src/exprShow.ts',
        find: '(isPosition(each) ? each : undefined)',
        replace: 'undefined',
      },
    ],
    tests: shown,
  },
  {
    name: 'For prints a position read at each index as its expansion',
    edits: [
      {
        file: '../src/forOrigin.ts',
        find: '    const varies = varyingSegment(instances)',
        replace:
          '    const varies = Option.none<{ readonly read: PathNode; readonly at: number }>()',
      },
    ],
    tests: shown,
  },
  {
    name: 'For names a position by the key where the each would do',
    edits: [
      {
        file: '../src/forOrigin.ts',
        find: '        const found = bindings.find(([, value]) => position(value))',
        replace: '        const found = bindings.slice(1).find(([, value]) => position(value))',
      },
    ],
    tests: shown,
  },
  {
    name: 'SQL refuses a position path',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: '          return at === rel.length - 1 && at > 0 && Option.contains(lists[at]!, true)',
        replace: '          return false',
      },
    ],
    tests,
  },
  {
    name: 'SQL reads a field named by a number as a position',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'Path.isPosition(segment) ? listAt(read, rowPrefix.length + j) : Option.some(false),',
        replace: 'Path.isPosition(segment) ? Option.some(true) : Option.some(false),',
      },
    ],
    tests,
  },
  {
    name: 'SQL reads a number the Schema does not place as a field',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: '        const at = lists.findIndex(list => !Option.contains(list, false))',
        replace: '        const at = lists.findIndex(list => Option.contains(list, true))',
      },
    ],
    tests,
  },
  {
    name: 'SQL reads a position inside a position',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: '          return at === rel.length - 1 && at > 0 && Option.contains(lists[at]!, true)',
        replace: '          return at > 0 && Option.contains(lists[at]!, true)',
      },
    ],
    tests,
  },
  {
    name: 'a position after a list write is not followed',
    edits: [
      {
        file: '../src/abstract/afterWrites.ts',
        find: '            LIST_WRITES.has(call.op.id)',
        replace: '            false',
      },
    ],
    tests,
  },
  {
    name: 'a read inside an element after a list write is followed as the element',
    edits: [
      {
        file: '../src/abstract/afterWrites.ts',
        find: '            under.length === 0 &&',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the solver takes a write at an index that may name no position',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: '  return heldPlain && inRange && cannotRefuse(at) && cannotRefuse(value)',
        replace: '  return heldPlain && cannotRefuse(at) && cannotRefuse(value)',
      },
    ],
    tests: proved,
  },
  {
    name: 'the solver takes a write whose value may refuse',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: '  return heldPlain && inRange && cannotRefuse(at) && cannotRefuse(value)',
        replace: '  return heldPlain && inRange && cannotRefuse(at)',
      },
    ],
    tests: proved,
  },
  {
    name: 'the solver takes a write into a board that may be null',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: '  if (Option.isNone(tuple) || tuple.value.info.flags.length > 0) return Option.none()',
        replace: '  if (Option.isNone(tuple)) return Option.none()',
      },
    ],
    tests: proved,
  },
  {
    name: 'the solver reads a fractional index as an integer one',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: '      : !isAlwaysInteger(index)',
        replace: '      : false',
      },
    ],
    tests: proved,
  },
  {
    name: 'the solver reads a literal index past the positions',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: "      return typeof at === 'number' && at >= 0 && at < length",
        replace: "      return typeof at === 'number' && at >= 0",
      },
    ],
    tests: proved,
  },
  {
    name: 'the solver reads the written value at every index',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: '      Node.If({ cond: Node.Call({ op: isOp, args: [index, at] }), then: value, otherwise: kept }),',
        replace: '      value,',
      },
    ],
    tests: proved,
  },
  {
    name: 'a fold over a list one of two writes leaves is not read',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: "  if (Node.$is('If')(list)) {",
        replace: '  if (false) {',
      },
    ],
    tests: proved,
  },
  {
    name: 'a fold over a write reads the board before it',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: '          then: value,\n          otherwise: positionRead(base, index),',
        replace:
          '          then: positionRead(base, index),\n          otherwise: positionRead(base, index),',
      },
    ],
    tests: proved,
  },
  {
    name: 'a written value must fit every position, whichever the index names',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '            elementFits(position, element, shape).map(goal => call(orOp, call(notOp, names), goal)),',
        replace: '            elementFits(position, element, shape),',
      },
    ],
    tests: proved,
  },
  {
    name: 'a write one arm makes is asked where the other arm is taken',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '        call(orOp, call(notOp, call(isOp, cond, lit(false))), goal),',
        replace: '        call(orOp, call(notOp, call(isOp, cond, lit(true))), goal),',
      },
    ],
    tests: proved,
  },
  {
    name: 'a tuple of literal text may hold a NUL',
    edits: [
      {
        file: '../src/prove/text.ts',
        find: '        if (info?.positions !== undefined) {',
        replace: '        if (false) {',
      },
    ],
    tests: proved,
  },
]
