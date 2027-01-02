/**
 * `Interpreter.prepare` guards broken in turn:
 * `pnpm mutate packages/metakit/test/prepare.mutations.ts` checks that a test
 * fails for every one.
 */
const tests = ['packages/metakit/test/prepare.test.ts']

const plan = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/interpreterPrepare.ts', find, replace }],
  tests,
})

export default [
  plan('repeat a computed index on refusal', '!byRows && passesRefusal', 'passesRefusal'),
  plan(
    'hide a delegated foreign read',
    'hybrid = true\n          return delegated(node)',
    'return delegated(node)',
  ),
  plan('open a list before its selected position is read', 'takesReading(op, i)', 'false'),
  plan(
    'accept an implementation under the right name with the wrong signature',
    'Option.isNone(entry.mismatch(op))',
    'true',
  ),
  plan(
    'reread a prepared assumption',
    ': { assumptions })',
    ': { assumptions: options?.assumptions })',
  ),
  plan(
    'compile with a second table',
    'compileNode(nodeOf(expr), table)',
    'compileNode(nodeOf(expr), backend.foreign)',
  ),
  plan(
    'compile without checking the table',
    'const valid = !Node.isRefusal(table)',
    'const valid = true',
  ),
  plan(
    'lose the refusal of a path root',
    'readPath(path, env, reads, rows)',
    'Node.isRefusal(env) ? null : readPath(path, env, reads, rows)',
  ),
  {
    name: 'compiled If ignores false branch and returns null',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: `          if (c === true) return thenFn(env, reads)
          if (c === false) return elseFn(env, reads)`,
        replace: `          if (c === true) return thenFn(env, reads)
          if (c === false) return null`,
      },
    ],
    tests,
  },
  {
    name: 'compiled Match returns null instead of unmatched Refusal',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: `          if (elseFn !== undefined) return elseFn(env, reads)
          return new Node.Refusal({
            reason: 'unmatched',`,
        replace: `          if (elseFn !== undefined) return elseFn(env, reads)
          return null
          return new Node.Refusal({
            reason: 'unmatched',`,
      },
    ],
    tests,
  },
  {
    name: 'prepare marks Opaque expressions as compiled instead of hybrid',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: `      Opaque: (opaque): CompiledFn => {
        hybrid = true`,
        replace: `      Opaque: (opaque): CompiledFn => {
        hybrid = false`,
      },
    ],
    tests,
  },
  {
    name: 'prepare.evaluate succeeds with Refusal instead of failing Effect',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: `        const out = evaluateSync(env)
        return Node.isRefusal(out) ? Effect.fail(out) : Effect.succeed(out)`,
        replace: `        const out = evaluateSync(env)
        return Effect.succeed(out as A | null)`,
      },
    ],
    tests,
  },
]
