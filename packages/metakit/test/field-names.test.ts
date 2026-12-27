/**
 * A Schema that declares a field by a name no read gives back is refused by
 * every door that takes one, at any depth, naming the field and where it is.
 * What is data stays data: a literal's text, a key of a dictionary and a read
 * with no Schema give a lone surrogate as U+FFFD, and a name holding a NUL is
 * read and written as any other.
 * `pnpm mutate packages/metakit/test/field-names.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Compile from '../src/compile.js'
import * as Fn from '../src/fn.js'
import { Arr, Eq, Expr, Path, Rec, Transition } from '../src/index.js'
import * as Sql from '../src/sql.js'

const LONE = '\ud800'
const Named = Schema.Struct({ id: Schema.Int, [LONE]: Schema.Int })
class Held extends Schema.Class<Held>('field-names/Held')({ [LONE]: Schema.Int }) {}
const None = Schema.Struct({})
const Plain = Schema.Struct({ n: Schema.Int })

const depths: ReadonlyArray<readonly [name: string, schema: Path.SchemaOf, at: string]> = [
  ['a struct', Named, ''],
  ['a field', Schema.Struct({ a: Named }), ' at a'],
  ['a tuple', Schema.Struct({ a: Schema.Tuple([Schema.Int, Named]) }), ' at a[]'],
  ['a list', Schema.Struct({ a: Schema.Array(Named) }), ' at a[]'],
  ['a union member', Schema.Struct({ a: Schema.Union([Schema.String, Named]) }), ' at a'],
  ['an Option', Schema.Struct({ a: Schema.Option(Named) }), ' at a'],
  ['an optional field', Schema.Struct({ a: Schema.optionalKey(Named) }), ' at a'],
  ['a class', Schema.Struct({ a: Held }), ' at a'],
  ['a dictionary value', Schema.Struct({ a: Schema.Record(Schema.String, Named) }), ' at a.*'],
  ['a checked struct', Schema.Struct({ a: Named.check(Schema.makeFilter(() => true)) }), ' at a'],
]

const refusal = (at: string) =>
  `[metakit] a Schema declares the field "\\ud800"${at}: the name holds a lone surrogate`

describe('a field whose name holds a lone surrogate', () => {
  const doors: ReadonlyArray<readonly [name: string, take: (schema: Path.SchemaOf) => unknown]> = [
    ['Path.from', schema => Path.from(schema)],
    ['Expr.in', schema => Expr.in({ a: schema }, () => Expr.lit(1))],
    ['Fn.make', schema => Fn.make({ a: schema }, () => Expr.lit(1))],
    [
      'Transition.make, the state',
      state => Transition.make({ state, input: None, apply: () => [] }),
    ],
    [
      'Transition.make, the input',
      input => Transition.make({ state: Plain, input, apply: () => [] }),
    ],
  ]
  it.each(
    doors.flatMap(([door, take]) =>
      depths.map(([name, schema, at]) => [door, name, take, schema, at] as const),
    ),
  )('%s refuses it in %s', (_door, _name, take, schema, at) => {
    expect(() => take(schema)).toThrow(refusal(at))
    // Refused each time, not once.
    expect(() => take(schema)).toThrow(refusal(at))
  })

  it('is refused by the makers of a row and of a record', () => {
    expect(() => Rec.make(Named, { id: 1, [LONE]: 2 })).toThrow(refusal(''))
    expect(() => Arr.keyed(Named, row => row.id)).toThrow(refusal(''))
    expect(Result.isFailure(Sql.toCheck(Named, { dialect: 'sqlite' }))).toBe(true)
  })

  it('is refused in a Schema that holds itself, by a transition when it is made and by a path when it gets there', () => {
    interface Tree {
      readonly n: number
      readonly next: Tree | null
    }
    const Next: Schema.Codec<Tree> = Schema.Struct({
      n: Schema.Int,
      next: Schema.NullOr(Schema.suspend((): Schema.Codec<Tree> => Next)),
    })
    const Bad = Schema.Struct({ a: Schema.suspend(() => Named), next: Next })
    expect(() => Transition.make({ state: Bad, input: None, apply: () => [] })).toThrow(
      refusal(' at a'),
    )
    const path = Path.from(Bad)
    expect(() => path.a.id).toThrow(refusal(''))
    expect(Expr.eval(path.next.n, { a: { id: 1, [LONE]: 2 }, next: { n: 3, next: null } })).toBe(3)
  })
})

describe('text that is data, and a name that a read gives back', () => {
  it('a literal, a dictionary key and a read with no Schema give U+FFFD', () => {
    const State = Schema.Struct({
      tag: Schema.Literals([LONE, 'b']),
      all: Schema.Record(Schema.String, Schema.Int),
    })
    const state = Path.from(State)
    const value = { tag: LONE, all: { [LONE]: 1 } } as const
    for (const expr of [state.tag, Path.of<typeof State.Type>().tag])
      expect(Expr.eval(expr, value)).toBe('\ufffd')
    for (const expr of [state.all, Path.of<typeof State.Type>().all])
      expect(Expr.eval(expr, value)).toStrictEqual({ '\ufffd': 1 })
  })

  it.each(['\u0000', 'a\u0000b', '\ufffd', '\u{1f600}', '__proto__', ''])(
    'the name %j is read and written back, by the step and the page',
    name => {
      const Row = Schema.Struct({ id: Schema.Int, [name]: Schema.Int })
      const State = Schema.Struct({ row: Row, rows: Schema.Array(Row) })
      const held = (id: number, value: number) =>
        Object.fromEntries([
          ['id', id],
          [name, value],
        ])
      const step = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          // cast: a computed name is an index of the struct's type, which the fields do not say.
          Transition.replace(state.row, Row, { id: 2, [name]: 7 } as never),
          Transition.append(state.rows, Rec.make(Row, { id: 3, [name]: 8 } as never)),
        ],
      })
      // cast: as above.
      const start = { row: held(1, 5), rows: [held(1, 5)] } as never
      const wanted = { row: held(2, 7), rows: [held(1, 5), held(3, 8)] }
      expect(Result.getOrThrow(Transition.step(step, start, {})).state).toStrictEqual(wanted)
      expect(Compile.transition(step)(start, {})).toMatchObject({ ok: true, state: wanted })
      const same = Eq.is(Path.from(State).row, Rec.make(Row, { id: 1, [name]: 5 } as never))
      expect(Expr.eval(same, start)).toBe(true)
      expect(Compile.expr(same)(start)).toStrictEqual({ ok: true, value: true })
    },
  )
})
