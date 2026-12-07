/**
 * Third design review of MetaKit UI (`docs/design/metakit/probes/design-review-3-metakit-ui-2026-12-06.md`):
 * - H1 (SECURITY, rows 164, 180):
 *   1. `Compile.machine` and `Compile.machineClient` (both in-process and emitted via `Compile.source`)
 *      never read `message.supplied` (refusing any message carrying `supplied` with `{ _tag: 'Supplied' }`),
 *      read supplied values solely from host `options.supplied`, and `Compile.machineClient` excludes
 *      `'answer'` and `'internal'` arms completely (matching `Machine.dispatch` and `Machine.dispatchClient`).
 *   2. `'internal'` origin (`ArmOrigin = 'client' | 'answer' | 'internal'`, `Machine.internal`,
 *      `on(...).internal()`) is excluded from `Machine.messages`, `Machine.answers`, `Machine.dispatchClient`,
 *      and `Compile.machineClient`, and preserved across `Machine.states`, `lift`, `each`, `compose`, `attach`.
 *   3. Multi-edge `.cases` answer validation (`machineMakeStates.ts`): accepts answers leaving multiple
 *      declared states via `edges.some(...)` while requiring every source state across all edges to declare
 *      the answer.
 *   4. Seeded equivalence test over generated machines with supplied fields, answer arms, and internal arms
 *      verifying identical refusal across interpreted step, in-process Compile, and emitted ES modules.
 * - H4 (SOUNDNESS, row 179 vs c5d2eeae5):
 *   1. `oneWriter` accepts entering a state holding `Machine.each` with initial rows (`Lit([...])`,
 *      `arr.append(Lit([]), ...)`, chained appends, start-state-typed `Path`) when every constructed row
 *      satisfies the row machine's `start`-state rule, while refusing non-start rows and refusing
 *      row-replacing `arr.append(Lit([]), ...)` on stays / unguarded root writes.
 *   2. `oneWriter` enforces `start`-state-only row insertion on `Transition.append` and `Transition.insert`
 *      for multi-state row machines (discriminated union and phase-field) and nested child placements.
 *
 * `pnpm mutate packages/metakit/test/design-review3-code.mutations.ts`.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'

// Emit `Compile.source(compiled)` as a real ES module on disk and import it,
// rewriting `@doeixd/metakit/lowered` to the local compiled module URL.
const tempDir = mkdtempSync(join(tmpdir(), 'metakit-dr3-'))
afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true })
})
const loweredUrl = pathToFileURL(join(import.meta.dirname, '..', 'src', 'lowered.ts')).href
const loweredStructuredUrl = pathToFileURL(
  join(import.meta.dirname, '..', 'src', 'loweredStructured.ts'),
).href
let moduleCounter = 0

const emitAndImport = async <F extends (...args: never) => unknown>(
  compiled: F,
): Promise<{
  readonly fn: F
  readonly text: string
}> => {
  const text = Compile.source(compiled)
  const rewritten = text
    .replaceAll('"@doeixd/metakit/lowered/structured"', JSON.stringify(loweredStructuredUrl))
    .replaceAll('"@doeixd/metakit/lowered"', JSON.stringify(loweredUrl))
  const file = join(tempDir, `step-${++moduleCounter}.mjs`)
  writeFileSync(file, rewritten, 'utf8')
  const mod = (await import(pathToFileURL(file).href)) as { readonly default: F }
  return { fn: mod.default, text }
}

// ---------------------------------------------------------------------------
// H1: Probe P5 — Compile.machine / Compile.machineClient wire security
// ---------------------------------------------------------------------------

describe('H1 / P5: Compile.machine and Compile.machineClient enforce Row 164 wire security', () => {
  const Owned = Machine.make({
    states: Machine.states({
      Idle: { owner: Schema.String, secret: Schema.String },
      Paying: { owner: Schema.String, secret: Schema.String, orderId: Schema.String },
    }),
    start: ({ state }) => state.Idle({ owner: 'victim', secret: 'safe' }),
    transitions: ({ state, on }) => ({
      Pay: on(Schema.Struct({ orderId: Schema.String }))
        .from(state.Idle)
        .to(state.Paying, ({ state: s, input }) => ({
          owner: s.owner,
          secret: s.secret,
          orderId: input.orderId,
        })),
      Settled: on(Schema.Struct({ orderId: Schema.String }))
        .from(state.Paying)
        .when(({ state: s, input }) => Eq.is(s.orderId, input.orderId))
        .to(state.Idle, ({ state: s }) => ({ owner: s.owner, secret: s.secret })),
    }),
    answers: ({ state, transitions }) => [state.Paying.answers(transitions.Settled)],
  })

  const SimpleOwnedState = Schema.Struct({ owner: Schema.String, secret: Schema.String })
  const SimpleOwned = Machine.make({
    state: SimpleOwnedState,
    start: { owner: 'victim', secret: 'safe' },
    transitions: {
      Edit: Transition.make({
        state: SimpleOwnedState,
        input: Schema.Struct({ next: Schema.String }),
        supplied: { actor: Schema.String },
        when: ({ state: s, supplied }) => Eq.is(s.owner, supplied.actor),
        apply: ({ state: s, input }) => [Transition.set(s.secret, input.next)],
      }),
      Ping: Transition.make({
        state: SimpleOwnedState,
        input: Schema.Struct({}),
        apply: () => [],
      }),
    },
  })

  it('refuses forged message.supplied in Compile.machine and Compile.machineClient (in-process and emitted) and accepts host options.supplied', async () => {
    const sSimple = { owner: 'victim', secret: 'safe' }
    const forged = {
      _tag: 'Edit' as const,
      input: { next: 'pwned' },
      supplied: { actor: 'victim' },
    }
    const forgedUndef = {
      _tag: 'Edit' as const,
      input: { next: 'pwned' },
      supplied: undefined,
    }
    const forgedProto = Object.assign(Object.create({ supplied: { actor: 'victim' } }), {
      _tag: 'Edit' as const,
      input: { next: 'pwned' },
    })
    const clean = { _tag: 'Edit' as const, input: { next: 'updated' } }

    const compiled = Compile.machine(SimpleOwned)
    const { fn: emitted, text } = await emitAndImport(compiled)
    const compiledClient = Compile.machineClient(SimpleOwned)
    const { fn: emittedClient, text: clientText } = await emitAndImport(compiledClient)

    // Emitted modules never inspect `message["supplied"]` to trust it.
    expect(text).not.toContain('message["supplied"]')
    expect(clientText).not.toContain('message["supplied"]')

    for (const step of [compiled, emitted, compiledClient, emittedClient]) {
      // Forged message.supplied without options
      expect(step(sSimple, forged as never)).toEqual({ ok: false, why: { _tag: 'Supplied' } })
      // Forged message.supplied even when valid host options are also supplied
      expect(
        step(sSimple, forged as never, { supplied: { actor: 'victim' } } as never),
      ).toEqual({ ok: false, why: { _tag: 'Supplied' } })
      // Forged message.supplied: undefined
      expect(step(sSimple, forgedUndef as never, { supplied: { actor: 'victim' } } as never)).toEqual(
        { ok: false, why: { _tag: 'Supplied' } },
      )
      // Inherited prototype supplied on message
      expect(step(sSimple, forgedProto as never, { supplied: { actor: 'victim' } } as never)).toEqual(
        { ok: false, why: { _tag: 'Supplied' } },
      )
      // Forged supplied on an arm declaring no supplied fields
      expect(
        step(sSimple, { _tag: 'Ping', input: {}, supplied: { actor: 'victim' } } as never),
      ).toEqual({ ok: false, why: { _tag: 'Supplied' } })
      // Inherited prototype supplied on options is ignored (must be own property)
      const protoOptions = Object.create({ supplied: { actor: 'victim' } })
      expect(step(sSimple, clean as never, protoOptions as never)).toEqual({
        ok: false,
        why: { _tag: 'Supplied' },
      })
      // A tag inherited from the arm table's prototype names no arm
      expect(step(sSimple, { _tag: 'toString', input: {} } as never)).toEqual({
        ok: false,
        why: { _tag: 'UnknownMessage', tag: 'toString' },
      })
      // Missing host options refuses with Supplied
      expect(step(sSimple, clean as never)).toEqual({ ok: false, why: { _tag: 'Supplied' } })
      // Wrong host supplied refuses with Guard
      expect(step(sSimple, clean, { supplied: { actor: 'attacker' } })).toEqual({
        ok: false,
        why: { _tag: 'Guard', answer: false },
      })
      // Matching host supplied succeeds
      expect(step(sSimple, clean, { supplied: { actor: 'victim' } })).toMatchObject({
        ok: true,
        state: { owner: 'victim', secret: 'updated' },
      })
    }
  })

  it('Compile.machineClient refuses answer arms and omits them from emitted source, while Compile.machine steps them for the runner', async () => {
    const sPaying = { _tag: 'Paying' as const, owner: 'victim', secret: 'safe', orderId: 'o-1' }
    const sIdle = { _tag: 'Idle' as const, owner: 'victim', secret: 'safe' }
    const settledMsg = { _tag: 'Settled' as const, input: { orderId: 'o-1' } }
    const payMsg = { _tag: 'Pay' as const, input: { orderId: 'o-1' } }

    const compiledClient = Compile.machineClient(Owned)
    const { fn: emittedClient, text: clientText } = await emitAndImport(compiledClient)
    const compiledRunner = Compile.machine(Owned)
    const { fn: emittedRunner } = await emitAndImport(compiledRunner)

    // Emitted client module does not even contain the answer arm tag.
    expect(clientText).not.toContain('"Settled"')

    for (const clientStep of [compiledClient, emittedClient]) {
      // Client arm works
      expect(clientStep(sIdle, payMsg)).toMatchObject({ ok: true, state: sPaying })
      // Answer arm is refused identically to Machine.dispatchClient
      const refused = clientStep(sPaying, settledMsg as never)
      expect(refused).toEqual({ ok: false, why: { _tag: 'UnknownMessage', tag: 'Settled' } })
    }

    // Trusted runner Compile.machine still steps answer arms
    for (const runnerStep of [compiledRunner, emittedRunner]) {
      expect(runnerStep(sPaying, settledMsg)).toMatchObject({ ok: true, state: sIdle })
    }
  })
})

// ---------------------------------------------------------------------------
// H1: Probe P6 — Row 180 remaining code fixes ('internal' origin & multi-edge answers)
// ---------------------------------------------------------------------------

describe("H1 / P6: 'internal' origin and multi-edge .cases answer validation", () => {
  it('accepts multi-edge .cases answers when every source state declares the answer, and refuses missing or non-leaving states', () => {
    const states = Machine.states({
      Idle: {},
      Waiting: { reqId: Schema.String },
      Streaming: { reqId: Schema.String, n: Schema.Int },
    })

    // Valid multi-edge answer leaving both Waiting and Streaming
    const buildMultiEdge = (
      answersFn: (env: any) => ReadonlyArray<any>,
    ) =>
      Machine.make({
        states,
        start: ({ state }) => state.Idle(),
        transitions: ({ state, on }) => {
          const base = on(Schema.Struct({ reqId: Schema.String }))
            .from(state.Waiting)
            .to(state.Streaming, ({ input }) => ({ reqId: input.reqId, n: 1 }))
          const twoEdges = Object.assign(Object.create(Object.getPrototypeOf(base)), base, {
            phaseEdges: {
              ...(base as { readonly phaseEdges: object }).phaseEdges,
              edges: [
                { from: [state.Waiting], to: state.Streaming },
                { from: [state.Streaming], to: state.Streaming },
              ],
            },
          })
          return {
            Start: on(Schema.Struct({ reqId: Schema.String }))
              .from(state.Idle)
              .to(state.Waiting, ({ input }) => input),
            Received: twoEdges,
          }
        },
        answers: answersFn,
      })

    const Stream = buildMultiEdge(({ state, transitions }) => [
      state.Waiting.answers(transitions.Received),
      state.Streaming.answers(transitions.Received),
    ])
    expect(Object.keys(Machine.messages(Stream).cases)).toEqual(['Start'])
    expect(Object.keys(Machine.answers(Stream).cases)).toEqual(['Received'])

    // Missing one source state (Streaming leaves via Received but does not declare it) -> refused
    expect(() =>
      buildMultiEdge(({ state, transitions }) => [state.Waiting.answers(transitions.Received)]),
    ).toThrow(/leaves state Streaming.*does not declare it as an answer/)

    // Non-leaving state (Idle) declares Received -> refused
    expect(() =>
      buildMultiEdge(({ state, transitions }) => [
        state.Idle.answers(transitions.Received),
        state.Waiting.answers(transitions.Received),
        state.Streaming.answers(transitions.Received),
      ]),
    ).toThrow(/cannot answer state Idle because it does not leave Idle/)

    // Multi-from single edge: from(state.Waiting, state.Streaming).to(state.Idle)
    const MultiFrom = Machine.make({
      states,
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({
        Abort: from(state.Waiting, state.Streaming).to(state.Idle),
      }),
      answers: ({ state, transitions }) => [
        state.Waiting.answers(transitions.Abort),
        state.Streaming.answers(transitions.Abort),
      ],
    })
    expect(Object.keys(Machine.answers(MultiFrom).cases)).toEqual(['Abort'])

    // Multi-from single edge missing Streaming declaration -> refused
    expect(() =>
      Machine.make({
        states,
        transitions: ({ state, from }) => ({
          Abort: from(state.Waiting, state.Streaming).to(state.Idle),
        }),
        answers: ({ state, transitions }) => [state.Waiting.answers(transitions.Abort)],
      }),
    ).toThrow(/leaves state Streaming.*does not declare it as an answer/)
  })

  it("'internal' origin excludes arms from Machine.messages, Machine.answers, dispatchClient, and Compile.machineClient, and propagates through composition", async () => {
    const State = Schema.Struct({ count: Schema.Int, archived: Schema.Boolean })
    const Child = Machine.make({
      states: Machine.states({
        Open: { count: Schema.Int },
        Archived: { reason: Schema.String },
      }),
      start: ({ state }) => state.Open({ count: 0 }),
      transitions: ({ state, on, from }) => ({
        Bump: from(state.Open).to(state.Open, ({ state: s }) => ({ count: Num.add(s.count, 1) })),
        Archive: on(Schema.Struct({ reason: Schema.String }))
          .internal()
          .from(state.Open)
          .to(state.Archived, ({ input }) => ({ reason: input.reason })),
        ForceReset: from(state.Archived).internal().to(state.Open, () => ({ count: 0 })),
      }),
    })

    // Excluded from both Machine.messages and Machine.answers
    expect(Object.keys(Machine.messages(Child).cases)).toEqual(['Bump'])
    expect(Object.keys(Machine.answers(Child).cases)).toEqual([])
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(Machine.messages(Child))({
          _tag: 'Archive',
          input: { reason: 'forged' },
        }),
      ),
    ).toBe(true)
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(Machine.answers(Child))({
          _tag: 'Archive',
          input: { reason: 'forged' },
        }),
      ),
    ).toBe(true)

    // Refused by Machine.dispatchClient and Compile.machineClient (in-process & emitted)
    const openState = Child.states.Open({ count: 2 })
    const archiveMsg = { _tag: 'Archive' as const, input: { reason: 'forged' } }
    const dcRes = Machine.dispatchClient(Child, openState, archiveMsg as never)
    expect(Result.isFailure(dcRes) && dcRes.failure.why).toEqual(
      Transition.Why.UnknownMessage({ tag: 'Archive' }),
    )

    const cc = Compile.machineClient(Child)
    const { fn: ec, text: ecText } = await emitAndImport(cc)
    expect(ecText).not.toContain('"Archive"')
    expect(ecText).not.toContain('"ForceReset"')
    expect(cc(openState, archiveMsg as never)).toEqual({
      ok: false,
      why: { _tag: 'UnknownMessage', tag: 'Archive' },
    })
    expect(ec(openState, archiveMsg as never)).toEqual({
      ok: false,
      why: { _tag: 'UnknownMessage', tag: 'Archive' },
    })

    // Accepted by trusted Machine.dispatch and Compile.machine
    const dispatched = Result.getOrThrow(Machine.dispatch(Child, openState, archiveMsg))
    expect(dispatched.state).toEqual({ _tag: 'Archived', reason: 'forged' })
    const cm = Compile.machine(Child)
    const { fn: em } = await emitAndImport(cm)
    expect(cm(openState, archiveMsg)).toMatchObject({
      ok: true,
      state: { _tag: 'Archived', reason: 'forged' },
    })
    expect(em(openState, archiveMsg)).toMatchObject({
      ok: true,
      state: { _tag: 'Archived', reason: 'forged' },
    })

    // Machine.internal() on flat Machine.make
    const Flat = Machine.make({
      state: State,
      start: { count: 0, archived: false },
      transitions: {
        Inc: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state: s }) => [Transition.add(s.count, 1)],
        }),
        MarkArchived: Machine.internal(
          Transition.make({
            state: State,
            input: Schema.Struct({}),
            apply: ({ state: s }) => [Transition.set(s.archived, true)],
          }),
        ),
      },
    })
    expect(Object.keys(Machine.messages(Flat).cases)).toEqual(['Inc'])
    expect(Object.keys(Machine.answers(Flat).cases)).toEqual([])
    const flatRefused = Machine.dispatchClient(
      Flat,
      { count: 0, archived: false },
      { _tag: 'MarkArchived', input: {} } as never,
    )
    expect(Result.isFailure(flatRefused) && flatRefused.failure.why._tag).toBe('UnknownMessage')

    // Propagates through Machine.states, Machine.lift, Machine.compose, Machine.attach, Machine.each
    const ParentStates = Machine.make({
      states: Machine.states({ Active: { child: Child } }),
      start: ({ state }) => state.Active(),
    })
    expect(Object.keys(Machine.messages(ParentStates).cases)).toEqual(['Bump'])
    expect(Object.keys(Machine.answers(ParentStates).cases)).toEqual([])

    const Box = Schema.Struct({ child: Child.stateSchema })
    const box = Path.from(Box)
    const Composed = Machine.compose({
      state: Box,
      transitions: {},
      children: { C: Machine.lift(box.child, Child) },
    })
    expect(Object.keys(Machine.messages(Composed).cases)).toEqual(['CBump'])
    expect(Object.keys(Machine.answers(Composed).cases)).toEqual([])

    const Attached = Machine.attach(
      Machine.make({ state: Box, transitions: {} }),
      'A',
      Machine.lift(box.child, Child),
    )
    expect(Object.keys(Machine.messages(Attached).cases)).toEqual(['ABump'])
    expect(Object.keys(Machine.answers(Attached).cases)).toEqual([])

    const Row = Schema.Struct({ id: Schema.String, count: Schema.Int, archived: Schema.Boolean })
    const RowM = Machine.make({
      state: Row,
      transitions: {
        RowInc: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state: s }) => [Transition.add(s.count, 1)],
        }),
        RowArchive: Machine.internal(
          Transition.make({
            state: Row,
            input: Schema.Struct({}),
            apply: ({ state: s }) => [Transition.set(s.archived, true)],
          }),
        ),
      },
    })
    const Rows = Arr.keyed(Row, r => r.id)
    const ListParent = Schema.Struct({ rows: Rows })
    const EachParent = Machine.compose({
      state: ListParent,
      transitions: {},
      children: { '': Machine.each(Path.from(ListParent).rows, RowM) },
    })
    expect(Object.keys(Machine.messages(EachParent).cases)).toEqual(['RowInc'])
    expect(Object.keys(Machine.answers(EachParent).cases)).toEqual([])

    // Cannot declare an internal arm as an answer
    expect(() =>
      Machine.make({
        states: Machine.states({ A: {}, B: {} }),
        transitions: ({ state, from }) => ({
          Done: from(state.A).internal().to(state.B),
        }),
        answers: ({ state, transitions }) => [state.A.answers(transitions.Done)],
      }),
    ).toThrow(/is internal and cannot answer state A/)
  })
})

// ---------------------------------------------------------------------------
// H1: Seeded test across generated machines with supplied fields & answer/internal arms
// ---------------------------------------------------------------------------

const seeded = (seed: number) => {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

const pick = <A>(rand: () => number, items: ReadonlyArray<A>): A =>
  items[Math.floor(rand() * items.length)]!

describe('H1 seeded equivalence: interpreted, in-process Compile, and emitted module refuse identically', () => {
  it('agrees identically across 24 generated machines x 20 messages (480 cases) for forged supplied, answer arms, internal arms, and valid steps', async () => {
    const rand = seeded(20261206)
    let cases = 0

    for (let mIdx = 0; mIdx < 24; mIdx++) {
      const requireSuppliedOnClient = rand() < 0.65
      const requireSuppliedOnAnswer = rand() < 0.5
      const minThreshold = Math.floor(rand() * 5)
      const ownerName = `owner-${mIdx % 3}`

      const Idle = Schema.TaggedStruct('Idle', { owner: Schema.String, value: Schema.Int })
      const Working = Schema.TaggedStruct('Working', {
        owner: Schema.String,
        value: Schema.Int,
        jobId: Schema.String,
      })
      const Done = Schema.TaggedStruct('Done', { owner: Schema.String, value: Schema.Int })
      const UnionState = Schema.Union([Idle, Working, Done])

      const Start = requireSuppliedOnClient
        ? Transition.make({
            state: UnionState,
            input: Schema.Struct({ jobId: Schema.String, delta: Schema.Int }),
            supplied: { actor: Schema.String },
            when: ({ state: s, input, supplied }) =>
              Expr.all(
                Eq.is(s._tag, 'Idle'),
                Eq.is(supplied.actor, s.owner),
                Ord.gte(input.delta, minThreshold),
              ),
            apply: ({ state: s, input }) => [
              Transition.replace(s, Working, {
                owner: s.owner,
                value: Num.add(s.value, input.delta),
                jobId: input.jobId,
              }),
            ],
          })
        : Transition.make({
            state: UnionState,
            input: Schema.Struct({ jobId: Schema.String, delta: Schema.Int }),
            when: ({ state: s, input }) =>
              Bool.and(Eq.is(s._tag, 'Idle'), Ord.gte(input.delta, minThreshold)),
            apply: ({ state: s, input }) => [
              Transition.replace(s, Working, {
                owner: s.owner,
                value: Num.add(s.value, input.delta),
                jobId: input.jobId,
              }),
            ],
          })

      const Finish = requireSuppliedOnAnswer
        ? Transition.make({
            state: UnionState,
            input: Schema.Struct({ jobId: Schema.String }),
            supplied: { worker: Schema.String },
            when: ({ state: s, input, supplied }) =>
              Expr.all(
                Eq.is(s._tag, 'Working'),
                Eq.is((s as any).jobId, input.jobId),
                Eq.is(supplied.worker, 'runner'),
              ),
            apply: ({ state: s }) => [
              Transition.replace(s, Done, { owner: s.owner, value: s.value }),
            ],
          })
        : Transition.make({
            state: UnionState,
            input: Schema.Struct({ jobId: Schema.String }),
            when: ({ state: s, input }) =>
              Bool.and(Eq.is(s._tag, 'Working'), Eq.is((s as any).jobId, input.jobId)),
            apply: ({ state: s }) => [
              Transition.replace(s, Done, { owner: s.owner, value: s.value }),
            ],
          })

      const ResetInternal = Machine.internal(
        Transition.make({
          state: UnionState,
          input: Schema.Struct({}),
          when: ({ state: s }) => Eq.is(s._tag, 'Done'),
          apply: ({ state: s }) => [
            Transition.replace(s, Idle, { owner: s.owner, value: 0 }),
          ],
        }),
      )

      const machine = Machine.make({
        states: Machine.states({
          Idle: { owner: Schema.String, value: Schema.Int },
          Working: { owner: Schema.String, value: Schema.Int, jobId: Schema.String },
          Done: { owner: Schema.String, value: Schema.Int },
        }),
        start: ({ state }) => state.Idle({ owner: ownerName, value: 0 }),
        transitions: () => ({
          Start: Start as never,
          Finish: Finish as never,
          ResetInternal: ResetInternal as never,
        }),
        answers: ({ state, transitions }) => [state.Working.answers(transitions.Finish)],
      })

      const compiledRunner = Compile.machine(machine)
      const { fn: emittedRunner } = await emitAndImport(compiledRunner)
      const compiledClient = Compile.machineClient(machine)
      const { fn: emittedClient } = await emitAndImport(compiledClient)

      const statesPool = [
        { _tag: 'Idle' as const, owner: ownerName, value: 1 },
        { _tag: 'Working' as const, owner: ownerName, value: 2, jobId: 'j-1' },
        { _tag: 'Done' as const, owner: ownerName, value: 3 },
      ]

      for (let stepIdx = 0; stepIdx < 20; stepIdx++) {
        const st = pick(rand, statesPool)
        const tag = pick(rand, ['Start', 'Finish', 'ResetInternal', 'NoSuchArm'] as const)
        const input =
          tag === 'Start'
            ? { jobId: 'j-1', delta: pick(rand, [-1, minThreshold, minThreshold + 2]) }
            : tag === 'Finish'
              ? { jobId: pick(rand, ['j-1', 'wrong']) }
              : {}
        const forgeKind = pick(rand, ['none', 'own', 'undef', 'proto'] as const)
        const msg: Record<string, unknown> =
          forgeKind === 'proto'
            ? Object.assign(Object.create({ supplied: { actor: ownerName, worker: 'runner' } }), {
                _tag: tag,
                input,
              })
            : forgeKind === 'own'
              ? { _tag: tag, input, supplied: { actor: ownerName, worker: 'runner' } }
              : forgeKind === 'undef'
                ? { _tag: tag, input, supplied: undefined }
                : { _tag: tag, input }

        const hostKind = pick(rand, ['none', 'valid', 'wrong'] as const)
        const options =
          hostKind === 'none'
            ? undefined
            : hostKind === 'valid'
              ? { supplied: { actor: ownerName, worker: 'runner' } }
              : { supplied: { actor: 'intruder', worker: 'intruder' } }

        const label = `machine=${mIdx} step=${stepIdx} state=${st._tag} tag=${tag} forge=${forgeKind} host=${hostKind}`

        // 1. Compare runner paths: Machine.dispatch vs Compile.machine vs emitted Compile.machine
        const iRun = Machine.dispatch(machine, st, msg as never, options as never)
        const cRun = compiledRunner(st as never, msg as never, options as never)
        const eRun = emittedRunner(st as never, msg as never, options as never)

        expect(cRun.ok, label).toBe(Result.isSuccess(iRun))
        expect(eRun.ok, label).toBe(Result.isSuccess(iRun))
        if (Result.isSuccess(iRun) && cRun.ok && eRun.ok) {
          expect(cRun.state, label).toEqual(iRun.success.state)
          expect(eRun.state, label).toEqual(iRun.success.state)
        } else if (Result.isFailure(iRun) && !cRun.ok && !eRun.ok) {
          expect(cRun.why._tag, label).toBe(iRun.failure.why._tag)
          expect(eRun.why._tag, label).toBe(iRun.failure.why._tag)
        }

        // 2. Compare client paths: Machine.dispatchClient vs Compile.machineClient vs emitted Compile.machineClient
        const iCli = Machine.dispatchClient(machine, st, msg as never, options as never)
        const cCli = compiledClient(st as never, msg as never, options as never)
        const eCli = emittedClient(st as never, msg as never, options as never)

        expect(cCli.ok, `${label} (client)`).toBe(Result.isSuccess(iCli))
        expect(eCli.ok, `${label} (client)`).toBe(Result.isSuccess(iCli))
        if (Result.isSuccess(iCli) && cCli.ok && eCli.ok) {
          expect(cCli.state, `${label} (client)`).toEqual(iCli.success.state)
          expect(eCli.state, `${label} (client)`).toEqual(iCli.success.state)
        } else if (Result.isFailure(iCli) && !cCli.ok && !eCli.ok) {
          expect(cCli.why._tag, `${label} (client)`).toBe(iCli.failure.why._tag)
          expect(eCli.why._tag, `${label} (client)`).toBe(iCli.failure.why._tag)
        }

        // Security invariants explicitly asserted on every forged/restricted case
        if (forgeKind !== 'none') {
          expect(Result.isFailure(iRun) && iRun.failure.why._tag, label).toBe('Supplied')
          expect(!cRun.ok && cRun.why._tag, label).toBe('Supplied')
          expect(!eRun.ok && eRun.why._tag, label).toBe('Supplied')
          expect(Result.isFailure(iCli) && iCli.failure.why._tag, label).toBe('Supplied')
          expect(!cCli.ok && cCli.why._tag, label).toBe('Supplied')
          expect(!eCli.ok && eCli.why._tag, label).toBe('Supplied')
        } else if (tag === 'Finish' || tag === 'ResetInternal') {
          expect(Result.isFailure(iCli) && iCli.failure.why._tag, label).toBe('UnknownMessage')
          expect(!cCli.ok && cCli.why._tag, label).toBe('UnknownMessage')
          expect(!eCli.ok && eCli.why._tag, label).toBe('UnknownMessage')
        }

        cases++
      }
    }

    expect(cases).toBe(480)
  })
})

// ---------------------------------------------------------------------------
// H4: Probe P7c & start-state-only row insertion in oneWriter
// ---------------------------------------------------------------------------

describe('H4 / P7c: oneWriter accepts Row 179 initial Machine.each rows on state entry and enforces start-state-only row insertion', () => {
  const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
  const Lines = Arr.keyed(Line, r => r.id)
  const RowM = Machine.make({
    state: Line,
    transitions: {
      Inc: Transition.make({
        state: Line,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.add(state.qty, 1)],
      }),
    },
  })

  // Multi-state row machine (struct with tagged-union phase field, usable directly in Arr.keyed)
  const PendingStatus = Schema.TaggedStruct('Pending', { qty: Schema.Int })
  const PaidStatus = Schema.TaggedStruct('Paid', { receipt: Schema.String })
  const StatusUnion = Schema.Union([PendingStatus, PaidStatus])
  const OrderRow = Schema.Struct({ id: Schema.String, status: StatusUnion })
  const PendingOrderRow = Schema.Struct({ id: Schema.String, status: PendingStatus })
  const PaidOrderRow = Schema.Struct({ id: Schema.String, status: PaidStatus })
  const OrderRows = Arr.keyed(OrderRow, r => r.id)
  const orderPhases = Machine.phases(OrderRow, r => r.status)
  const OrderRowMachine = Machine.make({
    state: OrderRow,
    start: { id: '', status: { _tag: 'Pending', qty: 1 } },
    transitions: {
      MarkPaid: orderPhases
        .from(orderPhases.phase.Pending)
        .input(Schema.Struct({ receipt: Schema.String }))
        .to(orderPhases.phase.Paid, ({ input }) => ({ with: { receipt: input.receipt } })),
    },
  })

  // Direct discriminated-union row machine (Machine.states)
  const DirectPending = Schema.TaggedStruct('Pending', { id: Schema.String, qty: Schema.Int })
  const DirectPaid = Schema.TaggedStruct('Paid', { id: Schema.String, qty: Schema.Int })
  const DirectUnionRow = Schema.Union([DirectPending, DirectPaid])
  const DirectRowMachine = Machine.make({
    states: Machine.states({
      Pending: { id: Schema.String, qty: Schema.Int },
      Paid: { id: Schema.String, qty: Schema.Int },
    }),
    start: ({ state }) => state.Pending({ id: '', qty: 0 }),
    transitions: ({ state, from }) => ({
      MarkPaid: from(state.Pending).to(state.Paid, ({ state: s }) => ({ id: s.id, qty: s.qty })),
    }),
  })

  const appendExpr = (list: Node.Node, row: Node.Node) =>
    Expr.fromNode(Node.Call({ op: Arr.appendOp, args: [list, row] }))

  it('Probe P7c: accepts entering Open from Empty with initial single-state Machine.each rows (Lit, arr.append([], row), chained appends)', () => {
    const Empty = Schema.TaggedStruct('Empty', {})
    const Open = Schema.TaggedStruct('Open', { lines: Lines })
    const ParentState = Schema.Union([Empty, Open])

    const makeParent = (linesInit: unknown) =>
      Machine.make({
        states: Machine.states({
          Empty: {},
          Open: { lines: Machine.each(Lines, RowM) },
        }),
        transitions: () => ({
          EnterOpen: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            when: ({ state }) => Eq.is(state._tag, 'Empty'),
            apply: ({ state }) => [
              Transition.replace(state, Open, { lines: linesInit as never }),
            ],
          }) as never,
        }),
      })

    // Literal initial row
    expect(() => makeParent([{ id: 'a', qty: 1 }])).not.toThrow()
    // arr.append(Lit([]), row) — exact Probe P7c
    expect(() =>
      makeParent(appendExpr(Node.Lit({ value: [] }), Node.Lit({ value: { id: 'a', qty: 1 } }))),
    ).not.toThrow()
    // Chained arr.append(arr.append(Lit([]), r1), r2)
    expect(() =>
      makeParent(
        appendExpr(
          appendExpr(Node.Lit({ value: [] }), Node.Lit({ value: { id: 'a', qty: 1 } })).node,
          Node.Lit({ value: { id: 'b', qty: 2 } }),
        ),
      ),
    ).not.toThrow()
    // Typed Path (input.lines) on entry
    const InputLines = Schema.Struct({ lines: Lines })
    expect(() =>
      Machine.make({
        states: Machine.states({
          Empty: {},
          Open: { lines: Machine.each(Lines, RowM) },
        }),
        transitions: () => ({
          EnterWithInput: Transition.make({
            state: ParentState,
            input: InputLines,
            when: ({ state }) => Eq.is(state._tag, 'Empty'),
            apply: ({ state, input }) => [
              Transition.replace(state, Open, { lines: input.lines }),
            ],
          }) as never,
        }),
      }),
    ).not.toThrow()
  })

  it('still refuses arr.append(Lit([]), row) and non-empty literal lists when staying in Open or unguarded', () => {
    const Empty = Schema.TaggedStruct('Empty', {})
    const Open = Schema.TaggedStruct('Open', { lines: Lines })
    const ParentState = Schema.Union([Empty, Open])

    // Root write that MAY run in Open (unguarded)
    expect(() =>
      Machine.make({
        states: Machine.states({
          Empty: {},
          Open: { lines: Machine.each(Lines, RowM) },
        }),
        transitions: () => ({
          ClobberOpen: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            apply: ({ state }) => [
              Transition.replace(state, Open, {
                lines: appendExpr(
                  Node.Lit({ value: [] }),
                  Node.Lit({ value: { id: 'a', qty: 99 } }),
                ) as never,
              }),
            ],
          }) as never,
        }),
      }),
    ).toThrow(/only that child's own transitions write/)

    // Root write explicitly staying in Open
    expect(() =>
      Machine.make({
        states: Machine.states({
          Empty: {},
          Open: { lines: Machine.each(Lines, RowM) },
        }),
        transitions: () => ({
          StayClobber: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            when: ({ state }) => Eq.is(state._tag, 'Open'),
            apply: ({ state }) => [
              Transition.replace(state, Open, { lines: [{ id: 'a', qty: 99 }] as never }),
            ],
          }) as never,
        }),
      }),
    ).toThrow(/only that child's own transitions write/)
  })

  it('enforces start-state-only row insertion on state entry for multi-state Machine.each row machines', () => {
    const Empty = Schema.TaggedStruct('Empty', {})
    const Open = Schema.TaggedStruct('Open', { orders: OrderRows })
    const ParentState = Schema.Union([Empty, Open])

    const enterWith = (ordersInit: unknown) =>
      Machine.make({
        states: Machine.states({
          Empty: {},
          Open: { orders: Machine.each(OrderRows, OrderRowMachine) },
        }),
        transitions: () => ({
          EnterOpen: Transition.make({
            state: ParentState,
            input: Schema.Struct({}),
            when: ({ state }) => Eq.is(state._tag, 'Empty'),
            apply: ({ state }) => [
              Transition.replace(state, Open, { orders: ordersInit as never }),
            ],
          }) as never,
        }),
      })

    // Start state (Pending) accepted on entry
    expect(() =>
      enterWith([{ id: 'o1', status: { _tag: 'Pending', qty: 1 } }]),
    ).not.toThrow()
    expect(() =>
      enterWith(
        appendExpr(
          Node.Lit({ value: [] }),
          Node.Lit({ value: { id: 'o1', status: { _tag: 'Pending', qty: 1 } } }),
        ),
      ),
    ).not.toThrow()
    expect(() => enterWith([])).not.toThrow()

    // Non-start state (Paid) refused on entry (literal, append, mixed list, union input)
    expect(() =>
      enterWith([{ id: 'o1', status: { _tag: 'Paid', receipt: 'r-1' } }]),
    ).toThrow(/only that child's own transitions write/)
    expect(() =>
      enterWith([
        { id: 'o1', status: { _tag: 'Pending', qty: 1 } },
        { id: 'o2', status: { _tag: 'Paid', receipt: 'r-1' } },
      ]),
    ).toThrow(/only that child's own transitions write/)
    expect(() =>
      enterWith(
        appendExpr(
          Node.Lit({ value: [] }),
          Node.Lit({ value: { id: 'o1', status: { _tag: 'Paid', receipt: 'r-1' } } }),
        ),
      ),
    ).toThrow(/only that child's own transitions write/)

    // Input list of PendingOrderRow accepted; input list of union OrderRows refused
    expect(() =>
      Machine.make({
        states: Machine.states({
          Empty: {},
          Open: { orders: Machine.each(OrderRows, OrderRowMachine) },
        }),
        transitions: () => ({
          EnterPendingList: Transition.make({
            state: ParentState,
            input: Schema.Struct({ orders: Schema.Array(PendingOrderRow) }),
            when: ({ state }) => Eq.is(state._tag, 'Empty'),
            apply: ({ state, input }) => [
              Transition.replace(state, Open, { orders: input.orders as never }),
            ],
          }) as never,
        }),
      }),
    ).not.toThrow()

    expect(() =>
      Machine.make({
        states: Machine.states({
          Empty: {},
          Open: { orders: Machine.each(OrderRows, OrderRowMachine) },
        }),
        transitions: () => ({
          EnterUnionList: Transition.make({
            state: ParentState,
            input: Schema.Struct({ orders: OrderRows }),
            when: ({ state }) => Eq.is(state._tag, 'Empty'),
            apply: ({ state, input }) => [
              Transition.replace(state, Open, { orders: input.orders }),
            ],
          }) as never,
        }),
      }),
    ).toThrow(/only that child's own transitions write/)
  })

  it('enforces start-state-only row insertion on Transition.append and Transition.insert for multi-state Machine.each row machines', () => {
    const Parent = Schema.Struct({ orders: OrderRows })
    const p = Path.from(Parent)

    // Accepted: append/insert with literal Pending, field-spec Pending, Rec.make(PendingOrderRow), or PendingOrderRow-typed input
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          AppendFieldPending: Transition.make({
            state: Parent,
            input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
            apply: ({ state, input }) => [
              Transition.append(state.orders, {
                id: input.id,
                status: Rec.make(PendingStatus, { qty: input.qty }),
              }),
            ],
          }),
          InsertFieldPending: Transition.make({
            state: Parent,
            input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
            apply: ({ state, input }) => [
              Transition.insert(state.orders, {
                id: input.id,
                status: Rec.make(PendingStatus, { qty: input.qty }),
              }),
            ],
          }),
          AppendTypedInput: Transition.make({
            state: Parent,
            input: PendingOrderRow,
            apply: ({ state, input }) => [Transition.append(state.orders, input)],
          }),
          InsertTypedInput: Transition.make({
            state: Parent,
            input: PendingOrderRow,
            apply: ({ state, input }) => [Transition.insert(state.orders, input)],
          }),
          AppendRecMake: Transition.make({
            state: Parent,
            input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
            apply: ({ state, input }) => [
              Transition.append(
                state.orders,
                Rec.make(PendingOrderRow, {
                  id: input.id,
                  status: Rec.make(PendingStatus, { qty: input.qty }),
                }),
              ),
            ],
          }),
        },
        children: { O: Machine.each(p.orders, OrderRowMachine) },
      }),
    ).not.toThrow()

    // Refused: append with Paid field-spec
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          AppendPaid: Transition.make({
            state: Parent,
            input: Schema.Struct({ id: Schema.String, receipt: Schema.String }),
            apply: ({ state, input }) => [
              Transition.append(state.orders, {
                id: input.id,
                status: Rec.make(PaidStatus, { receipt: input.receipt }),
              }),
            ],
          }),
        },
        children: { O: Machine.each(p.orders, OrderRowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Refused: insert with Paid field-spec
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          InsertPaid: Transition.make({
            state: Parent,
            input: Schema.Struct({ id: Schema.String, receipt: Schema.String }),
            apply: ({ state, input }) => [
              Transition.insert(state.orders, {
                id: input.id,
                status: Rec.make(PaidStatus, { receipt: input.receipt }),
              }),
            ],
          }),
        },
        children: { O: Machine.each(p.orders, OrderRowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Refused: append with Paid-typed input
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          AppendPaidInput: Transition.make({
            state: Parent,
            input: PaidOrderRow,
            apply: ({ state, input }) => [Transition.append(state.orders, input)],
          }),
        },
        children: { O: Machine.each(p.orders, OrderRowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Refused: insert with union-typed input (could supply Paid at runtime)
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          InsertUnionInput: Transition.make({
            state: Parent,
            input: OrderRow,
            apply: ({ state, input }) => [Transition.insert(state.orders, input)],
          }),
        },
        children: { O: Machine.each(p.orders, OrderRowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Refused: Rec.make(PaidOrderRow)
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          AppendRecPaid: Transition.make({
            state: Parent,
            input: Schema.Struct({ id: Schema.String, receipt: Schema.String }),
            apply: ({ state, input }) => [
              Transition.append(
                state.orders,
                Rec.make(PaidOrderRow, {
                  id: input.id,
                  status: Rec.make(PaidStatus, { receipt: input.receipt }),
                }),
              ),
            ],
          }),
        },
        children: { O: Machine.each(p.orders, OrderRowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Refused: multi-state row machine with no declared start
    const NoStartOrderRow = Machine.make({
      state: OrderRow,
      transitions: {
        MarkPaid: orderPhases
          .from(orderPhases.phase.Pending)
          .input(Schema.Struct({ receipt: Schema.String }))
          .to(orderPhases.phase.Paid, ({ input }) => ({ with: { receipt: input.receipt } })),
      },
    })
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          AppendNoStart: Transition.make({
            state: Parent,
            input: PendingOrderRow,
            apply: ({ state, input }) => [Transition.append(state.orders, input)],
          }),
        },
        children: { O: Machine.each(p.orders, NoStartOrderRow) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Direct discriminated-union row machine (Machine.states) placed as each: refuses Paid, accepts Pending
    const DirectParent = Schema.Struct({ rows: Schema.Array(DirectUnionRow) })
    const makeDirectParent = (rowExpr: unknown) =>
      Machine.make({
        state: DirectParent,
        transitions: {
          PlacedRow: Object.assign(
            Transition.make({ state: DirectParent, input: Schema.Struct({}), apply: () => [] }),
            {
              place: {
                at: ['rows'],
                state: Option.none(),
                machine: DirectRowMachine,
                tag: 'MarkPaid',
                each: true,
                key: Option.some('id'),
              },
            },
          ) as never,
          Add: Transition.make({
            state: DirectParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.append(state.rows, rowExpr as never)],
          }),
        },
      })
    expect(() => makeDirectParent({ _tag: 'Pending', id: '1', qty: 1 })).not.toThrow()
    expect(() => makeDirectParent({ _tag: 'Paid', id: '1', qty: 1 })).toThrow(
      /only that child's own transitions write/,
    )

    // Refused: phase-field row machine appending non-start phase; accepted for start phase
    const PhaseRow = Schema.Struct({
      id: Schema.String,
      step: Schema.Literals(['Idle', 'Done']),
    })
    const PhaseRows = Arr.keyed(PhaseRow, r => r.id)
    const { phase, from } = Machine.phases(PhaseRow, r => r.step)
    const PhaseRowM = Machine.make({
      state: PhaseRow,
      start: { id: '', step: 'Idle' },
      transitions: { Finish: from(phase.Idle).to(phase.Done) },
    })
    const PhaseParent = Schema.Struct({ rows: PhaseRows })
    expect(() =>
      Machine.compose({
        state: PhaseParent,
        transitions: {
          AddIdle: Transition.make({
            state: PhaseParent,
            input: Schema.Struct({ id: Schema.String }),
            apply: ({ state, input }) => [
              Transition.append(state.rows, { id: input.id, step: 'Idle' }),
            ],
          }),
        },
        children: { R: Machine.each(Path.from(PhaseParent).rows, PhaseRowM) },
      }),
    ).not.toThrow()
    expect(() =>
      Machine.compose({
        state: PhaseParent,
        transitions: {
          AddDone: Transition.make({
            state: PhaseParent,
            input: Schema.Struct({ id: Schema.String }),
            apply: ({ state, input }) => [
              Transition.append(state.rows, { id: input.id, step: 'Done' }),
            ],
          }),
        },
        children: { R: Machine.each(Path.from(PhaseParent).rows, PhaseRowM) },
      }),
    ).toThrow(/only that child's own transitions write/)
  })
})
