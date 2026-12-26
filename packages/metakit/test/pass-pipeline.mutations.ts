const tests = ['packages/metakit/test/pass-pipeline.test.ts']
const pipeline = '../src/passes/pipeline.ts'
const laws = '../src/passes/laws.ts'
const js = '../src/compileJsPipeline.ts'

export default [
  {
    name: 'a machine is lowered twice',
    edits: [
      {
        file: '../src/compileJsPipeline.ts',
        find: '        return Result.succeed(lowerer(annotated, meta))',
        replace:
          '        lowerer(annotated, meta)\n        return Result.succeed(lowerer(annotated, meta))',
      },
    ],
    tests,
  },
  {
    name: 'the pipeline of a machine annotates it twice',
    edits: [
      {
        file: '../src/compileJsPipeline.ts',
        find: '    run: definition => Result.succeed(Pass.annotate(definition)),',
        replace:
          '    run: definition => Result.succeed(Pass.annotate(Pass.annotate(definition).definition)),',
      },
    ],
    tests,
  },
  {
    name: 'the pipeline of a machine runs the front twice',
    edits: [
      {
        file: '../src/compileJsPipeline.ts',
        find: '  machine: over(front, DefinitionFront.machine<AnyMachine>, DefinitionFront.machineTerms).pipe(\n',
        replace:
          '  machine: over(front, DefinitionFront.machine<AnyMachine>, DefinitionFront.machineTerms).pipe(\n    Pipeline.andThen(over(front, DefinitionFront.machine<AnyMachine>, DefinitionFront.machineTerms).passes[0]!),\n',
      },
    ],
    tests,
  },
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
        all: true,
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
    name: 'the lowering of an expression keeps the version it had before its module changed',
    edits: [
      {
        file: js,
        find: 'const meta: PassMeta = { id, version: 11 }',
        replace: 'const meta: PassMeta = { id, version: 10 }',
      },
    ],
    tests,
  },
]
