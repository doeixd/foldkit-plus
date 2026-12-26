const tests = ['packages/metakit/test/interpreter.test.ts']
const backend = '../src/interpreterBackend.ts'

export default [
  ...['Expr.evalResult(expr, env, reading)', 'runChecked(fn, args, reading)'].map(call => ({
    name: 'a memory backend runs ' + call + ' before execution',
    edits: [
      {
        file: backend,
        find: 'Effect.suspend(() => Effect.fromResult(' + call + '))',
        replace: 'Effect.fromResult(' + call + ')',
      },
    ],
    tests,
  })),
  {
    name: 'a memory backend takes the step before execution',
    edits: [
      {
        file: backend,
        find: 'Effect.flatMap(Effect.fromResult(stepForeign(callerOptions)), given => {',
        replace: 'Effect.fromResult(Result.flatMap(stepForeign(callerOptions), given => {',
      },
      {
        file: backend,
        find: 'return Effect.fromResult(Transition.step(transition, state, input, ...callArgs))\n      })',
        replace: 'return Transition.step(transition, state, input, ...callArgs)\n      }))',
      },
    ],
    tests,
  },
  {
    name: 'a rejected configuration throws before the layer is built',
    edits: [
      {
        file: '../src/interpreterLayers.ts',
        find: 'return Layer.effect(Interpreter, Effect.die(defect))',
        replace: 'throw defect',
      },
    ],
    tests,
  },
]
