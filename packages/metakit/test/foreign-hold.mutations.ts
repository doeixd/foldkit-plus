const tests = ['packages/metakit/test/foreign-hold.test.ts']
export default [
  {
    name: 'ask a throwing result guard twice',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: "return faulty('ill-typed', Node.failed(op, error))",
        replace: 'throw error',
      },
    ],
    tests,
  },
  {
    name: 'throw when the receiver cannot compile a declaration',
    edits: [
      {
        file: '../src/operationParameter.ts',
        find: '    receiverFor(guard),',
        replace: '    compileReceiver(guard.ast),',
      },
    ],
    tests,
  },
  {
    name: 'reread the offered arguments after screening',
    edits: [
      {
        file: '../src/implementationTable.ts',
        find: 'args = listOf(offered)',
        replace: 'args = offered',
      },
    ],
    tests,
  },
  {
    name: 'run a foreign implementation with the wrong arity',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'op.args !== undefined && args.length !== op.args.length',
        replace: 'false',
      },
    ],
    tests,
  },

  {
    name: 'leave a logical Some bare at a foreign parameter',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'return Node.isRefusal(kept) ? kept : some(kept)',
        replace: 'return kept',
      },
    ],
    tests,
  },
  {
    name: 'leave a projected None as null',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'if (value === null) return held !== undefined && Option.isNone(held) ? held : Option.none()',
        replace: 'if (value === null) return null',
      },
    ],
    tests,
  },
  {
    name: 'skip a declared set hold',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'const source = value instanceof Set ? value : rowsToHold(value)',
        replace: 'const source = value instanceof Set ? value : undefined',
      },
    ],
    tests,
  },
  {
    name: 'run the implementation on the original arguments',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'entry.run(prepared, implementations)',
        replace: 'entry.run(values, implementations)',
      },
    ],
    tests,
  },
  {
    name: 'repeat a failing parameter check',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'const error = checked.failure',
        replace: 'op.checkArgs[index]!.issue(value); const error = checked.failure',
      },
    ],
    tests,
  },
  {
    name: 'let the checker retain a mutable argument',
    edits: [
      {
        file: '../src/operationParameter.ts',
        find: 'handOver(held, input => guard.admit(input))',
        replace: 'guard.admit(held)',
      },
    ],
    tests,
  },
  {
    name: 'accept an accessor without a snapshot',
    edits: [
      {
        file: '../src/operationParameter.ts',
        find: 'const held = receive(value, frame === undefined ? undefined : readOf(frame))',
        replace: 'const held = value',
      },
    ],
    tests,
  },
  {
    name: 'give each aliased argument an independent snapshot',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'prepare(value, shared)',
        replace: 'prepare(value)',
      },
    ],
    tests,
  },
  {
    name: 'ignore the reader snapshot at the foreign call',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'applyForeign(op, values, foreign, frameOf(foreign, reads), true)',
        replace: 'applyForeign(op, values, foreign, undefined, true)',
      },
    ],
    tests,
  },
  {
    name: 'turn an argument rejection into an implementation fault',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'const error = checked.failure',
        replace: "noteFault(implementations,op,'ill-typed'); const error = checked.failure",
      },
    ],
    tests,
  },
  {
    name: 'invoke the first interval corner before the second is admitted',
    edits: [
      {
        file: '../src/foreignFrame.ts',
        find: 'return ready === undefined ? invoke() : ready(invoke)',
        replace: 'return invoke()',
      },
    ],
    tests,
  },
  {
    name: 'give a foreign operation with own nulls a strict null policy',
    edits: [
      { file: '../src/nodeOps.ts', find: "if (op.nulls === 'strict') {", replace: 'if (true) {' },
    ],
    tests,
  },
  {
    name: 'ignore the inverse during removal',
    edits: [
      {
        file: '../src/keptReduce.ts',
        find: 'applyForeign(state.inverseOp, [current, val], spec.implementations)',
        replace: 'current',
      },
    ],
    tests,
  },
  {
    name: 'close records and lose undeclared extra fields',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: "const closes = context !== 'held' && typeof context === 'string'",
        replace: "const closes = context !== 'held'",
      },
    ],
    tests,
  },
  {
    name: 'trust a foreign set annotation',
    edits: [
      {
        file: '../src/collectionOrigin.ts',
        find: 'if (made?.key === SET_ANNOTATION_KEY) return made.info',
        replace:
          'if (made?.key === SET_ANNOTATION_KEY) return made.info; return ast.annotations?.[SET_ANNOTATION_KEY]',
      },
    ],
    tests,
  },
  {
    name: 'an identical AST overrides an unsupported parameter plan',
    edits: [
      {
        file: '../src/passes/shapeKind.ts',
        find: 'Result.isSuccess(check.prepare) && nodeFitsTarget(node, target, check)',
        replace: 'nodeFitsTarget(node, target, check)',
      },
    ],
    tests,
  },
  {
    name: 'allow replacing an admitted parameter preparation',
    edits: [{ file: '../src/operationParameter.ts', find: '  freeze(prepare)\n', replace: '' }],
    tests,
  },
  {
    name: 'accept a hand-built execution frame',
    edits: [
      {
        file: '../src/ops/foreignCall.ts',
        find: 'if (frame !== undefined && !isFrame(frame))',
        replace: 'if (false)',
      },
    ],
    tests,
  },
]
