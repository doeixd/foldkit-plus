/** `pnpm mutate packages/metakit/test/migration-carried-values.mutations.ts`. */
const tests = ['packages/metakit/test/migration-carried-values.test.ts']

export default [
  {
    name: 'a migration stores what its term reads of a value it carries',
    edits: [
      {
        file: '../src/migrationStore.ts',
        find: 'Option.flatMap(plan, ({ place }) => place),',
        replace: 'Option.none(),',
      },
    ],
    tests,
  },
  {
    name: 'a compiled migration stores what its term reads of a value it carries',
    edits: [
      {
        file: '../src/compileMigration.ts',
        find: 'transformNode, undefined, Option.some(toAst))',
        replace: 'transformNode, undefined, Option.none())',
      },
    ],
    tests,
  },
  {
    name: 'a term of a migration speaks of its source by the rebuilt Schema',
    edits: [
      {
        file: '../src/migrationMake.ts',
        find: 'const [fromAst, toAst] = [SchemaAST.toType(config.from.ast),',
        replace: 'const [fromAst, toAst] = [fromRebuilt.ast,',
      },
    ],
    tests,
  },
  {
    name: 'a carried place is given nothing of what its term gave',
    edits: [
      {
        file: '../src/loweredForms.ts',
        find: 'partOf(given, name), mark.record[name]!',
        replace: 'null, mark.record[name]!',
      },
    ],
    tests,
  },
  {
    name: 'an upcast stores what its term reads of a value it carries',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: 'evalTerm(nodeOf(up.input), up.toInputHoldPlan, env, foreign)',
        replace: 'evalNode(nodeOf(up.input), env, foreign)',
      },
    ],
    tests,
  },
  {
    name: 'a read put where a place says nothing speaks for what is held there',
    edits: [
      {
        file: '../src/readTwice.ts',
        find: '  if (saysNothing(a)) return NEITHER',
        replace: '  if (saysNothing(a)) return { first: false, second: true }',
      },
    ],
    tests,
  },
]
