const tests = [
  'packages/metakit-drizzle/test/kit-rewrite.test.ts',
  'packages/metakit/test/c6-compile-cache.test.ts',
]
const bottomUp = '../../metakit/src/passes/bottomUp.ts'
const pipeline = '../../metakit/src/passes/pipeline.ts'
const frontOver = '../../metakit/src/passes/frontOver.ts'
const specialize = '../../metakit/src/passes/specialize.ts'
const compileStep = '../../metakit/src/compileStep.ts'
const sql = '../../metakit/src/sql.ts'
const sqlPipeline = '../../metakit/src/sqlPipeline.ts'
const sqlStored = '../../metakit/src/sqlStoredCompile.ts'
const prove = '../../metakit/src/prove.ts'
const proveTransition = '../../metakit/src/prove/transition.ts'

export default [
  {
    name: 'bottomUp never asks the rule',
    edits: [
      {
        file: bottomUp,
        find: 'rule(mapNodes(node, rewrite))',
        replace: 'mapNodes(node, rewrite)',
      },
    ],
    tests,
  },
  {
    name: 'bottomUp asks the rule before the children',
    edits: [
      {
        file: bottomUp,
        find: 'rule(mapNodes(node, rewrite))',
        replace: 'mapNodes(rule(node), rewrite)',
      },
    ],
    tests,
  },
  {
    name: 'bottomUp asks a shared node again',
    edits: [{ file: bottomUp, find: 'if (found !== undefined) return found', replace: '' }],
    tests,
  },
  {
    name: 'Pipeline.after inserts before its anchor',
    edits: [
      {
        file: pipeline,
        find: '[...held.slice(0, index + 1), inserted, ...held.slice(index + 1)]',
        replace: '[...held.slice(0, index), inserted, ...held.slice(index)]',
      },
    ],
    tests,
  },
  {
    name: 'a target runs only the first pass of its front',
    edits: [
      {
        file: frontOver,
        find: 'front.passes.map(pass => {',
        replace: 'front.passes.slice(0, 1).map(pass => {',
      },
    ],
    tests,
  },
  {
    name: 'a target names a front pass by a name of its own',
    edits: [
      {
        file: frontOver,
        find: 'Pass.lift({ from,',
        replace:
          "Pass.lift({ from: Pass.rewrite({ id: 'lifted', version: 1, rewrite: node => node }),",
      },
    ],
    // `Law.trace` blames a lifted pass by the name of the front's own.
    tests: ['packages/metakit/test/law-trace-front.test.ts'],
  },
  {
    name: 'a specializing front drops the front it is given',
    edits: [
      {
        file: specialize,
        find: 'front.passes.reduce<Front>(',
        replace: 'standard.passes.reduce<Front>(',
      },
    ],
    tests,
  },
  {
    name: 'Compile ignores the front',
    edits: [
      {
        file: compileStep,
        find: 'jsPipelines(options?.front ?? Front.standard)',
        replace: 'jsPipelines(Front.standard)',
      },
    ],
    tests,
  },
  {
    name: 'SQL’s WHERE and value ignore the front',
    edits: [
      {
        file: sql,
        find: '  return Pipeline.runSync(sqlPipelines(front).expr, {',
        replace: '  return Pipeline.runSync(sqlPipelines(Front.standard).expr, {',
      },
    ],
    tests,
  },
  {
    name: 'SQL’s UPDATE runs the front only before it specializes',
    edits: [
      {
        file: sqlPipeline,
        find: 'const front = options?.front ?? Front.standard',
        replace: 'const front = Front.standard',
      },
    ],
    tests,
  },
  {
    name: 'a stored statement’s key leaves out the front',
    edits: [
      {
        file: sqlStored,
        find: "...(statement === 'check' ? {} : { front }),",
        replace: "...(statement === 'check' ? {} : { front: Front.standard }),",
      },
    ],
    tests,
  },
  {
    name: 'Drizzle’s WHERE ignores the front',
    edits: [
      {
        file: '../../metakit/src/sqlWriter.ts',
        find: 'pipelines(options.front).expr',
        replace: 'pipelines(Front.standard).expr',
      },
    ],
    tests,
  },
  {
    name: 'Drizzle’s UPDATE ignores the front',
    edits: [
      {
        file: '../../metakit/src/sqlWriter.ts',
        find: 'const options = shared(given, asked.success)',
        replace: 'const options = { ...shared(given, asked.success), front: Front.standard }',
      },
    ],
    tests,
  },
  {
    name: 'the prover ignores the front of an invariant',
    edits: [
      {
        file: prove,
        find: 'const goal = fronted(front, given)',
        replace: 'const goal = given',
      },
    ],
    tests,
  },
  {
    name: 'the prover ignores the front of a transition',
    edits: [
      {
        file: proveTransition,
        find: 'frontPipelines(options?.front ?? Front.standard).transition,',
        replace: 'frontPipelines(Front.standard).transition,',
      },
    ],
    tests,
  },
  {
    name: 'an UPDATE runs the front only once the input is known',
    edits: [
      {
        file: sqlPipeline,
        find: 'const transition = DefinitionFront.transition(alone, request.transition)',
        replace: 'const transition = request.transition',
      },
    ],
    tests: ['packages/metakit-drizzle/test/kit-rewrite.test.ts'],
  },
]
