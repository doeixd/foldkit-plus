/**
 * A path has members of its own (`node`, `segments`, `pipe`), and a Schema may
 * declare fields of the same names. Every name a path or `Object` has is asked
 * here at every kind of place: it is the field, or it is the path's own, which
 * no operand takes. The names are read off a path, so one added later is asked.
 * `pnpm mutate packages/metakit/test/path-own-names.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Path, Rec, Transition } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Relation from '@doeixd/metakit/relation'

const stringNames = (value: object): ReadonlyArray<string> =>
  Reflect.ownKeys(value).filter(key => typeof key === 'string')

const sample = Path.forSchema(Schema.Struct({ n: Schema.Int }))
/** What a path answers to under a name of its own. */
const own = [...stringNames(sample), ...stringNames(Object(Reflect.getPrototypeOf(sample)))]
/** What every object, or a promise, answers to, none of which a path keeps. */
const inherited = [...stringNames(Object.prototype), 'then'].filter(name => !own.includes(name))

const fields = (name: string) => Schema.Struct({ [name]: Schema.Int, other: Schema.Int })

/** The accessor of the thing that has the field `name`, at each kind of place. */
const places: Readonly<Record<string, (name: string) => unknown>> = {
  'the root': name => Path.forSchema(fields(name)),
  'a struct': name => Path.forEnv({ row: fields(name) }).row,
  'a variant': name =>
    Path.forEnv({
      row: Schema.Union([
        Schema.TaggedStruct('A', { [name]: Schema.Int }),
        Schema.TaggedStruct('B', {}),
      ]),
    }).row,
  'a record': () => Path.forEnv({ row: Schema.Record(Schema.String, Schema.Int) }).row,
  'an optional field': name =>
    Path.forEnv({ row: Schema.Struct({ [name]: Schema.optionalKey(Schema.Int) }) }).row,
  'no Schema': () => Path.of<{ readonly row: object }>().row,
  'an element of a list': name => {
    const { rows } = Path.forEnv({ rows: Schema.Array(fields(name)) })
    const seen: Array<unknown> = []
    Arr.any(rows, each => {
      seen.push(Reflect.get(each, name), Path.isPath(each))
      return true
    })
    return { [name]: seen[0], ...(seen[1] === true ? {} : { missed: true }) }
  },
  'a related row': name => {
    const related = Relation.make('related', fields(name))
    const { row } = Path.forEnv({ row: Schema.Struct({ id: Schema.Int }) })
    const seen: Array<unknown> = []
    Relation.any(row, related, each => {
      seen.push(Reflect.get(each, name))
      return true
    })
    return { [name]: seen[0] }
  },
}

const { row: typed } = Path.forEnv({
  row: Schema.Struct({ n: Schema.Int, tags: Schema.Array(Schema.String) }),
})
/** What was read, as a reader with no types gives it. */
type Given = () => ReturnType<typeof Reflect.get>
const operands: Readonly<Record<string, (given: Given) => unknown>> = {
  'Eq.is': given => Eq.is(typed.n, given()),
  'Eq.equals, on the left': given => Eq.equals(given(), Expr.lit(1)),
  'Eq.among': given => Eq.among(typed.n, given()),
  'Num.add': given => Num.add(typed.n, given()),
  'Arr.has': given => Arr.has(given(), 'a'),
  'Expr.lit': given => Expr.lit(given()),
  'inside a literal': given => Expr.lit({ held: [given()] }),
  'Rec.make': given => Rec.make(Schema.Struct({ n: Schema.Int }), { n: given() }),
  'Transition.set': given =>
    Transition.make({
      state: Schema.Struct({ n: Schema.Int }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, given())],
    }),
}

describe('a field named as a path`s own member', () => {
  it('asks every name a path has', () => {
    expect(own).toEqual(
      expect.arrayContaining(['ast', 'node', 'pipe', 'segments', 'toJSON', 'toString']),
    )
    expect(inherited).toContain('constructor')
    expect(inherited).toContain('__proto__')
  })

  describe.each(Object.entries(places))('of %s', (_, at) => {
    it.each(inherited)('%s is the field', name => {
      const read: unknown = Reflect.get(Object(at(name)), name)
      expect(Path.isPath(read) && Path.segmentsOf(read).at(-1)).toBe(name)
    })

    it.each(own)('%s is the path`s own, which every operand refuses by name', name => {
      const given: Given = () => Reflect.get(place, name)
      const place = Object(at(name))
      expect(Path.isPath(given())).toBe(false)
      for (const [operand, take] of Object.entries(operands)) {
        expect(() => take(given), operand).toThrow(
          // Effect's one Option of nothing is every path's of no Schema, so it bears no mark.
          at === places['no Schema'] && name === 'ast'
            ? 'must be a number, boolean'
            : `must not hold a path's own ${name}; read a field of that name with Path.at(path, '${name}')`,
        )
      }
    })
  })

  it.each([...own, ...inherited])('%s is read by the call the refusal names', name => {
    const { row } = Path.forEnv({ row: Schema.Record(Schema.String, Schema.Int) })
    const read = Path.at(row, name)
    const env = { row: Object.fromEntries([[name, 7]]) }
    expect(Expr.evaluate(Num.add(read, 1), env)).toBe(8)
  })

  it.each(own)('%s, held as an Option, is read as its value or null', name => {
    const { row } = Path.forEnv({ row: Schema.Struct({ [name]: Schema.Option(Schema.Int) }) })
    const read = Path.at(row, name)
    expect(Option.isSome(Path.astOf(read))).toBe(true)
    const held = (value: Option.Option<number>) => ({ row: Object.fromEntries([[name, value]]) })
    expect(Expr.evaluate(Eq.equals(read, 7), held(Option.some(7)))).toBe(true)
    expect(Expr.evaluate(Eq.equals(read, 7), held(Option.none()))).toBe(null)
  })

  it.each(own)('%s is a key a keyed list finds and removes by', name => {
    const State = Schema.Struct({
      items: Arr.keyed(
        fields(name),
        Key.by(each => ({ key: Reflect.get(Object(each), name) })),
      ),
      total: Schema.Int,
    })
    const item = (key: number) => ({ other: 0, ...Object.fromEntries([[name, key]]) })
    const state = Schema.decodeUnknownSync(State)({ items: [item(1), item(2)], total: 0 })
    const { state: read } = Path.forEnv({ state: State })
    expect(Expr.evaluate(Arr.byKey(read.items, { key: 2 }), { state })).toEqual(item(2))
    const drop = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.remove(state.items, { key: 2 })],
    })
    const left = Result.getOrThrow(Transition.step(drop, state, {})).state.items
    expect(Keyed.toArray(left)).toEqual([item(1)])
  })

  it.each(own)('%s, the path`s own, is no field a key selector picks', name => {
    expect(() => Arr.keyed(fields(name), each => Reflect.get(each, name))).toThrow(
      `returned a path's own ${name}; read a field of that name with Path.at(each, '${name}')`,
    )
  })

  it('takes a list equal to a path`s segments, which is the caller`s own', () => {
    expect(Expr.show(Arr.has([...Path.segmentsOf(typed.n)], 'row'))).toBe(
      'arr.has(["row","n"], "row")',
    )
  })
})
