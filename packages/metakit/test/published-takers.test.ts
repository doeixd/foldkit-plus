/**
 * Every published function that takes a `Transition` meets a copy a caller
 * made of one: a spread, a spread with the guard of another, an object with
 * its prototype and a proxy over it. A copy carries checks that were not built
 * with its writes, so each function refuses it by name.
 *
 * The functions are the ones the checker finds a transition in the parameters
 * of, by its name or because one may be given there (`publishedTakers`). A new
 * one is in no row here and fails the first test until it has a call of its own.
 *
 * What MetaKit makes of a transition is one: a front's rewrite and a copy that
 * carries a reader are answered for as the transition is.
 */
import { describedPath } from '../src/build.js'
import * as Abstract from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Build from '@doeixd/metakit/build'
import * as Change from '@doeixd/metakit/change'
import * as Compile from '@doeixd/metakit/compile'
import * as CompileStored from '@doeixd/metakit/compile/stored'
import * as Conformance from '@doeixd/metakit/conformance'
import * as History from '@doeixd/metakit/history'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Key from '@doeixd/metakit/key'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { Pass, Pipeline } from '@doeixd/metakit/pass'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as Temporal from '@doeixd/metakit/temporal'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import { Arr, Expr, Node, Num, Path, Transition } from '@doeixd/metakit'
import { Cause, Effect, Exit, Layer, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { publishedTakers } from './support/publishedTakers.js'
import { Text } from './support/textWriter.js'

const Row = Schema.Struct({ n: Schema.Int })
const Given = Schema.Struct({ n: Schema.Int })
const step = Transition.make({
  state: Row,
  input: Given,
  apply: ({ state, input }) => [Transition.set(state.n, input.n)],
})
const other = Transition.make({
  state: Row,
  input: Given,
  when: ({ input }) => Num.gt(input.n, 0),
  apply: ({ state, input }) => [Transition.set(state.n, input.n)],
})
type Step = typeof step
/** `step` as an arm, for what takes no transition a machine has not named. */
const arm = Machine.make({ state: Row, transitions: { Set: step } }).transitions.Set

/** A copy of a transition, with the type of what it copies. */
type Copy = <T extends object>(transition: T) => T

/** The copies a caller can make. */
const copies: Readonly<Record<string, Copy>> = {
  'a spread': transition => ({ ...transition }),
  'a spread with the guard of another': transition =>
    Object.assign({ ...transition }, { when: other.when }),
  'an object with its prototype': transition => Object.create(transition),
  'a proxy over it': transition => new Proxy(transition, {}),
}

/** A front that gives a new node for each term it is handed, which says the same. */
const anew = Pipeline.start(
  Pass.rewrite({
    id: 'test.anew',
    version: 1,
    rewrite: (node: Node.Node) =>
      Node.$is('Path')(node)
        ? describedPath({ ...node })
        : Node.$is('Rows')(node)
          ? Node.Rows({ ...node })
          : node,
  }),
)
const Slot = Kit.readerSlot<() => string>()('test/published-takers')

/** What MetaKit makes of a transition. */
const own: Readonly<Record<string, Copy>> = {
  'the transition itself': transition => transition,
  'one a front rewrote': transition => {
    // cast: a `Copy` is given transitions alone here
    const rewritten = Compile.Front.transition(anew, transition as unknown as Step)
    if (Object.is(rewritten, transition)) throw new Error('the front rewrote nothing')
    return rewritten as unknown as typeof transition
  },
  'one that carries a reader': transition => Kit.carry(transition, Slot, () => 'read'),
}

const Item = Schema.Struct({ shelf: Schema.Int, id: Schema.Int, qty: Schema.Int })
const Items = Arr.keyed(
  Item,
  Key.by(item => [item.shelf, item.id]),
)
const setQty = Transition.make({
  state: Schema.Struct({ items: Items }),
  input: Schema.Struct({ key: Schema.Tuple([Schema.Int, Schema.Int]), qty: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.patch(state.items, input.key, () => ({ qty: input.qty })),
  ],
})
const items = Result.getOrThrow(Sql.toKeyedTable('items', Items, { dialect: 'postgres' }))
const contract = Transition.contract({ state: Row, input: Given })
const profile = Language.safeIntK3
const outer = Path.from(Schema.Struct({ row: Row }))
const [state, input] = [{ n: 1 }, { n: 2 }]
const bundle = await Effect.runPromise(Artifact.encodeTransitionBundle(step, { profile }))

/** `given` as an index entry a caller changed, past `Definition.transition`. */
const indexed = (given: Step): ReadonlyArray<Tooling.DefinitionEntry> => {
  const entry = Tooling.Definition.transition(Kit.refs('Takers', { step }).step)
  return [Object.assign({ ...entry }, { transition: given })]
}

const calls: Readonly<Record<string, (given: Step, as: Copy) => unknown>> = {
  '/#Transition.can': t => Transition.can(t, { state, input }),
  '/#Transition.evaluateStep': t => Transition.evaluateStep(t, state, input, []),
  '/#Transition.explain': t => Transition.explain(t, { state, input }),
  '/#Transition.declaresSupplied': t => Transition.declaresSupplied(t),
  '/#Transition.footprint': t => Transition.footprint(t),
  '/#Transition.lazy': t => Effect.promise(() => Transition.lazy(async () => t).resolve()),
  '/#Transition.lift': t => Transition.lift(outer.row, t),
  '/#Transition.readingNodes': t => Transition.readingNodes(t),
  '/#Transition.refusal': t => Transition.refusal(t, { state, input }),
  '/#Transition.run': t => Transition.run(t, state, input),
  '/#Transition.step': t => Transition.step(t, state, input),
  '/#Transition.stepWith': t => Transition.stepWith((_, env) => env, t, state, input, undefined),
  '/abstract#Abstract.checkGoal': t =>
    Abstract.Abstract.checkGoal(Row, t, { goal: Expr.lit(true) }),
  '/abstract#Abstract.checkTransition': t => Abstract.Abstract.checkTransition(Row, t),
  '/artifact#machineHashes': t =>
    Artifact.machineHashes({ stateSchema: Row, start: Option.none(), transitions: { Set: t } }),
  '/artifact#transitionHashes': t => Artifact.transitionHashes(t),
  '/artifact#encodeLoadable': t => Artifact.encodeLoadable(t, { profile }),
  '/artifact#encodeTransitionBundle': t => Artifact.encodeTransitionBundle(t, { profile }),
  '/build#admission': t => Build.admission(t, 'Input', input),
  '/change#plan': t => Change.plan(t, Path.from(Row).n),
  '/change#plans': t => Change.plans({ transitions: [step, t], values: [Path.from(Row).n] }),
  '/compile#transition': t => Compile.transition(t),
  '/compile/stored#transition': t => CompileStored.transition(t),
  '/conformance#bundleVectors': t =>
    Conformance.bundleVectors(t, bundle, [{ state, input, supplied: {} }]),
  '/conformance#checkTransitionMutants': t => Conformance.checkTransitionMutants(Row, t),
  '/conformance#lawObligations': t => Conformance.lawObligations(t, []),
  '/conformance#mutantsOfTransition': t => Conformance.mutantsOfTransition(t),
  '/conformance#proveTransitionEquivalent': t =>
    Conformance.proveTransitionEquivalent(Row, step, t),
  // Of the interface, which the memory backend implements.
  '/interpreter#InterpreterBackend.step': t => Interpreter.memoryBackend.step(t, state, input),
  '/interpreter#memoryBackend.step': t => Interpreter.memoryBackend.step(t, state, input),
  '/interpreter#run': t => Interpreter.run(t, state, input),
  '/interpreter#step': t => Interpreter.step(t, state, input),
  '/history#verifyContract': t =>
    History.verifyContract(
      contract,
      t,
      History.authorContract(contract, state).send(input, History.Expect.admitted()).done(),
    ),
  '/compile#Front.transition': t => Compile.Front.transition(Kit.Front.standard, t),
  '/compile#Front.transitionTerms': t => Compile.Front.transitionTerms(t),
  '/machine#attach': t =>
    Machine.attach(
      Machine.make({ state: Row, transitions: { Own: other } }),
      'a/',
      Machine.make({ state: Row, transitions: { Set: t } }),
    ),
  '/machine#compose': t => Machine.compose({ state: Row, transitions: { Set: t } }),
  // What `Machine.make` calls for a machine of named states.
  '/machine#States.[lowerStates]': (_, as) =>
    Machine.make({
      states: Machine.states({ Idle: { n: Schema.Int } }),
      transitions: ({ on, state: at }) => ({
        Go: as(
          on(Given)
            .from(at.Idle)
            .to(at.Idle, ({ input: sent }) => ({ n: sent.n })),
        ),
      }),
    }),
  '/machine#internal': t => Machine.internal(t),
  '/machine#lazyChild': t =>
    Effect.promise(() =>
      Machine.lazyChild<typeof Row.Type, Machine.LazyMachineLike<typeof Row.Type>>('a/', async () =>
        Machine.make({ state: Row, transitions: { Set: t } }),
      ).resolve(),
    ),
  '/machine#make': t => Machine.make({ state: Row, transitions: { Set: t } }),
  '/machine#records': t => Machine.records(t),
  '/machine#stepObserved': t => Machine.stepObserved(t, state, input),
  '/pairs#commutes': t => Pairs.commutes(step, t),
  '/pairs#idempotent': t => Pairs.idempotent(t),
  '/prove#implements': t => Prove.implements(contract, t),
  '/prove#transition': t => Prove.transition(Row, t),
  '/sql#toUpdate': t => Sql.toUpdate('row', t, input),
  '/sql#toKeyedUpdate': (_, as) => Sql.toKeyedUpdate(items, as(setQty), { key: [1, 2], qty: 1 }),
  '/sql/stored#toUpdate': t => SqlStored.toUpdate('row', t, input),
  '/sql/writer#SqlStatements.toUpdate': t => Text.toUpdate(t, input, null),
  '/tooling#Definition.machine': t =>
    Tooling.Definition.machine(
      Kit.refs('Takers', {
        m: { stateSchema: Row, start: Option.none(), transitions: { Set: t } },
      }).m,
    ),
  '/tooling#Definition.transition': t =>
    Tooling.Definition.transition(Kit.refs('Takers', { step: t }).step),
  '/tooling#layer': t => Effect.scoped(Effect.asVoid(Layer.build(Tooling.layer(indexed(t))))),
  '/tooling#makeIndex': t => Effect.asVoid(Tooling.makeIndex(indexed(t))),
  '/tooling#manifest': t => Tooling.manifest(indexed(t)),
  '/tooling#obligations': t => Tooling.obligations(indexed(t)),
  '/tooling/verify#diffDirection': t =>
    ToolingVerify.diffDirection(indexed(step), indexed(t), { totalTimeoutMs: 2_000 }),
  '/temporal#narrow': (_, as) => Temporal.narrow(as(arm), { input: Given }),
}

const said = (value: unknown): string => {
  if (Result.isResult(value)) return Result.isFailure(value) ? String(value.failure) : 'success'
  return JSON.stringify(value) ?? String(value)
}

/** What a call says: the message it throws, the failure it gives, or its answer. */
const answer = async (call: () => unknown): Promise<string> => {
  try {
    const given = call()
    if (!Effect.isEffect(given)) return said(given)
    const exit = await Effect.runPromiseExit(
      (given as Effect.Effect<unknown, unknown, Artifact.EvidenceStore>).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    return Exit.isSuccess(exit) ? said(exit.value) : Cause.pretty(exit.cause)
  } catch (error) {
    return String(error)
  }
}

/** What takes the parts of a transition to build one: a copy with a part changed is what it is given. */
const builders = ['/#Transition.assemble']

/**
 * What a transition is handed to under a type that says nothing of it. Each
 * makes a transition again of the one given, or answers whether it is one.
 */
const untyped: Readonly<Record<string, (given: Step) => unknown>> = {
  '/#Transition.isTransition': t => Transition.isTransition(t),
  '/kit#carry': t => Transition.isTransition(Kit.carry(t, Slot, () => 'read')),
}

describe('a published function that takes a transition', () => {
  it('has a call here', () => {
    const { takes, anything } = publishedTakers({
      named: ['Transition', 'AnyTransition', 'TransitionDefinition'],
      every: 'passes/frontDefinition.ts#AnyTransition',
    })
    expect([...Object.keys(calls), ...builders].sort()).toEqual(takes)
    expect(anything).toEqual(expect.arrayContaining(Object.keys(untyped)))
    // It asks the type checker of every published module.
  }, 60_000)

  it.each(
    Object.entries(untyped).flatMap(([name, call]) =>
      Object.entries(copies).map(([kind, copy]) => ({ name, kind, call, copy })),
    ),
  )('$name makes no transition of $kind', ({ call, copy }) => {
    expect([call(step), call(copy(step))]).toEqual([true, false])
  })

  it.each(
    Object.entries(calls).flatMap(([name, call]) =>
      Object.entries(copies).map(([kind, copy]) => ({ name, kind, call, copy })),
    ),
  )('$name refuses $kind', async ({ call, copy }) => {
    expect(await answer(() => call(copy(step), copy))).toContain('of this copy of MetaKit')
  })

  it('refuses a copy when it is called, before a check of the copy is run', async () => {
    for (const copy of Object.values(copies)) {
      const given = copy(step)
      // Its own check refuses this input: a copy that got as far would answer with that.
      const wrong = { n: 0.5 }
      expect(await answer(() => SqlStored.toUpdate('row', step, wrong))).toContain('Refused')
      expect(await answer(() => SqlStored.toUpdate('row', given, wrong))).toContain(
        'of this copy of MetaKit',
      )
      const values = [Path.from(Row).n] as const
      expect(() => Change.plans({ transitions: [step], values })).not.toThrow()
      expect(() => Change.plans({ transitions: [given], values })).toThrow(
        'of this copy of MetaKit',
      )
    }
  })

  it.each(
    Object.entries(calls).flatMap(([name, call]) =>
      Object.entries(own).map(([kind, copy]) => ({ name, kind, call, copy })),
    ),
  )('$name answers for $kind', async ({ call, copy }) => {
    expect(await answer(() => call(copy(step), copy))).toBe(
      await answer(() => call(step, transition => transition)),
    )
    expect(await answer(() => call(step, transition => transition))).not.toContain(
      'of this copy of MetaKit',
    )
  })
})
