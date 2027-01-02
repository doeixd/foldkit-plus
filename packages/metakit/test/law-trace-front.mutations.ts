const tests = ['packages/metakit/test/law-trace-front.test.ts']
const laws = '../src/passes/laws.ts'
const js = '../src/compileJsPipeline.ts'
const prover = '../src/prove/frontPipelines.ts'

export default [
  {
    name: 'Law.trace reads a lifted stage for any front pass, not the witness’s own',
    edits: [
      {
        file: laws,
        find: 'if (lifting?.pass !== pass) return undefined',
        replace: 'if (lifting === undefined) return undefined',
      },
    ],
    tests,
  },
  {
    name: 'Law.trace passes over a witness for a pass a finished run never ran',
    edits: [
      {
        file: laws,
        find: 'if (idle === undefined) return',
        replace: 'if (idle === undefined || Result.isSuccess(run.result)) return',
      },
    ],
    tests,
  },
  {
    name: 'Law.trace calls a pass a failed run did not reach one the pipeline does not hold',
    edits: [
      { file: laws, find: 'Result.isSuccess(run.result)\n      ?', replace: 'true\n      ?' },
    ],
    tests,
  },
  {
    name: 'a lifted front pass is not recorded under the pass it lifts',
    edits: [
      {
        file: '../src/passes/pass.ts',
        find: '    lifting: {',
        replace: '    notLifting: {',
      },
    ],
    tests,
  },
  {
    name: 'a transition’s written values are not among the terms a front pass is checked on',
    edits: [
      {
        file: '../src/passes/frontDefinition.ts',
        find: '      return terms\n    }),',
        replace: '      return []\n    }),',
      },
    ],
    tests,
  },
  {
    name: 'the SQL step pipeline reads no terms of its lifted front passes',
    edits: [
      {
        file: '../src/sqlPipeline.ts',
        find: '        request => DefinitionFront.transitionTerms(request.transition),\n      ),\n      Pipeline.andThen(lowerStepPass(form)),',
        replace: '        () => [],\n      ),\n      Pipeline.andThen(lowerStepPass(form)),',
      },
    ],
    tests,
  },
  {
    name: 'the SQL expression pipeline reads no terms of its lifted front passes',
    edits: [
      { file: '../src/sqlPipeline.ts', find: 'request => [request.node],', replace: '() => [],' },
    ],
    tests,
  },
  {
    name: 'the JavaScript machine pipeline reads no terms of its lifted front passes',
    edits: [
      {
        file: js,
        find: 'DefinitionFront.machine<AnyMachine>, DefinitionFront.machineTerms).pipe(',
        replace: 'DefinitionFront.machine<AnyMachine>, () => []).pipe(',
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'the prover’s goal pipeline reads no terms of its front passes',
    edits: [
      {
        file: prover,
        find: '(goal: Expr<any, any>) => [nodeOf(goal)]',
        replace: '() => []',
      },
    ],
    tests,
  },
  {
    name: 'the prover’s transition pipeline reads no terms of its front passes',
    edits: [
      { file: prover, find: '    DefinitionFront.transitionTerms,\n', replace: '    () => [],\n' },
    ],
    tests,
  },
  {
    name: 'the front’s own pass is checked on the whole definition, not on each term',
    edits: [
      {
        file: laws,
        find: 'const given = lifting.terms(stage.input)',
        replace: 'const given = [stage.input]',
      },
    ],
    tests,
  },
]
