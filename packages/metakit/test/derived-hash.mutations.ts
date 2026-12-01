/**
 * A derived operation's definition hash and the calls that hold it, broken in
 * turn: `pnpm mutate packages/metakit/test/derived-hash.mutations.ts` checks
 * that a test fails for every one.
 */
const tests = ['packages/metakit/test/derived-hash.test.ts']

export default [
  {
    name: 'the body is not in the operation hash',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: '    body: exprPayload(definition.body, inside),',
        replace: '    body: Effect.succeed(null),',
      },
    ],
    tests,
  },
  {
    name: 'the parameter interfaces are not in the operation hash',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: 'Effect.map(interfaceOfAst(schema.ast, name), projected => [name, projected] as const),',
        replace: 'Effect.succeed([name, null] as const),',
      },
    ],
    tests,
  },
  {
    name: 'the result interface is not in the operation hash',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: "    result: interfaceOfAst(definition.result.ast, 'the result'),",
        replace: '    result: Effect.succeed(null),',
      },
    ],
    tests,
  },
  {
    name: 'the null rule is not in the operation hash',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: 'digest(domains.operation, { ...parts, nulls: op.nulls })',
        replace: 'digest(domains.operation, parts)',
      },
    ],
    tests,
  },
  {
    name: 'the where clauses are not in the operation hash',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: '    where: Effect.forEach(definition.where, clause => exprPayload(clause, inside)),',
        replace: '    where: Effect.succeed([]),',
      },
    ],
    tests,
  },
  {
    name: "a composed function's intermediate Schema checks are not in the operation hash",
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: "onSome: checked => interfaceOfAst(checked.ast, 'an intermediate value'),",
        replace: 'onSome: () => Effect.succeed(null),',
      },
    ],
    tests,
  },
  {
    name: 'a reference is followed without the cycle check',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: '  if (start !== -1) {',
        replace: '  if (start !== -1 && chain.length < 0) {',
      },
    ],
    tests,
  },
  {
    name: 'a call holds no definition hash (K17)',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: '        op.definition === undefined',
        replace: '        op.definition === undefined || chain.length >= 0',
      },
    ],
    tests,
  },
  {
    name: "a call's op is listed before its args",
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: '      for (const arg of args) leavesInTextOrder(arg, out)\n      if (Node.isForeign(op)) out.calls.push(op)',
        replace:
          '      if (Node.isForeign(op)) out.calls.push(op)\n      for (const arg of args) leavesInTextOrder(arg, out)',
      },
    ],
    tests,
  },
  {
    name: "a transition's hash leaves out what it calls",
    edits: [
      {
        file: '../src/transitionHash.ts',
        find: '{ when, writes, emits, ensures, reads, calls })',
        replace: '{ when, writes, emits, ensures, reads })',
      },
    ],
    tests,
  },
  {
    name: 'an encoded artifact writes no leaf per foreign call',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: 'Match.tags({ Foreign: () => 1, Core: () => 0 })',
        replace: 'Match.tags({ Foreign: () => 0, Core: () => 0 })',
      },
    ],
    tests,
  },
]
