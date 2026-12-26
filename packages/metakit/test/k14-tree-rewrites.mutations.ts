const tests = ['packages/metakit/test/k14-tree-rewrites.test.ts']

export default [
  {
    name: 'Node.mapRows drops Related.cardinality',
    edits: [
      {
        file: '../src/nodeWalks.ts',
        find: '({ ...over, of: source(over.of) })',
        replace:
          '({ ...over, relation: { ...over.relation, cardinality: undefined }, of: source(over.of) })',
      },
    ],
    tests,
  },
  {
    name: 'rewriteStatePrefix rewrites a read of a fold element',
    edits: [
      {
        // The lift's rewrite of reads is the kernel's, which leaves a bound read alone (#703).
        file: '../src/nodePaths.ts',
        find: 'path => (path.bound === undefined ? free(path) : path)',
        replace: 'path => free(path)',
      },
    ],
    tests,
  },
  {
    name: 'Transition.lift allows lifting along an Option field',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: '  if (Option.exists(ast, isOptionAst)) {',
        replace: '  if (false && Option.exists(ast, isOptionAst)) {',
      },
    ],
    tests,
  },
  {
    name: 'K28: a field reads its parent as no Option above it',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: 'schemaOf(child, underOption || absence.isOption)',
        replace: 'schemaOf(child, underOption)',
      },
    ],
    tests,
  },
  {
    name: 'K28: a field forgets the Options above its parent',
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: 'schemaOf(child, underOption || absence.isOption)',
        replace: 'schemaOf(child, absence.isOption)',
      },
    ],
    tests,
  },
  {
    name: 'K28: compose drops the outer path being an Option',
    edits: [
      {
        file: '../src/path.ts',
        find: 'underOption(outer) || (!identity && (holdsOption(outer) || underOption(inner))),',
        replace: 'underOption(outer) || (!identity && underOption(inner)),',
      },
    ],
    tests,
  },
  {
    name: 'K28: compose drops the inner path being under an Option',
    edits: [
      {
        file: '../src/path.ts',
        find: 'underOption(outer) || (!identity && (holdsOption(outer) || underOption(inner))),',
        replace: 'underOption(outer) || (!identity && holdsOption(outer)),',
      },
    ],
    tests,
  },
  {
    name: 'K28: lift allows a path under an Option',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: 'if (underOption) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'isOptionAst ignores Option inside a Union (optional Option)',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: '  if (SchemaAST.isUnion(ast)) return ast.types.some(member => isOptionAst(member, seen))',
        replace:
          '  if (false && SchemaAST.isUnion(ast)) return ast.types.some(member => isOptionAst(member, seen))',
      },
    ],
    tests,
  },
  {
    name: 'Machine.lift skips Option path check for an empty machine',
    edits: [
      {
        file: '../src/machineMake.ts',
        find: `export const lift = <Outer, Child, Transitions extends Readonly<Record<string, unknown>>>(
  path: Path.Path<Outer, Child | null | undefined>,
  machine: Machine<Child, Transitions>,
): Lifted<Outer, Transitions> => {
  assertLiftablePath(path)`,
        replace: `export const lift = <Outer, Child, Transitions extends Readonly<Record<string, unknown>>>(
  path: Path.Path<Outer, Child | null | undefined>,
  machine: Machine<Child, Transitions>,
): Lifted<Outer, Transitions> => {`,
      },
    ],
    tests,
  },
]
