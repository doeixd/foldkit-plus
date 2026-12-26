/**
 * Mutations for `Opt` (`packages/metakit/src/ops/opt.ts`): every semantic branch
 * of `isNone`, `isSome`, `getOrElse`, `map`, `match`, and `filter` must be killed
 * by `opt.test.ts`.
 */
const tests = ['packages/metakit/test/opt.test.ts']

export default [
  {
    name: 'isNone inverted to isSome',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: 'export const isNone = <E>(value: AnyInput<E>): Expr<E, boolean> => call(isNullOp, [value])',
        replace:
          'export const isNone = <E>(value: AnyInput<E>): Expr<E, boolean> => Bool.not(call(isNullOp, [value]))',
      },
    ],
    tests,
  },
  {
    name: 'isSome drops negation',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: 'export const isSome = <E>(value: AnyInput<E>): Expr<E, boolean> => Bool.not(isNone(value))',
        replace: 'export const isSome = <E>(value: AnyInput<E>): Expr<E, boolean> => isNone(value)',
      },
    ],
    tests,
  },
  {
    name: 'getOrElse ignores fallback',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: 'call(coalesceOp, [value, fallback])',
        replace: 'call(coalesceOp, [value, value])',
      },
    ],
    tests,
  },
  {
    name: 'map skips isSome guard and applies f directly',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '    return wrapOver(\n      Node.If({\n        cond: isSome(present).node,\n        then: toNode(body),\n        otherwise: nullLit,\n      }),\n      [present, body],\n    )',
        replace: '    return wrapOver(toNode(body), [present, body])',
      },
    ],
    tests,
  },
  {
    name: 'map swaps then and otherwise branches',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '        cond: isSome(present).node,\n        then: toNode(body),\n        otherwise: nullLit,',
        replace:
          '        cond: isSome(present).node,\n        then: nullLit,\n        otherwise: toNode(body),',
      },
    ],
    tests,
  },
  {
    name: 'match swaps onSome and onNone branches',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '        cond: isSome(present).node,\n        then: toNode(onSome),\n        otherwise: toNode(onNone),',
        replace:
          '        cond: isSome(present).node,\n        then: toNode(onNone),\n        otherwise: toNode(onSome),',
      },
    ],
    tests,
  },
  {
    name: 'filter drops outer isSome guard',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '      Node.If({\n        cond: isSome(present).node,\n        then: Node.If({\n          cond: toNode(test),\n          then: valueNode,\n          otherwise: nullLit,\n        }),\n        otherwise: nullLit,\n      }),',
        replace:
          '      Node.If({\n        cond: toNode(test),\n        then: valueNode,\n        otherwise: nullLit,\n      }),',
      },
    ],
    tests,
  },
  {
    name: 'filter ignores predicate and always keeps present value',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '        then: Node.If({\n          cond: toNode(test),\n          then: valueNode,\n          otherwise: nullLit,\n        }),',
        replace: '        then: valueNode,',
      },
    ],
    tests,
  },
  {
    name: 'filter inverts predicate result',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '          cond: toNode(test),\n          then: valueNode,\n          otherwise: nullLit,',
        replace:
          '          cond: toNode(test),\n          then: nullLit,\n          otherwise: valueNode,',
      },
    ],
    tests,
  },
]
