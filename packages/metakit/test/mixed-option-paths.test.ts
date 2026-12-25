import { BigDecimal, DateTime, Duration, Effect, Option, Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Compile from '../src/compile.js'
import { Arr, Eq, Expr, Path, Sets } from '../src/index.js'

const held = Schema.Option(Schema.Int)
const Some = Schema.TaggedStruct('Some', { value: Schema.Int })
const plain = { v: { _tag: 'Some', value: 7 } } as const
const genuine = { v: Option.some(7) }
const reason = /union mixing Option/

const observed = <A>(accepts: (value: unknown) => value is A, id: string) => {
  const called = vi.fn()
  const schema = Schema.declare(
    (value): value is A => {
      called()
      return accepts(value)
    },
    { representation: { id, payload: null } },
  )
  return { called, schema }
}

const record = observed(Schema.is(Some), 'test/record')
const tag = observed(Schema.is(Schema.Literal('Some')), 'test/tag')
const voidTag = Schema.Struct({ _tag: Schema.Void, value: Schema.Int })
const alternatives = [
  ['object', Schema.ObjectKeyword],
  ['declared record', record.schema],
  ['declared tag', Schema.Struct({ _tag: tag.schema, value: Schema.Int })],
  ['void', Schema.Void],
  ['void tag', voidTag],
] as const

it.each(alternatives)('refuses a mixed Option and %s without running predicates', (_, other) => {
  expect(Schema.is(other)(plain.v)).toBe(true)
  // A caller can supply a value accepted by Schema.is without first decoding it.
  if (other === Schema.Void) expect(Schema.decodeUnknownSync(other)(plain.v)).toBeUndefined()
  if (other === voidTag)
    expect(Schema.decodeUnknownSync(other)(plain.v)).toStrictEqual({ _tag: undefined, value: 7 })
  record.called.mockClear()
  tag.called.mockClear()
  for (const mixed of [Schema.Union([held, other]), Schema.Union([other, held])]) {
    const Root = Schema.Struct({ v: mixed })
    type State = typeof Root.Type
    const ast = Option.some(mixed.ast)
    expect(() => Path.forSchema(Root).v).toThrow(reason)
    expect(() => Path.forEnv({ v: mixed }).v).toThrow(reason)
    expect(() => Path.accessor<State, State>([], Option.some(Root.ast)).v).toThrow(reason)
    expect(() => Path.root<typeof mixed.Type>(ast)).toThrow(reason)
    expect(() => Path.make(['v'], ast)).toThrow(reason)
    expect(() => Path.field<State, 'v'>('v', ast)).toThrow(reason)
    expect(() => Path.child(Path.forSchema(Root), 'v', mixed.ast)).toThrow(reason)
    const raw = Path.compose(Path.forSchema(Root), Path.of<State>().v)
    expect(() => Compile.expr(raw)).toThrow(reason)
  }
  expect(record.called).not.toHaveBeenCalled()
  expect(tag.called).not.toHaveBeenCalled()
})

it('checks the receiving path before comparing its interface with the writer', async () => {
  const writer = Schema.Struct({ v: held })
  const term = Eq.is(Path.forSchema(writer).v, 7)
  const wire: unknown = JSON.parse(
    JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(term))),
  )
  const receive = <S extends Schema.Top>(schema: S) =>
    Artifact.decodeForSchema(wire, { schema, result: Schema.Boolean })
  const accepted = await Effect.runPromise(receive(writer))
  expect(Expr.evaluate(accepted, genuine)).toBe(true)
  record.called.mockClear()
  tag.called.mockClear()
  for (const [, other] of alternatives) {
    const receiver = Schema.Struct({ v: Schema.Union([held, other]) })
    const failure = await Effect.runPromise(Effect.flip(receive(receiver)))
    expect(failure).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'scope',
      path: 'v',
      detail: expect.stringMatching(reason),
    })
  }
  expect(record.called).not.toHaveBeenCalled()
  expect(tag.called).not.toHaveBeenCalled()
})

it('keeps a disjoint tagged record whole and opens the genuine Option', () => {
  const other = Schema.TaggedStruct('Other', { value: Schema.Int })
  const schema = Schema.Struct({ v: Schema.Union([held, other]) })
  const path = Path.forSchema(schema).v
  const input = { v: { _tag: 'Other', value: 7 } } as const
  expect(Expr.evaluate(path, input)).toStrictEqual(input.v)
  expect(Expr.evaluate(path, genuine)).toBe(7)
  expect(Expr.evaluate(path, { v: Option.none() })).toBeNull()
})

const keyed = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const rows = Schema.decodeUnknownSync(keyed)([{ id: 9 }])
const opaque = [
  ['Date', Schema.Date, new Date(0)],
  ['RegExp', Schema.RegExp, /plain/],
  ['Duration', Schema.Duration, Duration.seconds(5)],
  ['BigDecimal', Schema.BigDecimal, BigDecimal.make(1n, 0)],
  ['DateTimeUtc', Schema.DateTimeUtc, DateTime.makeUnsafe(0)],
] as const

it.each(opaque)(
  'keeps an Effect %s beside an Option, bare or in a shape of its own',
  (_, other, value) => {
    const raw = Schema.Union([held, other])
    expect(Schema.is(raw)(value)).toBe(true)
    const bare = Path.forSchema(Schema.Struct({ v: raw })).v
    expect(Expr.evaluate(bare, { v: value })).toBe(value)
    expect(Expr.evaluate(bare, genuine)).toBe(7)
    expect(Expr.evaluate(bare, { v: Option.none() })).toBeNull()
    const wrapped = Schema.TaggedStruct('Other', { value: other })
    const schema = Schema.Union([held, wrapped])
    const input = { _tag: 'Other', value } as const
    const path = Path.forSchema(schema)
    expect(Expr.evaluate(path, input)).toStrictEqual(input)
    expect(Expr.evaluate(path, genuine.v)).toBe(7)
  },
)

const disjoint = [
  ['keyed list', keyed, rows],
  ['set', Sets.of(Schema.Int), new Set([3, 1])],
] as const

it.each(disjoint)('keeps a genuine %s beside an Option', (_, other, value) => {
  const schema = Schema.Struct({ v: Schema.Union([held, other]) })
  const path = Path.forSchema(schema).v
  const input = { v: value }
  expect(Schema.is(schema)(input)).toBe(true)
  expect(Expr.evaluate(path, input)).toStrictEqual(value instanceof Set ? [1, 3] : value)
  expect(Expr.evaluate(path, genuine)).toBe(7)
  expect(Compile.expr(path)(plain)).toStrictEqual({ ok: true, value: 7 })
})

it.each([...disjoint, ...opaque])(
  'rejects a declaration copying the annotations of %s',
  (_, other) => {
    const imitation = Schema.declare(Schema.is(Some), { ...other.ast.annotations })
    expect(Schema.is(imitation)(plain.v)).toBe(true)
    const schema = Schema.Struct({ v: Schema.Union([held, imitation]) })
    expect(() => Path.forSchema(schema).v).toThrow(reason)
  },
)

it('keeps a Date alternative without calling its filter', () => {
  const check = vi.fn(() => true)
  const date = Schema.DateFromString.check(Schema.makeFilter<Date>(check))
  const schema = Schema.Struct({ v: Schema.Union([held, date]) })
  expect(Expr.evaluate(Path.forSchema(schema).v, genuine)).toBe(7)
  expect(check).not.toHaveBeenCalled()
})
