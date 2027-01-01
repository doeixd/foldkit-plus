/**
 * What every example's step says goes out and comes back: each term of each
 * transition an example exports (a machine's arms among them) is written as an
 * artifact and read back against the step's own Schemas, and the step itself
 * as a bundle where the profile takes it. A term the receiver refuses is one
 * that calls an operation of the example's own, which a reader must be given.
 */
import { readdirSync } from 'node:fs'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, type Node, type Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { wrap } from '@doeixd/metakit/build'
import * as Language from '@doeixd/metakit/language'

type AnyTransition = Transition.Transition<unknown, unknown, unknown, unknown>
const examples = readdirSync(new URL('../src/', import.meta.url), { recursive: true })
  .map(file => String(file).replaceAll('\\', '/'))
  .filter(file => file.endsWith('/index.ts'))
  .map(file => file.slice(0, -'/index.ts'.length))
  .sort()

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null
/** The transitions `value` is or holds as a machine, by name. */
const stepsIn = (name: string, value: unknown): ReadonlyArray<readonly [string, AnyTransition]> => {
  if (!isRecord(value)) return []
  // cast: a value tagged so is one `Transition` made, whatever its Schemas.
  if (value['_tag'] === 'Transition') return [[name, value as unknown as AnyTransition]]
  const { transitions } = value
  return isRecord(transitions)
    ? Object.entries(transitions).flatMap(([arm, step]) => stepsIn(`${name}.${arm}`, step))
    : []
}
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.result(effect))
const viaJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

/**
 * The terms the receiver refuses although an example's step holds them, which
 * may only grow fewer (W12 item 80, "What a receiver still refuses"): all but
 * one read a row's key, a machine's tag or a fold's element by a path with no
 * Schema, which a receiver takes only with `allowUntypedReads`;
 * `RaiseDispute` reads a field of the phase its guard names, which its term
 * alone does not say.
 */
const refusedOf: Readonly<Record<string, ReadonlyArray<string>>> = {
  cart: [
    'AddItem, write items',
    'SetQuantity, write items',
    'CartMachine.AddItem, write items',
    'CartMachine.SetQuantity, write items',
  ],
  'dogfood-booking': [
    'ReserveKeyedSlot, write bookings',
    'RescheduleKeyedSlot, write bookings',
    'PatchBookingStatus, write bookings',
    'CalendarBookMachine.ReserveKeyedSlot, write bookings',
    'CalendarBookMachine.RescheduleKeyedSlot, write bookings',
  ],
  'dogfood-crucible': [
    'EscrowStatesMachine.RaiseDispute, write $',
    'RegisterPortfolioAccount, write accounts',
    'EscrowPortfolioMachine.RegisterPortfolioAccount, write accounts',
    'PatchCompositeBalance, write accounts',
  ],
  'dogfood-dashboard': [
    'AddOrder, write orders',
    'UpdateOrderStatus, write orders',
    'DashboardMachine.AddOrder, write orders',
    'DashboardMachine.UpdateOrderStatus, write orders',
  ],
  'dogfood-docs-folder': [
    'UpdateDecisionStatus, write decisions',
    'UpdateDecisionStatus, write indexEntries',
    'UpdateItemStatus, write items',
    'AddItem, write items',
    'AddDecision, write decisions',
    'AddDecision, write indexEntries',
    'DocsFolderMachine.UpdateDecisionStatus, write decisions',
    'DocsFolderMachine.UpdateDecisionStatus, write indexEntries',
    'DocsFolderMachine.UpdateItemStatus, write items',
    'DocsFolderMachine.AddItem, write items',
    'DocsFolderMachine.AddDecision, write decisions',
    'DocsFolderMachine.AddDecision, write indexEntries',
  ],
  'dogfood-treasury': [
    'ClearingHouseMachine.IssueCall, when',
    'ClearingHouseMachine.PayCall, when',
    'ClearingHouseMachine.ResetCall, when',
    'InsertLot, write lots',
    'PatchLotNotional, write lots',
    'InsertScalarLot, write lots',
    'LotBookMachine.InsertScalarLot, write lots',
  ],
  tictactoe: [
    'Play, when',
    'Play, write phase',
    'Play, write board',
    'Play, write winner',
    'Play, write turn',
    'TicTacToeMachine.Play, when',
    'TicTacToeMachine.Play, write phase',
    'TicTacToeMachine.Play, write board',
    'TicTacToeMachine.Play, write winner',
    'TicTacToeMachine.Play, write turn',
  ],
  tictactoe2x2: [
    'Play, when',
    'Play, write phase',
    'Play, write board',
    'Play, write winner',
    'Play, write turn',
    'TicTacToe2x2Machine.Play, when',
    'TicTacToe2x2Machine.Play, write phase',
    'TicTacToe2x2Machine.Play, write board',
    'TicTacToe2x2Machine.Play, write winner',
    'TicTacToe2x2Machine.Play, write turn',
  ],
}

describe('a step an example makes is read back from its artifact', () => {
  it.each(examples)('%s', async example => {
    const exported: Readonly<Record<string, unknown>> = await import(`../src/${example}/index.ts`)
    const refused: Array<string> = []
    for (const [name, step] of Object.entries(exported).flatMap(([at, value]) =>
      stepsIn(at, value),
    )) {
      const schemas = Option.all({
        state: step.stateSchema,
        input: step.inputSchema,
        supplied: step.suppliedSchema,
      })
      if (Option.isNone(schemas)) continue
      const env = schemas.value
      const terms: ReadonlyArray<readonly [string, Node.Node, boolean]> = [
        ['when', Path.nodeOf(step.when), false],
        ...step.writes.map(
          write => [`write ${Path.format(write.target)}`, Path.nodeOf(write.value), false] as const,
        ),
        ...step.emits.flatMap(emit =>
          emit.fields.map(([field, node]) => [`${emit.tag}.${field}`, node, false] as const),
        ),
        ...Option.toArray(step.ensures).map(term => ['ensures', Path.nodeOf(term), true] as const),
      ]
      for (const [at, node, after] of terms) {
        const where = `${name}, ${at}`
        const wire = await run(Artifact.encodeExpr(wrap(node)))
        if (Result.isFailure(wire)) {
          expect(wire.failure._tag, `${where}: ${String(wire.failure)}`).toBe(
            'UnsupportedNodeError',
          )
          continue
        }
        const decoded = await run(
          Artifact.decodeExpr(viaJson(wire.success), {
            env: { ...env, ...(after ? { next: env.state } : {}) },
            result: Schema.Unknown,
          }),
        )
        if (Result.isFailure(decoded) && decoded.failure._tag === 'ArtifactClaimError') {
          refused.push(where)
        } else if (Result.isFailure(decoded))
          expect(decoded.failure._tag, `${where}: ${JSON.stringify(decoded.failure)}`).toBe(
            'UnknownOperationError',
          )
        else
          expect(await run(Artifact.fingerprint(decoded.success)), where).toEqual(
            await run(Artifact.fingerprint(wrap(node))),
          )
      }
      const profile = Language.safeIntK3
      const bundle = await run(Artifact.encodeTransitionBundle(step, { profile }))
      if (Result.isFailure(bundle)) {
        expect(['BundleRefusedError', 'Unhashable'], name).toContain(bundle.failure._tag)
        continue
      }
      expect(
        await run(Artifact.decodeBundle(viaJson(bundle.success), { env, profile })),
        name,
      ).toEqual(Result.succeed(bundle.success))
    }
    expect(refused).toEqual(refusedOf[example] ?? [])
  })
})
