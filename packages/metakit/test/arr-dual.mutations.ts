/**
 * Mutations for `Arr` dual dispatch (`packages/metakit/src/ops/arr.ts` and
 * `packages/metakit/src/ops/arrIndex.ts`): every data-first / data-last branch
 * must be killed by `arr-dual.test.ts`.
 */
const tests = ['packages/metakit/test/arr-dual.test.ts']

export default [
  {
    name: 'isDataFirst drops isExpr check',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: 'const isDataFirst = (args: IArguments): boolean =>\n  isExpr(args[0]) || Array.isArray(args[0]) || args[0] === null',
        replace:
          'const isDataFirst = (args: IArguments): boolean =>\n  Array.isArray(args[0]) || args[0] === null',
      },
    ],
    tests,
  },
  {
    name: 'isDataFirst drops Array.isArray check',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: 'const isDataFirst = (args: IArguments): boolean =>\n  isExpr(args[0]) || Array.isArray(args[0]) || args[0] === null',
        replace:
          'const isDataFirst = (args: IArguments): boolean =>\n  isExpr(args[0]) || args[0] === null',
      },
    ],
    tests,
  },
  {
    name: 'isDataFirst drops null check',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: 'const isDataFirst = (args: IArguments): boolean =>\n  isExpr(args[0]) || Array.isArray(args[0]) || args[0] === null',
        replace:
          'const isDataFirst = (args: IArguments): boolean =>\n  isExpr(args[0]) || Array.isArray(args[0])',
      },
    ],
    tests,
  },
  {
    name: 'isDataFirst always true breaks data-last',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: 'const isDataFirst = (args: IArguments): boolean =>\n  isExpr(args[0]) || Array.isArray(args[0]) || args[0] === null',
        replace: 'const isDataFirst = (_args: IArguments): boolean => true',
      },
    ],
    tests,
  },
  {
    name: 'count drops filtered fold branch',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: '  (list: NullableItems, test?: (each: Each<unknown>) => unknown): Expr<unknown, unknown> =>\n    test === undefined ? call(countOp, [list]) : wrap(fold(countFold)(list, { test })),',
        replace:
          '  (list: NullableItems, _test?: (each: Each<unknown>) => unknown): Expr<unknown, unknown> =>\n    call(countOp, [list]),',
      },
    ],
    tests,
  },
  {
    name: 'at dual arity bumped to 3 breaks data-first',
    edits: [
      {
        file: '../src/ops/arrIndex.ts',
        find: '} = Function.dual(\n  2,\n  <\n    L extends ExprInput<never, ReadonlyArray<unknown> | null>,\n    I extends IndexFor<L>,\n  >(\n    list: L,\n    index: I,\n  ): Expr<EnvOfInput<L> & EnvOfInput<I>, ItemAt<L, I>> => {',
        replace:
          '} = Function.dual(\n  3,\n  <\n    L extends ExprInput<never, ReadonlyArray<unknown> | null>,\n    I extends IndexFor<L>,\n  >(\n    list: L,\n    index: I,\n  ): Expr<EnvOfInput<L> & EnvOfInput<I>, ItemAt<L, I>> => {',
      },
    ],
    tests,
  },
  {
    name: 'withAt dual arity lowered to 2 breaks data-last',
    edits: [
      {
        file: '../src/ops/arrIndex.ts',
        find: '} = Function.dual(\n  3,\n  <\n    L extends ExprInput<never, ReadonlyArray<unknown> | null>,\n    I extends IndexFor<L>,\n    V extends ExprInput<never, NoInferEach<ValueAt<Held<L>, I>>>,\n  >(',
        replace:
          '} = Function.dual(\n  2,\n  <\n    L extends ExprInput<never, ReadonlyArray<unknown> | null>,\n    I extends IndexFor<L>,\n    V extends ExprInput<never, NoInferEach<ValueAt<Held<L>, I>>>,\n  >(',
      },
    ],
    tests,
  },
  {
    name: 'reduce drops where filter',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: "        ...(test === undefined\n          ? {}\n          : { where: bodyOf(element, test as Body, 'Arr.reduce', binder) }),",
        replace: '',
      },
    ],
    tests,
  },
]
