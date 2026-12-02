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
        find: 'export const isNone = <I extends ExprInput<never, unknown>>(\n  value: I,\n): Expr<EnvOfInput<I>, boolean> => isNull(value)',
        replace:
          'export const isNone = <I extends ExprInput<never, unknown>>(\n  value: I,\n): Expr<EnvOfInput<I>, boolean> => Bool.not(isNull(value))',
      },
    ],
    tests,
  },
  {
    name: 'isSome drops negation',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: 'export const isSome = <I extends ExprInput<never, unknown>>(\n  value: I,\n): Expr<EnvOfInput<I>, boolean> => Bool.not(isNull(value))',
        replace:
          'export const isSome = <I extends ExprInput<never, unknown>>(\n  value: I,\n): Expr<EnvOfInput<I>, boolean> => isNull(value)',
      },
    ],
    tests,
  },
  {
    name: 'getOrElse ignores fallback',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '    coalesce(value, fallback as ExprInput<never, NoInfer<Exclude<ValueOfInput<I>, null>> | null>) as Expr<\n      EnvOfInput<I> & EnvOfInput<B>,\n      NonNullable<ValueOfInput<I>> | ValueOfInput<B>\n    >,',
        replace:
          '    wrap(toNode(value)) as Expr<\n      EnvOfInput<I> & EnvOfInput<B>,\n      NonNullable<ValueOfInput<I>> | ValueOfInput<B>\n    >,',
      },
    ],
    tests,
  },
  {
    name: 'map skips isSome guard and applies f directly',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '    return wrap(\n      Node.If({\n        cond: isSome(present).node,\n        then: toNode(f(present)),\n        otherwise: nullLit,\n      }),\n    )',
        replace: '    return wrap(toNode(f(present)))',
      },
    ],
    tests,
  },
  {
    name: 'map swaps then and otherwise branches',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '        cond: isSome(present).node,\n        then: toNode(f(present)),\n        otherwise: nullLit,',
        replace:
          '        cond: isSome(present).node,\n        then: nullLit,\n        otherwise: toNode(f(present)),',
      },
    ],
    tests,
  },
  {
    name: 'match swaps onSome and onNone branches',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '        cond: isSome(present).node,\n        then: toNode(branches.onSome(present)),\n        otherwise: toNode(branches.onNone()),',
        replace:
          '        cond: isSome(present).node,\n        then: toNode(branches.onNone()),\n        otherwise: toNode(branches.onSome(present)),',
      },
    ],
    tests,
  },
  {
    name: 'filter drops outer isSome guard',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '      Node.If({\n        cond: isSome(present).node,\n        then: Node.If({\n          cond: toNode(predicate(present)),\n          then: valueNode,\n          otherwise: nullLit,\n        }),\n        otherwise: nullLit,\n      }),',
        replace:
          '      Node.If({\n        cond: toNode(predicate(present)),\n        then: valueNode,\n        otherwise: nullLit,\n      }),',
      },
    ],
    tests,
  },
  {
    name: 'filter ignores predicate and always keeps present value',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '        then: Node.If({\n          cond: toNode(predicate(present)),\n          then: valueNode,\n          otherwise: nullLit,\n        }),',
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
        find: '          cond: toNode(predicate(present)),\n          then: valueNode,\n          otherwise: nullLit,',
        replace:
          '          cond: toNode(predicate(present)),\n          then: nullLit,\n          otherwise: valueNode,',
      },
    ],
    tests,
  },
]
