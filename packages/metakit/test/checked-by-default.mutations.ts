/**
 * Mutation specification for Decisions 21 & 22:
 * - `RewritePolicy.applies` refuses an absent policy; `verified` checks descriptor identity
 * - `guard` coalesces null conditions to false
 * - symbolic `Fn` calls decode literals and guard param, where, returns, ensures
 * - `fn.run` and `Interpreter.runFn` enforce contracts by default
 */
const tests = [
  'packages/metakit/test/checked-by-default.test.ts',
  'packages/metakit/test/t3-branded-returns.test.ts',
]

export default [
  {
    name: 'RewritePolicy.applies applies a claim under an absent policy',
    edits: [
      {
        file: '../src/ops/rewritePolicy.ts',
        find: 'policy !== undefined && policy.applies(op, claim, foreign)',
        replace: 'policy === undefined || policy.applies(op, claim, foreign)',
      },
    ],
    // The judge and partial evaluation call an absent policy's members as no rewrite, not through `applies`;
    // the readers that pass the gate (the checker's K29 case) kill this.
    tests: [...tests, 'packages/metakit/test/operationReaders.test.ts'],
  },
  {
    name: 'verified ignores descriptor identity',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: '        entry.descriptor === op &&',
        replace: '          Node.foreignName(entry.descriptor) === Node.foreignName(op) &&',
      },
    ],
    // The imposter in checked-by-default.test.ts declares other claims, so only attestClaims.test.ts kills this.
    tests: [...tests, 'packages/metakit/test/attestClaims.test.ts'],
  },
  {
    name: 'guard drops coalesce(cond, false)',
    edits: [
      {
        file: '../src/fnGuard.ts',
        find: 'cond: Node.Call({ op: coalesceOp, args: [cond, Node.Lit({ value: false })] }),',
        replace: 'cond,',
      },
    ],
    tests,
  },
  {
    name: 'fn symbolic call drops literal argument decoding',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: 'Node.Lit({ value: decode(node.value) })',
        replace: 'node',
      },
    ],
    tests,
  },
  {
    name: 'fn symbolic call drops parameter guard',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '    if (!needsGuard) continue\n',
        replace: '    continue\n',
      },
    ],
    tests,
  },
  {
    name: 'fn symbolic call drops where guard',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '  for (const w of parts.whereClauses) {\n    conditions.push({',
        replace: '  for (const w of [] as typeof parts.whereClauses) {\n    conditions.push({',
      },
    ],
    tests,
  },
  {
    name: 'fn symbolic call drops returns guard',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '  if (Option.isSome(returnPlan)) {\n    for (const cond of planConditions(returnPlan.value, subBody, GuardSubject.Result(), integer)) {',
        replace:
          '  if (false && Option.isSome(returnPlan)) {\n    for (const cond of planConditions(returnPlan.value, subBody, GuardSubject.Result(), integer)) {',
      },
    ],
    tests,
  },
  {
    name: 'fn symbolic call drops ensures guard',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '  for (const e of parts.ensuresClauses) {\n    conditions.push({',
        replace: '  for (const e of [] as typeof parts.ensuresClauses) {\n    conditions.push({',
      },
    ],
    tests,
  },
  {
    name: 'fn.run skips contract checking',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: '  const run = (args: ParamValues<P>, options?: Expr.ReaderOptions): R =>\n    Result.getOrThrow(runChecked(args, options))',
        replace:
          '  const run = (args: ParamValues<P>, options?: Expr.ReaderOptions): R =>\n    Expr.evaluate(parts.body, args, options)',
      },
    ],
    tests,
  },
  {
    name: 'Interpreter.runFn skips contract checking',
    edits: [
      {
        file: '../src/interpreterBackend.ts',
        find: '    runFn: (fn, args) => Effect.fromResult(fn.runChecked(args, readerOptions)),',
        replace:
          '    runFn: (fn, args) => Effect.fromResult(Expr.evalResult(fn.body, args, readerOptions)) as never,',
      },
    ],
    tests,
  },
]
