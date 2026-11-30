const tests = ['packages/metakit/test/check-soundness.test.ts']

export default [
  {
    name: 'an unread check on the written field is ignored',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '  const unread = unreadOf(info)\n',
        replace: '  const unread = Option.none<Expr.UnreadCheck>()\n',
      },
    ],
    tests,
  },
  {
    name: "an unread check on a union's own node is ignored",
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: 'Option.firstSomeOf([firstUnread(ast.checks, NONE), ...ast.types.map(wrapperUnread)])',
        replace: 'Option.firstSomeOf(ast.types.map(wrapperUnread))',
      },
    ],
    tests,
  },
  {
    name: 'an unread check on a whole above the write is ignored',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: 'if (check.at.length < target.length && Path.isPrefix(check.at, target)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'an unread check on a struct written from a path is ignored',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: "fields.get(pathKey(at))?.kind === 'struct'",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a union is matched by its first member',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '  return present(source).every(member => targets.includes(member))',
        replace: '  return targets.includes(present(source)[0]!)',
      },
    ],
    tests,
  },
  {
    name: 'any number fits a finite field',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "          Option.exists(source, s => s.kind === 'number' && s.finite) ||\n          (Node.$is('Call')(value) && FINITE_RESULTS.has(value.op))",
        replace: '          true',
      },
    ],
    tests,
  },
  {
    name: 'an arithmetic result is not known to be finite',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "(Node.$is('Call')(value) && FINITE_RESULTS.has(value.op))",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a value of another type is a question the solver is asked',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '  const unknown = () => state.gap(reason, show(value))',
        replace: '  const unknown = () => Verdict.Unknown(reason)',
      },
    ],
    tests,
  },
  {
    name: 'the prover asks the solver past a fact Tier 3 could not show',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '  if (gap !== undefined && !Verdict.isFalse(tier3.verdict)) return synchronous(gap)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Prove.fn asks the solver past a fact of a result Schema Tier 3 could not show',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '    if (Option.isSome(gap)) return Effect.succeed(gap.value)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: "Prove.fn reads no intermediate result's Schema for a gap",
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '    ...fn.obligations.flatMap(ob =>',
        replace: '    ...fn.obligations.slice(0, 0).flatMap(ob =>',
      },
    ],
    tests,
  },
  {
    name: 'a result Tier 3 refutes is still a gap where one field is',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: 'False: () => Option.none(), Unknown: firstGap',
        replace: 'False: firstGap, Unknown: firstGap',
      },
    ],
    tests,
  },
  {
    name: 'the solver proves an order over a field that admits NaN',
    edits: [
      {
        file: '../src/prove/solve.ts',
        find: "  if (nanReads.size > 0 && status === 'unsat') {",
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Prove.transition fails without a solver though Tier 3 refuted the step',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "    Effect.catchTag('SolverUnavailableError', () => synchronous(tier3.verdict)),\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Prove.invariant fails without a solver though Tier 3 refuted the goal',
    edits: [
      {
        file: '../src/prove.ts',
        find: "    Effect.catchTag('SolverUnavailableError', () => Effect.succeed(tier3)),\n",
        replace: '',
      },
    ],
    tests,
  },
]
