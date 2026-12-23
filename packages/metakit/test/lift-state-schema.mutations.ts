/**
 * A lifted transition carries the Schema its path is read from, and a null test
 * of a struct reads a field under it. Each mutation reverts one part.
 * `pnpm mutate packages/metakit/test/lift-state-schema.mutations.ts`.
 */
const tests = ['packages/metakit/test/lift-state-schema.test.ts']

export default [
  {
    name: 'a lifted transition carries no state Schema',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: 'Option.map(rootOf(path), schema => schema as Schema.Codec<Outer, unknown, unknown, unknown>),',
        replace: 'Option.none(),',
      },
    ],
    tests,
  },
  {
    name: 'Path.from gives its paths no root',
    edits: [
      {
        file: '../src/path.ts',
        find: '    undefined,\n    Option.some(schema),\n',
        replace: '    undefined,\n    Option.none(),\n',
      },
    ],
    tests,
  },
  {
    name: 'a child accessor drops the root',
    edits: [
      {
        file: '../src/path.ts',
        find: "        child = rootedAccessor<Env, unknown>(\n          [...segments, prop],\n          fieldOf(prop),\n          element,\n          root,\n          Node.formsAlong(base.node),\n          anchor,\n          'storage',\n          start,\n        )",
        replace:
          "        child = rootedAccessor<Env, unknown>(\n          [...segments, prop],\n          fieldOf(prop),\n          element,\n          Option.none(),\n          Node.formsAlong(base.node),\n          anchor,\n          'storage',\n          start,\n        )",
      },
    ],
    tests,
  },
  {
    name: 'Path.compose drops the outer root',
    edits: [
      { file: '../src/path.ts', find: '    rootOf(outer),\n', replace: '    Option.none(),\n' },
    ],
    tests,
  },
  {
    name: 'a null test of a struct reads the struct as a column',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: 'Result.flatMap(nullTestOf(args[0]!), tested => {',
        replace: 'Result.flatMap(Result.succeed(args[0]!), tested => {',
      },
    ],
    tests,
  },
  {
    name: 'a struct with no presence column is read as a column',
    edits: [
      {
        file: '../src/sqlPresence.ts',
        find: '    onNone: () =>\n      unsupported(',
        replace: '    onNone: () => Result.succeed(node) ?? unsupported(',
      },
    ],
    tests,
  },
]
