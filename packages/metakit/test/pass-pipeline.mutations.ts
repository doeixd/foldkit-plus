const tests = [
  'packages/metakit/test/pass-pipeline.test.ts',
  'packages/metakit/test/law-trace-front.test.ts',
]
const pipeline = '../src/passes/pipeline.ts'
const laws = '../src/passes/laws.ts'
const js = '../src/compileJsPipeline.ts'

export default [
  {
    name: 'runSync goes on past a failing pass',
    edits: [
      {
        file: pipeline,
        find: 'if (Result.isFailure(output)) return Result.fail(output.failure)\n    current = output.success\n  }\n  return Result.succeed(current as Out)\n}\n\n/** `runSync`',
        replace:
          'current = Result.isFailure(output) ? current : output.success\n  }\n  return Result.succeed(current as Out)\n}\n\n/** `runSync`',
      },
    ],
    tests,
  },
  {
    name: 'an effectful trace fails the Effect instead of ending the trace',
    edits: [
      {
        file: pipeline,
        find: 'Effect.flatMap(Effect.result((pass.run as RunEffect<E, R>)(current)), record)',
        replace:
          'Effect.flatMap(Effect.map((pass.run as RunEffect<E, R>)(current), Result.succeed), record)',
      },
    ],
    tests,
  },
  {
    name: 'a synchronous pass after an effectful one loses the effect',
    edits: [
      {
        file: pipeline,
        find: 'allSync(passes) ? syncPipeline(passes) : effectPipeline(passes)',
        replace: 'allSync(passes.slice(-1)) ? syncPipeline(passes) : effectPipeline(passes)',
      },
    ],
    tests,
  },
  {
    name: 'Pipeline.after finds its anchor by name',
    edits: [
      {
        file: pipeline,
        find: 'const index = held.indexOf(anchor)',
        replace:
          'const index = held.findIndex(pass => pass.meta.id === anchor.meta.id && pass.meta.version === anchor.meta.version)',
      },
    ],
    tests,
  },
  {
    name: 'Pipeline.identity leaves out the versions',
    edits: [
      {
        file: pipeline,
        find: 'pipeline.passes.map(pass => `${pass.meta.id}@${pass.meta.version}`)',
        replace: 'pipeline.passes.map(pass => pass.meta.id)',
      },
    ],
    tests,
  },
  {
    name: 'a law passes a disagreement',
    edits: [{ file: laws, find: 'if (Option.isSome(found)) {', replace: 'if (false) {' }],
    tests,
  },
  {
    name: 'a law does not count a declined case',
    edits: [{ file: laws, find: '      declined++\n', replace: '' }],
    tests,
  },
  {
    name: 'agreement takes -0 for 0',
    edits: [
      { file: laws, find: 'if (Object.is(a, b)) return true', replace: 'if (a === b) return true' },
    ],
    tests,
  },
  {
    name: 'Law.trace blames a stage whose witness belongs to another pass',
    edits: [
      { file: laws, find: 'if (stage.pass === pass) return [stage]', replace: 'return [stage]' },
    ],
    tests,
  },
  {
    name: 'the JavaScript lowering lets its refusal escape the pipeline',
    edits: [
      {
        file: js,
        find: 'if (!(error instanceof LowerUnsupportedError)) throw error',
        replace: 'throw error',
      },
    ],
    tests,
  },
  {
    name: 'the client pipeline lowers every arm',
    edits: [
      {
        file: js,
        find: 'lowerMachine(annotated, pass, { clientOnly: true })',
        replace: 'lowerMachine(annotated, pass)',
      },
    ],
    tests,
  },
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
        find: 'if (Result.isSuccess(run.result)) {',
        replace: 'if (Result.isSuccess(run.result) && false) {',
      },
    ],
    tests,
  },
  {
    name: 'Law.trace refuses a witness for a pass an early failure kept the run from reaching',
    edits: [{ file: laws, find: 'if (Result.isSuccess(run.result)) {', replace: 'if (true) {' }],
    tests,
  },
  {
    name: 'a lifted front pass is not recorded under the pass it lifts',
    edits: [
      {
        file: '../src/passes/pass.ts',
        find: 'liftings.set(lifted, {',
        replace: 'liftings.set({}, {',
      },
    ],
    tests,
  },
  {
    name: 'a transition’s written values are not among the terms a front pass is checked on',
    edits: [
      {
        file: '../src/passes/front.ts',
        find: '...definition.writes.map(write => write.value.node),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the SQL step pipeline reads no terms of its lifted front passes',
    edits: [
      {
        file: '../src/sqlPipeline.ts',
        find: 'request => Front.transitionTerms(request.transition),',
        replace: '() => [],',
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
        find: 'Front.machine<AnyMachine>, Front.machineTerms).pipe(',
        replace: 'Front.machine<AnyMachine>, () => []).pipe(',
        all: true,
      },
    ],
    tests,
  },
]
