/**
 * Row 292 D (W12 item 73 (c)), plan rule 24: two readers that answer what a
 * step leaves are held to the reference. The compiled step (`Compile.transition`,
 * printed by `Compile.source` and imported as a page imports it, and
 * `Compile.machine`) is held to `Transition.step` and `Machine.dispatch`;
 * the loaded bundle (`Artifact.encodeLoadable` as a build writes it, and
 * `Artifact.decodeLoadable` as a page receives it, each loaded by
 * `Interpreter.load`) is held to `Transition.step`.
 *
 * They are asked of generated transitions and machines over generated state
 * Schemas (`support/generateTransitions.ts`), of transitions a bundle's slots
 * hold (in `step-readers-loaded.test.ts`, which runs beside this file), and of
 * the boundary shapes' steps (`support/proverBoundaryCases.ts`),
 * from states and inputs drawn by `valuesForSchema`, some the Schemas refuse.
 *
 * An answer is the state left and the records emitted, or the refusal's kind
 * and place. A reader that cannot lower or encode a definition declines it by
 * name (rule 33): counted, never a disagreement. A disagreement must be a
 * known one, keyed by the issue of its class, whose cases list exactly what
 * it covers; each known case must still be found, so the fix shows here. Each
 * shape a reader answered on is counted, and one drawn zero times fails.
 * `pnpm mutate packages/metakit/test/step-readers-conformance.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import {
  constantWriteOf,
  generateMachines,
  generateTransitions,
} from './support/generateTransitions.js'
import { show } from './support/holdLaw.js'
import { boundaryCases, stepsOf, type BoundaryCase } from './support/proverBoundaryCases.js'
import {
  boundary,
  doesNotApply,
  shapeCounts,
  shapes,
  type BoundaryAnswers,
  type Shape,
} from './support/shapes.js'
import {
  answered,
  askTransition,
  attempt,
  expectAgreement,
  fromCompiled,
  fromResult,
  getterStart,
  NoSuppliedSchema,
  seed,
  stepsFor,
  sweep,
} from './support/stepReaders.js'
import { Transition } from '@doeixd/metakit'

const transitions = 400
const constantTransitions = 200
const machines = 80
const boundaryDraws = 110

const transitionShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.pastSafeRange,
  shapes.untakenBranch,
  shapes.schemaRule,
  shapes.nullOntoHeldKey,
  shapes.structCopy,
]

/**
 * The shapes the generated machines draw. Their arms write at depth 0 or 1,
 * where `nullOntoHeldKey` is not drawn, and the lowering declines a whole
 * record copied (`structCopy`) as a check with no plain form; the transitions
 * above draw both, and `Compile.machine` lowers each arm as they are lowered.
 */
const machineShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.pastSafeRange,
  shapes.untakenBranch,
  shapes.schemaRule,
]

/**
 * The boundary shapes the compiled step meets. The loaded readers are asked
 * the same steps, but a bundle's slots hold no `Schema.Any`, `Unknown`,
 * Option, set or keyed list, so the profile declines nearly every family;
 * their shapes are drawn by `generateLoadable`.
 */
const compiledBoundary: BoundaryAnswers = {
  undeclaredShape: shapes.undeclaredShape,
  extraKeys: shapes.extraKeys,
  absentAncestor: doesNotApply(
    "every state of the family holds an Effect Option (`co`), which a page's plain-data step declines by name; the null and absent ancestors are drawn by `generateLoadable`'s `o`",
  ),
  partialKeyedUnderOption: doesNotApply(
    'a step is run on a whole state, never a list known in part',
  ),
  collectionForm: doesNotApply(
    "a page holds a keyed list as its table and no `Set` (`Compile.Held`): the family's `Keyed` and `Set` forms are declined by name",
  ),
  awkwardInRecord: shapes.awkwardInRecord,
  twinSchemas: shapes.twinSchemas,
  foldReadsOwnList: shapes.foldReadsOwnList,
  transportedFact: doesNotApply(
    "the family's state holds a `Schema.declare`, which the lowering declines by name, so every draw is declined",
  ),
  refusalOrder: doesNotApply('the boundary steps write one counter, so no row refuses twice'),
  optionExtraKey: shapes.optionExtraKey,
  plainOption: doesNotApply(
    'a page holds the plain Option form only (`Compile.Held`); the family pairs it with an Effect Option, which is declined by name',
  ),
  opaqueEquality: shapes.opaqueEquality,
  changingGetter: doesNotApply(
    'the boundary families hold no getter whose reads differ; a step copies its state once (`stateCopy`)',
  ),
}

describe('the compiled step and the loaded bundle agree with the reference step', () => {
  it(`on generated transitions (seed ${seed}, ${transitions} + ${constantTransitions} whose writes are constants)`, async () => {
    const result = sweep()
    const drawn = shapeCounts(transitionShapes)
    for (const g of [
      ...generateTransitions(seed, transitions),
      ...generateTransitions(seed + 1, constantTransitions, constantWriteOf),
    ]) {
      const answering = await askTransition(result, g)
      if (answering.includes('Compile.transition')) drawn.drew(...g.shapes)
    }
    expectAgreement(result, ['Compile.transition'], [])
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)

  it(`on generated machines, Compile.machine against Machine.dispatch (seed ${seed}, ${machines})`, async () => {
    const result = sweep()
    const drawn = shapeCounts(machineShapes)
    for (const m of generateMachines(seed, machines, undefined, { emits: true })) {
      const compiled = attempt(() => Compile.machine(m.machine))
      if (Result.isFailure(compiled)) {
        result.declined('Compile.machine')
        continue
      }
      const admits = Schema.is(m.stateSchema)
      let any = false
      for (const state of m.states) {
        for (const arm of m.arms) {
          for (const input of arm.inputs.slice(0, 4)) {
            const message = { _tag: arm.tag, input }
            const asked = result.compare({
              reader: 'Compile.machine',
              where: m.label,
              state,
              input: message,
              admitted: admits(state),
              want: fromResult(Machine.dispatch(m.machine, state, message)),
              got: answered(() => fromCompiled(compiled.success(state, message))),
            })
            any = asked || any
          }
        }
      }
      if (any) drawn.drew(...m.shapes)
    }
    expectAgreement(result, ['Compile.machine'], [])
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)

  it(`on the boundary shapes' steps, from every state a case holds (seed ${seed}, ${boundaryDraws} draws)`, async () => {
    const result = sweep()
    const drawn = shapeCounts(boundary(compiledBoundary))
    const ask = async <T extends { readonly k: number }>(c: BoundaryCase<T>) => {
      const held = [...c.states, ...c.outside]
      for (const [name, step] of Object.entries(stepsOf(c, c.goal))) {
        const label = `${c.family} ${name}`
        for (const [reader, run] of await stepsFor(step, {
          state: c.schema,
          input: NoSuppliedSchema,
        })) {
          if (Result.isFailure(run)) {
            result.declined(reader)
            continue
          }
          for (const { state, shapes: holds } of held) {
            const asked = result.compare({
              reader,
              where: label,
              state,
              input: {},
              admitted: Schema.is(c.schema)(state),
              want: fromResult(Transition.step(step, state, {})),
              got: answered(() => run.success(state, {})),
            })
            if (asked && reader === 'Compile.transition') drawn.drew(...holds)
          }
        }
      }
    }
    for (const open of boundaryCases(seed, boundaryDraws)) await open(ask)
    expectAgreement(result, ['Compile.transition'], [getterStart])
    expect(drawn.missing(), show(drawn.report())).toEqual([])
  }, 300_000)
})
