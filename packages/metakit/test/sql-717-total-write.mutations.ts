/**
 * A custom operation's result written under its `total` claim (#717): each
 * mutation reads the claim where no policy says so, ignores it where one
 * does, skips the argument check, or bends the refusal's advice.
 * `pnpm mutate packages/metakit/test/sql-717-total-write.mutations.ts`.
 */
const test = 'packages/metakit/test/sql-717-total-write.test.ts'

export default [
  {
    name: 'the lowering never reads the total claim',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: 'if (ctx.total?.(op) !== true || !foreignArgsWithin(op, args)) {',
        replace: 'if (true) {',
      },
    ],
    tests: [test],
  },
  {
    name: 'an argument outside its Schema is taken as within it',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: 'if (ctx.total?.(op) !== true || !foreignArgsWithin(op, args)) {',
        replace: 'if (ctx.total?.(op) !== true) {',
      },
    ],
    tests: [test],
  },
  {
    name: 'the claim is read with no policy',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "    RewritePolicy.applies(policy, op, 'total', implementations)\n",
        replace: "    RewritePolicy.applies(RewritePolicy.trusted, op, 'total', implementations)\n",
      },
    ],
    tests: [test],
  },
  {
    name: 'a verified policy is asked without the implementations',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "    RewritePolicy.applies(policy, op, 'total', implementations)\n",
        replace: "    RewritePolicy.applies(policy, op, 'total', undefined)\n",
      },
    ],
    tests: [test],
  },
  {
    name: 'Drizzle.toUpdate does not pass the policy on',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: 'lowerUpdate(transition, input, suppliedOf(options), dialect, total, options?.front, options)',
        replace:
          'lowerUpdate(transition, input, suppliedOf(options), dialect, undefined, options?.front, options)',
      },
    ],
    tests: [test],
  },
  {
    name: 'the advice for an operation with no total claim is the policy’s',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: '  if (op.claims?.total !== true) {\n',
        replace: '  if (false) {\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'the advice says an argument is outside its Schema where the policy does not apply',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: '  if (ctx.total?.(op) !== true) return `to let SQL read its total claim, ${policy}`\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'a custom operation’s integer argument binds as REAL on SQLite',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "    return Number.isInteger(value) ? ['CAST(', ' AS INTEGER)'] : ['', '']\n",
        replace:
          "    return cast === 'operand' && Number.isInteger(value) ? ['CAST(', ' AS INTEGER)'] : ['', '']\n",
      },
    ],
    tests: [test],
  },
]
