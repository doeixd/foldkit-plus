/**
 * Row 323: a literal beside a declared place is written whole when the term is
 * built, a comparison that can never be true is refused there, and so is a
 * record that may leave a field out beside a term no Schema describes.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Compile from '../src/compile.js'
import * as Operation from '../src/operation.js'
import * as Transition from '../src/transition.js'
import { Arr, Eq, Expr, Opt, Path, Rec, Sets, Str } from '../src/index.js'

const Q = Schema.Struct({ a: Schema.Int, c: Schema.optionalKey(Schema.Int) })
const Env = Schema.Struct({
  q: Q,
  other: Q,
  box: Schema.Struct({ q: Q }),
  maybe: Schema.NullOr(Q),
  held: Schema.Option(Q),
  list: Schema.Array(Q),
  yes: Schema.Boolean,
  kind: Schema.Literals(['one', 'two']),
  any: Schema.Unknown,
  dict: Schema.Record(Schema.String, Schema.NullOr(Schema.Int)),
})
const $ = Path.forSchema(Env)
const env: typeof Env.Type = {
  q: { a: 1 },
  other: { a: 2, c: 3 },
  box: { q: { a: 2 } },
  maybe: null,
  held: Option.some({ a: 1 }),
  list: [{ a: 1 }],
  yes: false,
  kind: 'two',
  any: { a: 1 },
  dict: { x: null },
}

/** The one answer of evaluation, the compiled step, and the term with what is known filled in. */
const answer = (term: Expr.Expr<typeof Env.Type, unknown>): unknown => {
  const evaluated = Result.getOrThrow(Expr.evalResult(term, env))
  const run = Compile.expr(term)(env)
  expect(run.ok ? run.value : run.refusal).toStrictEqual(evaluated)
  const known = { q: env.q, list: env.list, maybe: env.maybe }
  const left = Expr.evalResult(Expr.residualize(term, known), env)
  expect(Result.getOrThrow(left)).toStrictEqual(evaluated)
  return evaluated
}

describe('a literal beside a declared place is whole', () => {
  it.each([
    ['Eq.is, on the right', Eq.is($.q, { a: 1 }), true],
    ['Eq.is, on the left', Eq.is({ a: 1 }, $.q), true],
    ['Eq.is, made apart', Eq.is($.q, Expr.lit({ a: 1 })), true],
    ['Eq.is, of a place that may be null', Eq.is($.maybe, { a: 1 }), false],
    ['Eq.is, of an Option', Eq.is($.held, { a: 1 }), true],
    ['Eq.is, in a list', Eq.is($.list, [{ a: 1 }]), true],
    ['Eq.isNot', Eq.isNot($.q, { a: 1 }), false],
    ['Eq.equals', Eq.equals($.q, { a: 1 }), true],
    ['Eq.in', Eq.in($.q, [{ a: 2 }, { a: 1 }]), true],
    ['Eq.among', Eq.among($.q, [{ a: 2 }, { a: 1 }]), true],
    [
      'Eq.is, in the arm of a choice',
      Eq.is($.q, Expr.when($.yes, { then: { a: 2 }, else: { a: 1 } })),
      true,
    ],
    ['a dictionary, as written', Eq.is($.dict, {}), false],
    ['a value of any kind, as written', Eq.is($.any, { a: 1 }), true],
  ])('%s', (_, term, want) => {
    expect(answer(term)).toBe(want)
  })

  const whole = { a: 1, c: null }
  it.each([
    ['a default', Opt.getOrElse($.maybe, { a: 1 })],
    ['an arm of Expr.when', Expr.when($.yes, { then: $.other, else: { a: 1 } })],
    ['an arm of Expr.match', Expr.match($.kind, { one: $.other, two: { a: 1 } })],
    ['the last arm of Expr.matchOrElse', Expr.matchOrElse($.kind, { one: $.other }, { a: 1 })],
    ['an arm of Opt.match', Opt.match($.maybe, { onNone: () => ({ a: 1 }), onSome: q => q })],
    ['a field of Rec.make', Rec.make(Schema.Struct({ q: Q }), { q: { a: 1 } }), { q: whole }],
    ['a field of Rec.with', Rec.with($.box, { q: { a: 1 } }), { q: whole }],
  ])('%s', (_, term, want: unknown = whole) => {
    expect(answer(term)).toStrictEqual(want)
  })

  it('an item of Arr.make', () => {
    const made = Arr.make(Schema.Array(Q), [{ a: 1 }])
    expect(answer(made)).toStrictEqual([whole])
    expect(answer(Eq.is($.list, made))).toBe(true)
  })

  it('an element of Arr.with, which no compiled step writes', () => {
    expect(Expr.evaluate(Arr.with($.list, 0, { a: 1 }), env)).toStrictEqual([whole])
  })

  it.each([
    ['a field it may not leave out', () => Eq.is($.q, JSON.parse('{"c":1}')), 'leaves out "a"'],
    ['a field no Schema declares', () => Eq.is($.q, JSON.parse('{"a":1,"z":1}')), 'has "z"'],
  ])('is refused by name: %s', (_, build, why) => {
    expect(build).toThrow(why)
  })

  it('holds text and names as a term reads them', () => {
    const Names = Path.forSchema(Schema.Struct({ r: Schema.Record(Schema.String, Schema.Int) }))
    const run = <A>(term: Expr.Expr<unknown, A>) => Expr.evaluate(term, {})
    expect(run(Expr.lit('\ud800'))).toBe('\ufffd')
    // What SQL binds and an artifact writes is the node's own value.
    expect(Path.nodeOf(Expr.lit('\ud800'))).toMatchObject({ value: '\ufffd' })
    expect(Path.nodeOf(Str.lt('a', '\ud800'))).toMatchObject({ args: [{}, { value: '\ufffd' }] })
    expect(run(Expr.lit({ '\ud800': '\udfff' }))).toStrictEqual({ '\ufffd': '\ufffd' })
    expect(Expr.evaluate(Eq.is(Names.r, { '\ud800': 1 }), { r: { '\ud800': 1 } })).toBe(true)
    expect(() => Expr.lit({ '\ud800': 1, '\ufffd': 2 })).toThrow('normalize to the same')
  })
})

describe('exact keys', () => {
  it.each([
    ['a null entry of a dictionary is an entry', Eq.is($.dict, {}), false],
    ['and equals itself', Eq.is($.dict, { x: null }), true],
    [
      'in a value of any kind',
      Eq.is(Expr.lit<Record<string, null>>({ x: null }), Expr.lit<Record<string, null>>({})),
      false,
    ],
  ])('%s', (_, term, want) => {
    expect(answer(term)).toBe(want)
  })

  it('a record a constructor gives has every declared field', () => {
    const More = Path.forSchema(Schema.Struct({ q: Q, more: Schema.Struct({ z: Schema.Int }) }))
    const state = { q: { a: 1 }, more: { z: 2 } }
    expect(Expr.evaluate(Rec.make(Q, { a: 1 }), {})).toStrictEqual({ a: 1, c: null })
    expect(Expr.evaluate(Rec.with(More.q, { a: 2 }), state)).toStrictEqual({ a: 2, c: null })
    expect(Expr.evaluate(Rec.merge(More.q, More.more), state)).toStrictEqual({
      a: 1,
      c: null,
      z: 2,
    })
  })

  it('a row is found by a key a literal names in part', () => {
    const Key = Schema.Struct({ a: Schema.Int, c: Schema.optionalKey(Schema.Int) })
    const Rows = Path.forSchema(Schema.Struct({ rows: Schema.Array(Schema.Struct({ k: Key })) }))
    const found = Arr.find(Rows.rows, row => Eq.is(row.k, { a: 1 }))
    expect(Expr.evaluate(found, { rows: [{ k: { a: 1 } }] })).toStrictEqual({
      k: { a: 1, c: null },
    })
  })
})

describe('an arm of another kind', () => {
  const Closed = Schema.TaggedStruct('Closed', { by: Schema.optionalKey(Schema.String) })
  const Editing = Schema.TaggedStruct('Editing', { draft: Schema.String })
  const phases = Path.forSchema(
    Schema.Struct({ yes: Schema.Boolean, editing: Editing, closed: Closed }),
  )
  const state = {
    yes: true,
    editing: { _tag: 'Editing' as const, draft: 'x' },
    closed: { _tag: 'Closed' as const },
  }
  const mixed = () =>
    Expr.when(phases.yes, { then: { _tag: 'Closed' as const }, else: phases.editing })

  it('stays as written, and no Schema is claimed for the choice', () => {
    expect(Expr.evaluate(mixed(), state)).toStrictEqual({ _tag: 'Closed' })
    expect(() => Eq.is(phases.closed, JSON.parse('[0]').fill(mixed())[0])).not.toThrow()
  })

  it('is whole beside the arm it is of the kind of', () => {
    const two = Expr.when(phases.yes, { then: { _tag: 'Closed' as const }, else: phases.closed })
    expect(Expr.evaluate(two, state)).toStrictEqual({ _tag: 'Closed', by: null })
    expect(Expr.evaluate(Eq.is(two, phases.closed), state)).toBe(true)
  })
})

describe('a written literal with a key its place does not declare', () => {
  const over = { x: 1, y: 2 }
  const X = Schema.Struct({ x: Schema.Int })
  const XY = Schema.Struct({ x: Schema.Int, y: Schema.optionalKey(Schema.Int) })

  it('leaves the key out', () => {
    expect(Expr.evaluate(Rec.make(Schema.Struct({ in: X }), { in: over }), {})).toStrictEqual({
      in: { x: 1 },
    })
  })

  it('is of the alternative that declares it', () => {
    const either = Schema.Struct({ in: Schema.Union([X, XY]) })
    expect(Expr.evaluate(Rec.make(either, { in: over }), {})).toStrictEqual({ in: over })
  })

  it('is the canonical list of a set, as the set stored there reads', () => {
    const Row = Schema.Struct({ tags: Sets.of(Schema.Int) })
    const given = Path.forSchema(Schema.Struct({ v: Schema.Array(Schema.Int), row: Row }))
    const state = { v: [3, 1, 3], row: { tags: new Set([1, 3]) } }
    const [written, read] = [Rec.make(Row, { tags: [3, 1, 3] }), given.row].map(made =>
      Expr.evaluate(made, state),
    )
    expect(written).toStrictEqual({ tags: [1, 3] })
    expect(written).toStrictEqual(read)
    expect(Expr.evaluate(Eq.is(given.row.tags, [3, 1, 3]), state)).toBe(true)
  })

  it('is refused in a comparison, which it could never make true', () => {
    const Env = Path.forSchema(Schema.Struct({ in: X }))
    expect(() => Eq.is(Env.in, over)).toThrow('has "y"')
  })
})

describe('a written literal is whole', () => {
  const Row = Schema.Struct({ id: Schema.Int, q: Q, c: Schema.optionalKey(Schema.Int) })
  const State = Schema.Struct({ q: Q, rows: Schema.Array(Row) })
  const start: typeof State.Type = { q: { a: 9, c: 9 }, rows: [{ id: 1, q: { a: 9, c: 9 } }] }
  const input = Schema.Struct({})

  it.each([
    [
      'set',
      Transition.make({
        state: State,
        input,
        apply: ({ state }) => [Transition.set(state.q, { a: 1 })],
      }),
      { ...start, q: { a: 1 } },
    ],
    [
      'append',
      Transition.make({
        state: State,
        input,
        apply: ({ state }) => [Transition.append(state.rows, { id: 2, q: { a: 1 } })],
      }),
      { ...start, rows: [...start.rows, { id: 2, q: { a: 1 } }] },
    ],
    [
      'patch',
      Transition.make({
        state: State,
        input,
        apply: ({ state }) => [Transition.patch(state.rows, 1, () => ({ q: { a: 1 } }))],
      }),
      { ...start, rows: [{ id: 1, q: { a: 1 } }] },
    ],
    [
      'setAt',
      Transition.make({
        state: State,
        input,
        apply: ({ state }) => [Transition.setAt(state.rows, 0, { id: 1, q: { a: 1 } })],
      }),
      { ...start, rows: [{ id: 1, q: { a: 1 } }] },
    ],
  ])('%s stores no field that holds nothing', (name, transition, want) => {
    const { state } = Result.getOrThrow(Transition.step(transition, start, {}))
    expect(state).toStrictEqual(want)
    if (name === 'setAt') return // no compiled step writes a record at an index
    const compiled = Compile.transition(transition)(start, {})
    expect(compiled).toMatchObject({ state: want })
  })
})

describe('a comparison that can never be true is refused where it is built', () => {
  const Two = Path.forSchema(
    Schema.Struct({
      a: Schema.Struct({ x: Schema.Int }),
      b: Schema.Struct({ x: Schema.Int, y: Schema.optionalKey(Schema.Int) }),
      maybeA: Schema.NullOr(Schema.Struct({ x: Schema.Int })),
      maybeB: Schema.NullOr(Schema.Struct({ x: Schema.Int, y: Schema.Int })),
      listA: Schema.Array(Schema.Struct({ x: Schema.Int })),
      nested: Schema.Struct({ in: Schema.Struct({ x: Schema.Int }) }),
      nestedB: Schema.Struct({ in: Schema.Struct({ y: Schema.Int }) }),
      holdsA: Schema.Struct({ l: Schema.Array(Schema.Struct({ x: Schema.Int })) }),
      holdsB: Schema.Struct({ l: Schema.Array(Schema.Struct({ y: Schema.Int })) }),
      either: Schema.Union([Schema.Struct({ x: Schema.Int }), Schema.Struct({ y: Schema.Int })]),
      dict: Schema.Record(Schema.String, Schema.Int),
    }),
  )
  // The types refuse most of these: `any` stands for a program that is not typed.
  const untyped = (value: unknown) => JSON.parse('[null]').fill(value)[0]

  it.each([
    ['a field one side lacks', () => Eq.is(Two.a, untyped(Two.b)), 'only the right side has "y"'],
    [
      'a field of a field',
      () => Eq.equals(Two.nested, untyped(Two.nestedB)),
      'only the left side has "x"',
    ],
  ])('%s', (_, build, why) => {
    expect(build).toThrow(why)
  })

  it.each([
    ['both may be null', () => Eq.is(Two.maybeA, untyped(Two.maybeB))],
    ['both may be an empty list', () => Eq.is(Two.holdsA, untyped(Two.holdsB))],
    ['one alternative fits', () => Eq.is(Two.either, untyped(Two.a))],
    ['no field tells them apart', () => Eq.isNot(Two.listA, untyped(Two.a))],
    ['a dictionary may have the fields', () => Eq.is(Two.dict, untyped(Two.a))],
    [
      'the fields both have',
      () =>
        Eq.is(
          Rec.pick(Two.b, b => [b.x]),
          Two.a,
        ),
    ],
  ])('is built where %s', (_, build) => {
    expect(build).not.toThrow()
  })
})

describe('a record that may leave a field out, beside a term with no Schema', () => {
  const opaque = Expr.opaque({ name: 'lookup' }, (e: typeof Env.Type) => e.q)
  const plain = Path.of<typeof Env.Type>()
  const Whole = Path.forSchema(Schema.Struct({ w: Schema.Struct({ a: Schema.Int }) }))
  const ask = Operation.define({ id: 'test.ask', version: 1, args: [Schema.Int], returns: Q })

  it.each([
    ['an opaque term', () => Eq.is($.q, opaque), 'the opaque term "lookup"'],
    ['one in an arm', () => Eq.is($.q, Expr.when($.yes, { then: null, else: opaque })), 'lookup'],
    ['a path', () => Eq.is($.q, plain.other), 'the path "other"'],
    ['in a list', () => Eq.equals($.list, plain.list), 'may leave out "c"'],
  ])('is refused beside %s', (_, build, why) => {
    expect(build).toThrow(why)
  })

  it.each([
    [
      'nothing may be left out',
      () => Eq.is(Whole.w, Path.of<{ readonly w: { readonly a: number } }>().w),
    ],
    ['an operation has a result Schema', () => Eq.is($.q, ask(1))],
    ['neither side has a Schema', () => Eq.is(plain.q, opaque)],
  ])('is built where %s', (_, build) => {
    expect(build).not.toThrow()
  })
})

describe('a list written for a field that is a set in one alternative and an array in another', () => {
  const Row = Schema.Union([
    Schema.Struct({ id: Schema.String, kind: Schema.Literal('set'), data: Sets.of(Schema.Int) }),
    Schema.Struct({
      id: Schema.String,
      kind: Schema.Literal('arr'),
      data: Schema.Array(Schema.Int),
    }),
  ])
  const State = Schema.Struct({
    rows: Schema.Array(Row),
    one: Row,
    given: Schema.Array(Schema.Int),
  })
  const set: typeof Row.Type = { id: 'a', kind: 'set', data: new Set([1]) }
  const arr: typeof Row.Type = { id: 'a', kind: 'arr', data: [1, 1] }
  const base = { state: State, input: Schema.Struct({}) }
  const stepped = <E>(
    row: typeof Row.Type,
    step: Transition.Transition<typeof State.Type, {}, E, Transition.NoSupplied>,
  ) => Result.getOrThrow(Transition.step(step, { rows: [row], one: row, given: [3, 3] }, {})).state

  it('is what the tag beside it says, in a row appended and in a patch', () => {
    const asArray = stepped(
      set,
      Transition.make({
        ...base,
        apply: ({ state }) => [
          Transition.append(state.rows, { id: 'b', kind: 'arr', data: [3, 3] }),
        ],
      }),
    )
    expect(asArray.rows).toStrictEqual([set, { id: 'b', kind: 'arr', data: [3, 3] }])
    const asSet = stepped(
      arr,
      Transition.make({
        ...base,
        apply: ({ state }) => [
          Transition.append(state.rows, { id: 'b', kind: 'set', data: [3, 3] }),
        ],
      }),
    )
    expect(asSet.rows).toStrictEqual([arr, { id: 'b', kind: 'set', data: new Set([3]) }])
    const patched = stepped(
      arr,
      Transition.make({
        ...base,
        apply: ({ state }) => [
          Transition.patch(state.rows, 'a', () => ({ kind: 'set', data: [3, 3] })),
        ],
      }),
    )
    expect(patched.rows).toStrictEqual([{ id: 'a', kind: 'set', data: new Set([3]) }])
  })

  it('is completed by the alternative its tag names, where another reads it apart', () => {
    const Box = Schema.Union([
      Schema.Struct({
        id: Schema.String,
        kind: Schema.Literal('one'),
        box: Schema.Struct({ x: Schema.Int }),
      }),
      Schema.Struct({
        id: Schema.String,
        kind: Schema.Literal('two'),
        box: Schema.Struct({ x: Schema.Int, y: Schema.optionalKey(Schema.Int) }),
      }),
    ])
    const Boxes = Schema.Struct({ rows: Schema.Array(Box) })
    const append = Transition.make({
      state: Boxes,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.append(state.rows, { id: 'a', kind: 'one', box: { x: 1 } }),
      ],
    })
    expect(Result.getOrThrow(Transition.step(append, { rows: [] }, {})).state).toStrictEqual({
      rows: [{ id: 'a', kind: 'one', box: { x: 1 } }],
    })
  })

  it.each([
    [set, new Set([3])],
    [arr, [3, 3]],
  ])('is what the tag the state holds says, where the write names none: %o', (row, data) => {
    const written = stepped(
      row,
      Transition.make({
        ...base,
        apply: ({ state }) => [
          Transition.patch(state.rows, 'a', () => ({ data: [3, 3] })),
          Transition.set(state.one.data, [3, 3]),
        ],
      }),
    )
    const asTerm = stepped(
      row,
      Transition.make({
        ...base,
        apply: ({ state }) => [
          Transition.patch(state.rows, 'a', () => ({ data: state.given })),
          Transition.set(state.one.data, state.given),
        ],
      }),
    )
    expect(written).toStrictEqual({
      rows: [{ ...row, data }],
      one: { ...row, data },
      given: [3, 3],
    })
    expect(written).toStrictEqual(asTerm)
  })
})
