const tests = ['packages/metakit/test/pass-front.test.ts']
const normalize = '../src/passes/normalize.ts'
const specialize = '../src/passes/specialize.ts'
const front = '../src/passes/front.ts'
const sqlLowering = '../src/sqlLowering.ts'
const sqlStatements = '../src/sqlStatements.ts'
const js = '../src/compileJsPipeline.ts'

export default [
  {
    name: 'Normalize leaves a -0 literal as it is',
    edits: [
      {
        file: normalize,
        find: 'if (Object.is(lit.value, -0)) return Node.Lit({ value: 0 })',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Normalize leaves an undefined literal as it is',
    edits: [
      {
        file: normalize,
        find: 'if (lit.value === undefined) return Node.Lit({ value: null })',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Normalize writes -0 as a value evaluation does not give',
    edits: [
      {
        file: normalize,
        find: 'return Node.Lit({ value: 0 })',
        replace: 'return Node.Lit({ value: 1 })',
      },
    ],
    tests,
  },
  {
    name: 'Normalize does not look inside a call',
    edits: [
      {
        file: normalize,
        find: 'const args = call.args.map(normalize)',
        replace: 'const args = call.args',
      },
    ],
    tests,
  },
  {
    name: 'Normalize drops a label',
    edits: [{ file: normalize, find: 'from.label === undefined ||', replace: 'true ||' }],
    tests,
  },
  {
    name: 'Specialize drops its assumptions',
    edits: [
      {
        file: specialize,
        find: 'options.assumptions === undefined\n',
        replace: 'true\n',
      },
    ],
    tests,
  },
  {
    name: 'the front over a transition leaves its written values',
    edits: [
      {
        file: front,
        find: 'const value = term(front, write.value)',
        replace: 'const value = write.value',
      },
    ],
    tests,
  },
  {
    name: 'the front over a machine skips its arms',
    edits: [
      {
        file: front,
        find: 'const next = transition(front, arm)',
        replace: 'const next = arm',
      },
    ],
    tests,
  },
  {
    name: 'a copied definition loses its prototype',
    edits: [
      {
        file: front,
        find: 'Object.create(Object.getPrototypeOf(from), {',
        replace: 'Object.create(Object.prototype, {',
      },
    ],
    tests,
  },
  {
    name: 'Compile lowers an expression without the front',
    edits: [
      {
        file: js,
        find: 'export const jsExprPipeline = Pipeline.start(normalizePass).pipe(\n  Pipeline.andThen(annotateExprPass),\n  Pipeline.andThen(lowerExprPass),\n)',
        replace:
          'export const jsExprPipeline = Pipeline.start(annotateExprPass).pipe(\n  Pipeline.andThen(lowerExprPass),\n)',
      },
    ],
    tests,
  },
  {
    name: 'a door of the SQL lowering skips the front',
    edits: [
      {
        file: sqlLowering,
        find: 'const fronted = (node: Node.Node): Node.Node => runFront(defaultFront, node)',
        replace: 'const fronted = (node: Node.Node): Node.Node => node',
      },
    ],
    tests,
  },
  {
    name: 'a WHERE with parameters does not specialize',
    edits: [
      {
        file: sqlStatements,
        find: 'env === undefined ? defaultFront : specializingFront({ partial: env })',
        replace: 'defaultFront',
      },
    ],
    tests,
  },
]
