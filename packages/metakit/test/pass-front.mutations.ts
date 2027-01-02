const tests = ['packages/metakit/test/pass-front.test.ts']
const normalize = '../src/passes/normalize.ts'
const specialize = '../src/passes/specialize.ts'
const front = '../src/passes/frontDefinition.ts'
const bottomUp = '../src/passes/bottomUp.ts'
const sqlPipeline = '../src/sqlPipeline.ts'
const sqlLowering = '../src/sqlLowering.ts'
const sqlStatements = '../src/sqlStatements.ts'
const js = '../src/compileJsPipeline.ts'

export default [
  {
    name: 'a rewrite keeps the prototype of a path or literal',
    edits: [
      {
        file: '../src/copiedWith.ts',
        find: 'merge(replacement, original, replacement)',
        replace: 'merge(original, original, replacement)',
      },
    ],
    tests,
  },
  {
    name: 'a rewrite loses carried readers',
    edits: [
      {
        file: '../src/copiedWith.ts',
        find: 'merge(replacement, original, replacement)',
        replace: 'merge(replacement, {}, replacement)',
      },
    ],
    tests,
  },
  {
    name: 'a rewrite retains the old node',
    edits: [
      {
        file: '../src/passes/frontTerm.ts',
        find: 'openReplacement(expression, wrap<Env, A>(node))',
        replace: 'openReplacement(expression, wrap<Env, A>(held))',
      },
    ],
    tests,
  },
  {
    name: 'Normalize leaves a -0 literal as it is',
    edits: [
      {
        file: normalize,
        find: '  if (Object.is(node.value, -0)) return scalar(0)\n',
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
        find: '  if (node.value === undefined) return scalar(null)\n',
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
        find: 'return scalar(0)',
        replace: 'return scalar(1)',
      },
    ],
    tests,
  },
  {
    name: 'Normalize does not look inside a call',
    edits: [
      {
        file: '../src/nodeWalks.ts',
        find: "{ args: list(given)(args, 'args') }",
        replace: '{ args }',
      },
    ],
    tests,
  },
  {
    name: 'Normalize drops a label',
    edits: [{ file: bottomUp, find: 'labelled(kept, node.label)', replace: 'kept' }],
    tests,
  },
  {
    name: 'Specialize substitutes the wrong known value',
    edits: [
      {
        file: specialize,
        find: 'nodeOf(residualize(term, partial, asked))',
        replace: 'nodeOf(residualize(term, { ...partial, x: 42 }, asked))',
      },
    ],
    tests,
  },
  {
    name: 'Specialize drops its assumptions',
    edits: [
      {
        file: specialize,
        find: 'assumptions === undefined\n',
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
        find: 'writeTerms(write.target, held, node => run(front, node))',
        replace: 'held',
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
        file: '../src/copiedWith.ts',
        find: 'create(protoOf(source))',
        replace: 'create(Object.prototype)',
      },
    ],
    tests,
  },
  {
    name: 'Compile lowers an expression without the front',
    edits: [
      {
        file: js,
        find: 'expr: front.pipe(Pipeline.andThen(annotateExprPass), Pipeline.andThen(lowerExprPass)),',
        replace: 'expr: Pipeline.start(annotateExprPass).pipe(Pipeline.andThen(lowerExprPass)),',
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
        file: sqlPipeline,
        find: 'if (env === undefined) return request',
        replace: 'if (true) return request',
      },
    ],
    tests,
  },
]
