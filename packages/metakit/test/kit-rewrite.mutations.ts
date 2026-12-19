const tests = [
  'packages/metakit/test/kit-rewrite.test.ts',
  'packages/metakit/test/c6-compile-cache.test.ts',
]
const bottomUp = '../src/passes/bottomUp.ts'
const pipeline = '../src/passes/pipeline.ts'
const frontOver = '../src/passes/frontOver.ts'
const specialize = '../src/passes/specialize.ts'
const compileStep = '../src/compileStep.ts'
const sql = '../src/sql.ts'
const sqlPipeline = '../src/sqlPipeline.ts'
const sqlStored = '../src/sqlStoredCompile.ts'
const drizzle = '../src/drizzle.ts'
const prove = '../src/prove.ts'
const proveTransition = '../src/prove/transition.ts'

export default [
  {
    name: 'bottomUp never asks the rule',
    edits: [
      {
        file: bottomUp,
        find: 'const ruled = rule(children(node, rewrite))',
        replace: 'const ruled = children(node, rewrite)',
      },
    ],
    tests,
  },
  {
    name: 'bottomUp asks the rule before the children',
    edits: [
      {
        file: bottomUp,
        find: 'const ruled = rule(children(node, rewrite))',
        replace: 'const ruled = children(rule(node), rewrite)',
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
    tests,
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
        find: 'sqlPipelines(options?.front ?? Front.standard).expr',
        replace: 'sqlPipelines(Front.standard).expr',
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
        file: drizzle,
        find: 'runFront(options?.front ?? defaultFront, specialized.success)',
        replace: 'runFront(defaultFront, specialized.success)',
      },
    ],
    tests,
  },
  {
    name: 'Drizzle’s UPDATE ignores the front',
    edits: [
      {
        file: drizzle,
        find: 'lowerUpdate(transition, input, suppliedOf(options), dialect, total, options?.front, options)',
        replace:
          'lowerUpdate(transition, input, suppliedOf(options), dialect, total, undefined, options)',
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
]
