/**
 * A plain literal is a record like any other its author makes: a field they gave nothing for is left
 * out where the place it is written to lets it be, at any depth, by every way a literal reaches a
 * place, and a null they gave is stored as null. Beside a comparison the same literal is read whole.
 *
 * `pnpm mutate packages/metakit/test/literal-left-out.mutations.ts`.
 */
import { Arr, Eq, Expr, Opt, Path, Rec, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Migration from '@doeixd/metakit/migration'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { Int, NullOr, Struct, optional, optionalKey } = Schema

const R = Struct({
  a: Int,
  b: optionalKey(Int),
  n: optional(NullOr(Int)),
})
const Box = Struct({ r: R, z: optionalKey(Int) })
const Row = Struct({ id: Schema.String, r: R, m: optionalKey(NullOr(Int)) })
const Rows = Arr.keyed(Row, row => row.id)
const State = Struct({
  r: R,
  maybe: NullOr(R),
  held: Schema.Option(R),
  box: Box,
  list: Schema.Array(R),
  boxes: Schema.Array(Box),
  rows: Rows,
  shape: Schema.Union([
    Schema.TaggedStruct('Dot', { at: R }),
    Schema.TaggedStruct('Line', { to: optionalKey(Int) }),
  ]),
  yes: Schema.Boolean,
  kind: Schema.Literals(['one', 'two']),
})
type State = typeof State.Type
const full = { a: 0, b: 2, n: 3 }
const start: State = {
  r: full,
  maybe: null,
  held: Option.none(),
  box: { r: full, z: 1 },
  list: [full],
  boxes: [{ r: full, z: 1 }],
  rows: Keyed.make(Rows, [{ id: 'x', r: full, m: 1 }]),
  shape: { _tag: 'Dot', at: full },
  yes: false,
  kind: 'two',
}

type Paths = Transition.TransitionPaths<State, {}, {}>['state']
type Write = Transition.WriteEquation<State, {}, unknown>
const bare = { a: 1 }

/** Each way a literal reaches a place, and what the place then holds. */
const ways: Readonly<
  Record<
    string,
    readonly [write: (state: Paths) => Write, of: (state: State) => unknown, want: unknown]
  >
> = {
  set: [s => Transition.set(s.r, { a: 1 }), s => s.r, bare],
  'set, a null given': [s => Transition.set(s.r, { a: 1, n: null }), s => s.r, { a: 1, n: null }],
  'set, given all': [s => Transition.set(s.r, full), s => s.r, full],
  'set where it may be null': [s => Transition.set(s.maybe, { a: 1 }), s => s.maybe, bare],
  'set of an Option': [s => Transition.set(s.held, { a: 1 }), s => s.held, Option.some(bare)],
  'set, inside a record': [s => Transition.set(s.box, { r: { a: 1 } }), s => s.box, { r: bare }],
  'set, inside a list': [
    s => Transition.set(s.list, [{ a: 1 }, full, { a: 2, n: null }]),
    s => s.list,
    [bare, full, { a: 2, n: null }],
  ],
  'set, inside a record inside a list': [
    s => Transition.set(s.boxes, [{ r: { a: 1 } }]),
    s => s.boxes,
    [{ r: bare }],
  ],
  'set of a variant': [
    s => Transition.set(s.shape, { _tag: 'Dot', at: { a: 1 } }),
    s => s.shape,
    { _tag: 'Dot', at: bare },
  ],
  'set of a variant with nothing else': [
    s => Transition.set(s.shape, { _tag: 'Line' }),
    s => s.shape,
    { _tag: 'Line' },
  ],
  replace: [s => Transition.replace(s.box, Box, { r: { a: 1 } }), s => s.box, { r: bare }],
  append: [s => Transition.append(s.list, { a: 1 }), s => s.list, [full, bare]],
  'append, inside a record': [
    s => Transition.append(s.boxes, { r: { a: 1 } }),
    s => s.boxes[1],
    { r: bare },
  ],
  insert: [
    s => Transition.insert(s.rows, { id: 'y', r: { a: 1 } }),
    s => Keyed.toArray(s.rows)[1],
    { id: 'y', r: bare },
  ],
  patch: [
    s => Transition.patch(s.rows, 'x', () => ({ r: { a: 1 } })),
    s => Keyed.toArray(s.rows)[0],
    { id: 'x', r: bare, m: 1 },
  ],
  'Rec.make': [s => Transition.set(s.box, Rec.make(Box, { r: { a: 1 } })), s => s.box, { r: bare }],
  'Rec.with': [
    s => Transition.set(s.box, Rec.with(s.box, { r: { a: 1 } })),
    s => s.box,
    { r: bare, z: 1 },
  ],
  'Arr.make': [
    s => Transition.set(s.list, Arr.make(Schema.Array(R), [{ a: 1 }])),
    s => s.list,
    [bare],
  ],
  'an arm of Expr.when': [
    s => Transition.set(s.r, Expr.when(s.yes, { then: s.r, else: { a: 1 } })),
    s => s.r,
    bare,
  ],
  'both arms of Expr.when': [
    s => Transition.set(s.r, Expr.when(s.yes, { then: { a: 2 }, else: { a: 1 } })),
    s => s.r,
    bare,
  ],
  'an arm of Expr.match': [
    s => Transition.set(s.r, Expr.match(s.kind, { one: s.r, two: { a: 1 } })),
    s => s.r,
    bare,
  ],
  'a default': [s => Transition.set(s.r, Opt.getOrElse(s.maybe, { a: 1 })), s => s.r, bare],
  'an arm of Opt.match': [
    s => Transition.set(s.r, Opt.match(s.maybe, { onNone: () => ({ a: 1 }), onSome: q => q })),
    s => s.r,
    bare,
  ],
}

const names = Object.keys(ways)
const made = (name: string) =>
  Transition.make({
    state: State,
    input: Struct({}),
    apply: ({ state }) => [ways[name]![0](state)],
  })

describe('a literal written to a place leaves out what its author gave nothing for', () => {
  it.each(names)('%s', name => {
    const [, of, want] = ways[name]!
    const after = Result.getOrThrow(Transition.step(made(name), start, {})).state
    expect(of(after)).toStrictEqual(want)
  })

  it.each(names)('%s, compiled', name => {
    const transition = made(name)
    const stepped = Result.getOrThrow(Transition.step(transition, start, {})).state
    const ran = Compile.transition(transition)(start, {})
    if (!ran.ok) throw new Error(JSON.stringify(ran))
    expect(ran.state).toStrictEqual(stepped)
  })

  // An insert's term and a patch's read rows by a binder, whose places a term's own text does not say.
  it.each(names.filter(name => name !== 'insert' && name !== 'patch'))(
    '%s, through its text',
    async name => {
      const [, of, want] = ways[name]!
      const [write] = made(name).writes
      const text = await Effect.runPromise(Artifact.encodeExpr(write!.value))
      const read = await Effect.runPromise(
        Artifact.decodeExpr(text, { env: { state: State }, result: Schema.Unknown }),
      )
      const again = Transition.make({
        state: State,
        input: Struct({}),
        apply: () => [{ ...write!, value: read }],
      })
      expect(of(Result.getOrThrow(Transition.step(again, start, {})).state)).toStrictEqual(want)
    },
  )
})

it('a dictionary keeps the keys it is given, and each value leaves out its own', () => {
  const By = Struct({ by: Schema.Record(Schema.String, R) })
  const set = Transition.make({
    state: By,
    input: Struct({}),
    apply: ({ state }) => [Transition.set(state.by, { j: { a: 1 } })],
  })
  expect(Result.getOrThrow(Transition.step(set, { by: { k: full } }, {})).state).toStrictEqual({
    by: { j: bare },
  })
})

it('a migration leaves it out too', async () => {
  const to = Migration.make({
    from: Struct({ a: Int }),
    to: Struct({ box: Box, list: Schema.Array(R) }),
    transform: () => ({ box: { r: { a: 1 } }, list: [{ a: 1 }] }),
  })
  expect(Result.getOrThrow(Migration.run(to, { a: 0 }))).toStrictEqual({
    box: { r: bare },
    list: [bare],
  })
})

describe('a proof reads the write as it stores it', () => {
  const Held = Struct({ r: R, box: Box, yes: Schema.Boolean })
  const contract = Transition.contract({ state: Held, input: Struct({}) }).ensures(({ next }) =>
    Eq.is(next.box.r.a, 1),
  )
  it.each([
    [
      'a literal',
      contract.implement({ apply: ({ state }) => [Transition.set(state.box, { r: { a: 1 } })] }),
    ],
    [
      'a record made',
      contract.implement({
        apply: ({ state }) => [
          Transition.set(state.box, Rec.make(Box, { r: Rec.make(R, { a: 1 }) })),
        ],
      }),
    ],
    [
      'an arm',
      contract.implement({
        apply: ({ state }) => [
          Transition.set(
            state.box.r,
            Expr.when(state.yes, { then: { a: 1, b: 2 }, else: { a: 1 } }),
          ),
        ],
      }),
    ],
  ])('%s', async (_, transition) => {
    expect(await Effect.runPromise(Prove.implements(contract, transition))).toMatchObject({
      _tag: 'True',
    })
  })
})

describe('a comparison reads the literal whole', () => {
  const $ = Path.forSchema(State)
  const held = { ...start, r: bare, box: { r: { a: 1, n: null } }, list: [bare] }
  it.each([
    ['a record', Eq.is($.r, { a: 1 })],
    ['a record, on the left', Eq.is({ a: 1 }, $.r)],
    ['inside a record', Eq.is($.box, { r: { a: 1 } })],
    ['inside a list', Eq.is($.list, [{ a: 1 }])],
    ['one of several', Eq.in($.r, [{ a: 2 }, { a: 1 }])],
    ['the arm of a choice', Eq.is($.r, Expr.when($.yes, { then: { a: 2 }, else: { a: 1 } }))],
    ['a default', Eq.is($.r, Opt.getOrElse($.maybe, { a: 1 }))],
  ])('%s', (_, term) => {
    expect(Expr.evaluate(term, held)).toBe(true)
    const ran = Compile.expr(term)(held)
    expect(ran).toMatchObject({ ok: true, value: true })
  })
})
