/** Fields remain readable when the object or Effect protocol probes their names. */
import { inspect } from 'node:util'
import { Equal, Hash, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Path, Transition } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Relation from '@doeixd/metakit/relation'

const former = ['ast', 'node', 'pipe', 'segments', 'toJSON', 'toString'] as const
const names = [...new Set([...former, ...Object.getOwnPropertyNames(Object.prototype), 'then'])]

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

describe('a field may have any string name', () => {
  it('keeps only the Effect protocol methods on string keys', () => {
    for (const term of [Path.forSchema(fields('node')), Path.make(['n']), Expr.lit(1)]) {
      expect(Object.getOwnPropertyNames(term)).toEqual([])
      expect(Object.getOwnPropertyNames(Object.getPrototypeOf(term)).sort()).toEqual(
        [Equal.symbol, Hash.symbol].sort(),
      )
    }
  })

  it('leaves the Effect protocols callable and reads fields of those names by Path.at', () => {
    const Row = Schema.Struct({ [Equal.symbol]: Schema.Int, [Hash.symbol]: Schema.Int })
    const row = Path.forSchema(Row)
    const other = Path.forSchema(Row)
    expect(Equal.equals(row, other)).toBe(true)
    expect(Hash.hash(row)).toBe(Hash.hash(other))
    const env = { [Equal.symbol]: 1, [Hash.symbol]: 2 }
    for (const name of [Equal.symbol, Hash.symbol] as const) {
      expect(typeof row[name]).toBe('function')
      expect(Expr.evaluate(Path.at(row, name), env)).toBe(env[name])
    }
  })

  describe.each(Object.entries(places))('of %s', (_, at) => {
    it.each(names)('%s is the field', name => {
      const read: unknown = Reflect.get(Object(at(name)), name)
      expect(Path.isPath(read) && Path.segmentsOf(read).at(-1)).toBe(name)
    })
  })

  it('reads each field in both variants', () => {
    const schema = {
      node: Schema.Int,
      segments: Schema.Int,
      ast: Schema.Int,
      pipe: Schema.Int,
      toString: Schema.Int,
      toJSON: Schema.Int,
    }
    const row = Path.forSchema(
      Schema.Union([Schema.TaggedStruct('Left', schema), Schema.TaggedStruct('Right', schema)]),
    )
    const values = { node: 1, segments: 2, ast: 3, pipe: 4, toString: 5, toJSON: 6 }
    for (const key of former) {
      const read = row[key]
      expect(read).toBe(Path.at(row, key))
      for (const _tag of ['Left', 'Right'] as const)
        expect(Expr.evaluate(read, { _tag, ...values })).toBe(values[key])
    }
  })

  it('uses the field of the row as the list operand', () => {
    const { row } = Path.forEnv({
      row: Schema.Struct({ segments: Schema.Array(Schema.String), tag: Schema.String }),
    })
    const includes = Arr.has(row.segments, row.tag)
    expect(Expr.evaluate(includes, { row: { segments: ['a'], tag: 'row' } })).toBe(false)
    expect(Expr.evaluate(includes, { row: { segments: ['a'], tag: 'a' } })).toBe(true)
    expect(Expr.show(Arr.has(Path.segmentsOf(row), 'row'))).toBe('arr.has(["row"], "row")')
  })

  it('prints and serializes a path without calling either field', () => {
    const { row } = Path.forEnv({
      row: Schema.Struct({ toString: Schema.String, toJSON: Schema.String }),
    })
    const env = { row: { toString: 'first', toJSON: 'second' } }
    expect(String(row)).toBe('Path(row)')
    expect(inspect(row)).toBe('Path(row)')
    expect(JSON.stringify(row)).toBe('{}')
    expect(Expr.evaluate(row.toString, env)).toBe('first')
    expect(Expr.evaluate(row.toJSON, env)).toBe('second')
  })

  it.each(names)('%s is read by dynamic name', name => {
    const { row } = Path.forEnv({ row: Schema.Record(Schema.String, Schema.Int) })
    const read = Path.at(row, name)
    expect(read).toBe(Reflect.get(row, name))
    const env = { row: Object.fromEntries([[name, 7]]) }
    expect(Expr.evaluate(Num.add(read, 1), env)).toBe(8)
  })

  it.each(former)('%s, held as an Option, is read as its value or null', name => {
    const { row } = Path.forEnv({ row: Schema.Struct({ [name]: Schema.Option(Schema.Int) }) })
    const read = Path.at(row, name)
    expect(Option.isSome(Path.astOf(read))).toBe(true)
    const held = (value: Option.Option<number>) => ({ row: Object.fromEntries([[name, value]]) })
    expect(Expr.evaluate(Eq.equals(read, 7), held(Option.some(7)))).toBe(true)
    expect(Expr.evaluate(Eq.equals(read, 7), held(Option.none()))).toBe(null)
  })

  it.each(former)('%s is a key a keyed list finds and removes by', name => {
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
})
