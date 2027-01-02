import { Arr, Expr, Node, Opt, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { optionFields } from './support/optionFields.js'
import { printed } from './support/stepReaders.js'

it('stores a tagged record inside its Option on the host and the page', async () => {
  const Data = Schema.Union([
    Schema.TaggedStruct('Some', { value: Schema.Int }),
    Schema.TaggedStruct('None', {}),
  ])
  const Box = Schema.Option(Data)
  const mixed = <A extends typeof Data | typeof Box>(raw: A) => Schema.Struct({ raw, held: Box })
  const plain = Data.make({ _tag: 'None' })
  const literal = Node.Lit({ value: [{ raw: plain, held: Option.some(plain) }] })
  const passRow = Fn.make({ row: mixed(Box) }, ({ row }) => row)
  const pass = Fn.make({ data: Schema.NullOr(Data) }, ({ data }) => data)
  const State = Schema.Struct({
    data: Data,
    box: Box,
    copy: Box,
    rows: Schema.Array(Data),
    boxes: Schema.Array(Box),
    found: Box,
    opened: Box,
    passed: Box,
    record: Schema.Struct({ box: Box }),
    row: mixed(Data),
    passedRow: mixed(Box),
    nested: Schema.Struct({ row: Schema.Option(mixed(Data)) }),
    copied: Schema.Struct({ row: Schema.Option(mixed(Box)) }),
    literal: Schema.Array(mixed(Box)),
    source: Schema.Array(mixed(Data)),
    target: Schema.Array(mixed(Box)),
  })
  const update = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.box, state.data),
      Transition.set(state.copy, state.box),
      Transition.set(
        state.found,
        Arr.find(state.rows, () => Expr.lit(true)),
      ),
      Transition.set(
        state.opened,
        Arr.find(state.boxes, () => Expr.lit(true)),
      ),
      Transition.set(state.passed, pass.bare({ data: state.box })),
      Transition.set(state.record.box, state.data),
      Transition.set(state.passedRow, passRow.bare({ row: state.row })),
      Transition.set(state.copied, state.nested),
      Transition.set(state.literal, Expr.fromNode(literal)),
      Transition.set(state.target, state.source),
    ],
  })
  const compiled = Compile.transition(update)
  const page = await printed(compiled)
  const wire = Schema.encodeSync(Schema.toCodecJson(State))
  for (const data of [Data.make({ _tag: 'Some', value: 1 }), Data.make({ _tag: 'None' })]) {
    const box = Option.some(data)
    const row = { raw: data, held: box }
    const stored = { raw: box, held: box }
    const start = State.make({
      data,
      box,
      copy: Option.none(),
      rows: [data],
      boxes: [box],
      found: Option.none(),
      opened: Option.none(),
      passed: Option.none(),
      record: { box: Option.none() },
      row,
      passedRow: { raw: Option.none(), held: Option.none() },
      nested: { row: Option.some(row) },
      copied: { row: Option.none() },
      literal: [],
      source: [row, { raw: data, held: Option.none() }],
      target: [],
    })
    const expected = {
      ...start,
      copy: box,
      found: box,
      opened: box,
      passed: box,
      record: { box },
      passedRow: stored,
      copied: { row: Option.some(stored) },
      literal: [{ raw: Option.some(plain), held: Option.some(plain) }],
      target: [stored, { raw: box, held: Option.none() }],
    }
    expect(Result.getOrThrow(Transition.step(update, start, {})).state).toStrictEqual(expected)
    expect(compiled(start, {})).toMatchObject({ ok: true, state: expected })
    expect(page(wire(start), {})).toMatchObject({ ok: true, state: wire(expected) })
  }
})

it.each(optionFields)('compiled steps copy both stored Options (shape %#)', async ({ o, some }) => {
  const State = Schema.Struct({ o, copy: o, present: Schema.Boolean })
  const copy = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.present, Opt.isSome(state.o)),
      Transition.set(state.copy, state.o),
    ],
  })
  const machine = Machine.make({ state: State, transitions: { Copy: copy } })
  const message = Machine.intent(machine.transitions.Copy).message({})
  const step = Compile.transition(copy)
  const dispatch = Compile.machine(machine)
  const pageStep = await printed(step)
  const pageDispatch = await printed(dispatch)
  // A page stores the decoded Option even when OptionFromNullOr accepts a nullable input.
  const wire = Schema.encodeSync(Schema.toCodecJson(Schema.toType(State)))
  for (const state of [
    State.make({ o: Option.none<never>(), copy: some, present: true }),
    State.make({ o: some, copy: Option.none<never>(), present: false }),
  ]) {
    const reference = Result.getOrThrow(Transition.step(copy, state, {}))
    expect(Result.getOrThrow(Machine.dispatch(machine, state, message))).toEqual(reference)
    expect(reference.state).toEqual({ o: state.o, copy: state.o, present: !state.present })
    const expected = {
      ok: true,
      state: reference.state,
      emitted: reference.emitted,
      writes: [['present'], ['copy']],
    }
    expect(step(state, {})).toEqual(expected)
    expect(dispatch(state, message)).toEqual(expected)
    const page = { ...expected, state: wire(reference.state) }
    expect(pageStep(wire(state), {})).toEqual(page)
    expect(pageDispatch(wire(state), message)).toEqual(page)
  }
  const refused = await Effect.runPromise(
    Effect.flip(Artifact.encodeLoadable(copy, { profile: Language.safeIntK3 })),
  )
  expect(refused).toMatchObject({
    _tag: 'BundleRefusedError',
    refusals: [
      { at: 'state.o', reason: 'slot', detail: 'state.o is an Option' },
      { at: 'write:copy', reason: 'write', detail: 'state.copy is an Option' },
    ],
  })
})
