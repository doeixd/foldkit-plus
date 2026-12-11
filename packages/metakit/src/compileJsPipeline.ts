/**
 * `Compile`'s JavaScript lowering as pipelines: annotate, then lower to a
 * `J.Module`, and `printModulePass` as the ending that prints one. A lowerer
 * reads where the definition holds Options, sets and keyed lists from its
 * Held fact (`passes/held.ts`), worked out once per annotated definition, and
 * reads no Schema itself. A lowerer's `Unlowerable` becomes a
 * `LowerUnsupportedError` inside the pipeline, and `orThrowUnlowerable` turns
 * it back at `Compile`'s door.
 */
import { Result } from 'effect'
import { printModule, type Module } from './compileJs.js'
import { lowerExpression, lowerMachine, lowerTransition } from './compileLower.js'
import { Unlowerable } from './compileScope.js'
import type { Machine } from './machineTypes.js'
import type { Node } from './node.js'
import { LowerUnsupportedError, type PassMeta } from './passes/error.js'
import * as Pass from './passes/pass.js'
import * as Pipeline from './passes/pipeline.js'
import type { Transition } from './transitionShape.js'

// any: a transition is invariant in its types, and lowering reads its parts whatever they are
type AnyTransition = Transition<any, any, any, any>
type AnyMachine = Machine<unknown, Readonly<Record<string, unknown>>>

const annotate = <Def>(id: string) =>
  Pass.sync<Def, Pass.Annotated<Def>>({
    id,
    version: 1,
    kind: 'annotate',
    run: definition => Result.succeed(Pass.annotate(definition)),
  })

const lower = <Def>(id: string, lowerer: (annotated: Pass.Annotated<Def>) => Module) => {
  const meta: PassMeta = { id, version: 1 }
  return Pass.sync<Pass.Annotated<Def>, Module, LowerUnsupportedError>({
    ...meta,
    kind: 'lower',
    run: annotated => {
      try {
        return Result.succeed(lowerer(annotated))
      } catch (error) {
        if (!(error instanceof Unlowerable)) throw error
        return Result.fail(
          new LowerUnsupportedError({
            target: 'js',
            pass: meta,
            parts: [{ at: error.at, detail: error.detail }],
          }),
        )
      }
    },
  })
}

export const annotateTransitionPass = annotate<AnyTransition>('metakit.annotate.transition')
export const annotateMachinePass = annotate<AnyMachine>('metakit.annotate.machine')
export const annotateExprPass = annotate<Node>('metakit.annotate.expr')

export const lowerTransitionPass = lower<AnyTransition>(
  'metakit.js.lowerTransition',
  lowerTransition,
)
export const lowerMachinePass = lower<AnyMachine>('metakit.js.lowerMachine', annotated =>
  lowerMachine(annotated),
)
export const lowerMachineClientPass = lower<AnyMachine>(
  'metakit.js.lowerMachineClient',
  annotated => lowerMachine(annotated, { clientOnly: true }),
)
export const lowerExprPass = lower<Node>('metakit.js.lowerExpr', lowerExpression)

/** The ending that prints a `J.Module` as ES module source. */
export const printModulePass = Pass.sync<Module, string>({
  id: 'metakit.js.printModule',
  version: 1,
  kind: 'emit',
  run: program => Result.succeed(printModule(program)),
})

export const jsTransitionPipeline = Pipeline.start(annotateTransitionPass).pipe(
  Pipeline.andThen(lowerTransitionPass),
)
export const jsMachinePipeline = Pipeline.start(annotateMachinePass).pipe(
  Pipeline.andThen(lowerMachinePass),
)
export const jsMachineClientPipeline = Pipeline.start(annotateMachinePass).pipe(
  Pipeline.andThen(lowerMachineClientPass),
)
export const jsExprPipeline = Pipeline.start(annotateExprPass).pipe(Pipeline.andThen(lowerExprPass))

/** The lowered module, or the `Compile.Unlowerable` `Compile` has always thrown. */
export const orThrowUnlowerable = (
  outcome: Result.Result<Module, LowerUnsupportedError>,
): Module => {
  if (Result.isSuccess(outcome)) return outcome.success
  const [first] = outcome.failure.parts
  throw new Unlowerable({ at: first.at, detail: first.detail })
}
