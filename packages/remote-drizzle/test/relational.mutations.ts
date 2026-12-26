/**
 * Paths and exists in SQL, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/relational.mutations.ts` checks
 * that a test fails for every one.
 */
const compile = '../src/compile.ts'
const target = '../src/target.ts'
const index = '../src/index.ts'
const conformance = ['packages/remote-drizzle/test/conformance.test.ts']
const registration = ['packages/remote-drizzle/test/relational.test.ts']

export default [
  {
    name: 'a path reads a row its reader may not see',
    edits: [
      {
        file: target,
        find: 'opened(from, next, visibleIn(from, owner, query))',
        replace: 'opened(from, next, Option.none())',
      },
    ],
    tests: conformance,
  },
  {
    name: 'an exists finds a row its reader may not see',
    edits: [
      {
        file: '../src/render.ts',
        find: '        visibleIn(anchor, relation.owner, query),',
        replace: '        Option.none(),',
      },
    ],
    tests: conformance,
  },
  {
    name: "a request leaves a reached table's rule unresolved",
    edits: [
      {
        file: index,
        find: '        seen.set(owner.token, Option.fromUndefinedOr(yield* visibleFor(reached.value, principal)))',
        replace: '        seen.set(owner.token, Option.none())',
      },
    ],
    tests: conformance,
  },
  {
    name: 'compiling without the reader reads every row of a reached table',
    edits: [
      {
        file: target,
        find: '    Option.fromUndefinedOr(target.visibleOf),',
        replace: '    Option.some(target.visibleOf ?? (() => Option.none())),',
      },
    ],
    tests: registration,
  },
  {
    name: 'a body may not use a path',
    edits: [
      {
        file: compile,
        find: "const bodyOperations: ReadonlyArray<Operation> = [...supported, 'path', 'exists']",
        replace: 'const bodyOperations: ReadonlyArray<Operation> = supported',
      },
    ],
    tests: [...conformance, ...registration],
  },
  {
    name: 'entity takes a table named as one a subquery opens',
    edits: [
      {
        file: '../src/binding.ts',
        find: '  checkTableName(table)\n',
        replace: '',
      },
    ],
    tests: registration,
  },
  {
    name: 'bind takes a table named as one a subquery opens',
    edits: [
      {
        file: '../src/bind.ts',
        find: '  for (const stored of Object.values(tables)) if (stored !== undefined) checkTableName(stored.table)\n',
        replace: '',
      },
    ],
    tests: registration,
  },
]
