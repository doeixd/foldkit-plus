/**
 * A key is compared by its value, an `Option`'s opened. A test that reads the
 * key another way pins no row and takes no key in its place, so `Graph.disjoint`
 * says two steps are apart only where the run agrees, and a keyed list answers
 * as the same rows in a plain list do.
 */
import { Arr, Bool, Eq, Expr, Node, Opt, Path, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as Keyed from '@doeixd/metakit/keyed'
import { BigDecimal, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { pinOf } from '../src/keyedPin.js'
import { givesKey } from '../src/keyRead.js'
import { HELD_READS } from '../src/readPlan.js'

const Row = Schema.Struct({ id: Schema.Option(Schema.Int), x: Schema.Int })
const Rows = Arr.keyed(Row, each => each.id)
const State = Schema.Struct({ rows: Rows })
const Plain = Schema.Struct({ rows: Schema.Array(Row) })
const held = [
  { id: Option.some(1), x: 1 },
  { id: Option.none(), x: 2 },
  { id: Option.some(7), x: 4 },
]
const start = { rows: Keyed.make(Rows, held) }

type Test = (id: Expr.Expr<any, any>) => Expr.Expr<any, boolean | null>
const lit = (value: any): Expr.Expr<unknown, any> => Expr.fromNode(Node.Lit({ value }))
const tests: Readonly<Record<string, Test>> = {
  'is 1': id => Eq.is(id, 1),
  'is Some(1)': id => Eq.is(id, lit(Option.some(1))),
  isSome: id => Opt.isSome(id),
  isNone: id => Opt.isNone(id),
  'is 1, and some': id => Bool.and(Eq.is(id, 1), Opt.isSome(id)),
  'is Some(1), and some': id => Bool.and(Eq.is(id, lit(Option.some(1))), Opt.isSome(id)),
}
/** The key read as each form takes it, and as its Schema declares. */
const forms: Readonly<Record<string, (id: any) => Expr.Expr<any, any>>> = {
  declared: id => id,
  ...Object.fromEntries(
    HELD_READS.flatMap(end =>
      (['declared', 'logical'] as const).map(terminal => [
        `${end}, ${terminal}`,
        ({ node }: { readonly node: Node.PathNode }) =>
          Expr.fromNode(
            Node.Path({
              ...node,
              ast: Option.none(),
              forms: { positions: [...node.forms.positions.slice(0, -1), end], terminal },
            }),
          ),
      ]),
    ),
  ),
}
const asked = Object.entries(forms).flatMap(([form, read]) =>
  Object.entries(tests).map(([name, test]) => ({
    name: `${name}, read as ${form}`,
    form,
    test: (row: any): any => test(read(row.id)),
  })),
)
const { rows } = Path.from(State)
const sumOf = (test: (row: any) => any) => Arr.sum(rows, each => each.x, test)

const steps = {
  'a patch of row 1': Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.patch(state.rows, 1, () => ({ x: 9 }))],
  }),
  'a patch of the row with no key': Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.patch(state.rows, null, () => ({ x: 9 }))],
  }),
  ...Object.fromEntries(
    asked.map(({ name, test }) => [
      `a patch where ${name}`,
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.patchWhere(state.rows, test, () => ({ x: 9 }))],
      }),
    ]),
  ),
}

/** Whether a test of `key` against an input of its Schema pins the row. */
const pins = (key: Schema.Top): boolean => {
  const Each = Schema.Struct({ id: key })
  const $ = Path.from(Schema.Struct({ rows: Schema.Array(Each), id: key }))
  const any = Arr.any($.rows, row => Eq.is((row as any).id, ($ as any).id))
  return Option.isSome(pinOf(any.node as Node.Rows))
}

describe('a key put in place of a read of it', () => {
  it.each([
    ['a Redacted', Schema.Redacted(Schema.String)],
    ['a Date', Schema.Date],
    ['a BigDecimal', Schema.BigDecimal],
    ['a Date or null', Schema.NullOr(Schema.Date)],
    ['a suspended Date', Schema.suspend(() => Schema.Date)],
  ])('%s is never an Option, so any read of it gives the key', (_, key) => {
    for (const end of HELD_READS)
      expect(givesKey({ positions: [end], terminal: 'logical' }, Option.some(key.ast))).toBe(true)
    expect(pins(key)).toBe(true)
  })

  const either = Schema.declare((value: unknown): value is unknown => Option.isOption(value))
  it.each([
    ['anything', Schema.Unknown],
    ['a declaration of the program', either],
    [
      'a declaration that takes an Option under the name of a Date',
      either.annotate({ representation: { id: 'effect/schema/Date' } } as {}),
    ],
    ['a Date or a declaration that takes an Option', Schema.Union([Schema.Date, either])],
  ])('%s may be an Option, so a read that refuses one does not', (_, key) => {
    expect(givesKey({ positions: ['value'], terminal: 'logical' }, Option.some(key.ast))).toBe(
      false,
    )
    expect(pins(key)).toBe(false)
  })

  it('a step and a read said to be apart are apart when the step runs', () => {
    const wrong: Array<string> = []
    const apart: Array<string> = []
    for (const [name, step] of Object.entries(steps)) {
      const ran = Transition.run(step, start, {}, {})
      if (Result.isFailure(ran)) continue
      const { writes } = Graph.ofState(Transition.footprint(step))
      for (const each of asked) {
        const sum = sumOf(each.test)
        if (!Graph.disjoint(writes, Graph.readsOf(sum, State))) continue
        apart.push(`${name} | ${each.name}`)
        const [before, after] = [start, ran.success].map(state => Expr.evalResult(sum, state))
        try {
          expect(after).toEqual(before)
        } catch {
          wrong.push(apart.at(-1)!)
        }
      }
    }
    expect(wrong).toEqual([])
    // The reads that give the key's value are still told apart.
    expect(apart).toContain('a patch of row 1 | isNone, read as declared')
    expect(apart).toContain(
      'a patch where is 1, and some, read as declared | isNone, read as declared',
    )
  })

  it.each(asked)('a keyed list answers as a plain one: $name', ({ test }) => {
    const plain = Path.from(Plain)
    const answers = (list: any, env: any) =>
      [Arr.any(list, test), Arr.every(list, test), Arr.count(list, test)].map(term =>
        Result.match(Expr.evalResult(term as Expr.Expr<any, unknown>, env), {
          onFailure: ({ reason }) => `refused: ${reason}`,
          onSuccess: value => value,
        }),
      )
    expect(answers(rows, start)).toEqual(answers(plain.rows, { rows: held }))
  })

  it.each([
    ['a Redacted', Schema.Redacted(Schema.String), (n: number) => Redacted.make(`${n}`)],
    ['a Date', Schema.Date, (n: number) => new Date(n)],
    ['a BigDecimal', Schema.BigDecimal, (n: number) => BigDecimal.fromNumberUnsafe(n)],
  ])('a patch and a read of rows found by %s are apart only where they run so', (_, key, make) => {
    const S = Schema.Struct({ rows: Schema.Array(Schema.Struct({ id: key, x: Schema.Int })) })
    const at = Path.from(S).rows
    // Each call makes its key anew: equal keys are not one object.
    const found = (n: number) => (row: any) => Eq.is(row.id, lit(make(n)))
    const state: any = { rows: [1, 2].map(n => ({ id: make(n), x: n })) }
    for (const [patched, read] of [
      [1, 1],
      [1, 2],
    ] as const) {
      const step = Transition.make({
        state: S,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.patchWhere(state.rows, found(patched), () => ({ x: 9 }))],
      })
      const sum = Arr.sum(at, row => row.x, found(read))
      const ran = Transition.run(step, state, {}, {})
      const same =
        Result.isSuccess(ran) &&
        Result.getOrThrow(Expr.evalResult(sum, ran.success)) ===
          Result.getOrThrow(Expr.evalResult(sum, state))
      const apart = Graph.disjoint(
        Graph.ofState(Transition.footprint(step)).writes,
        Graph.readsOf(sum, S),
      )
      expect(same).toBe(patched !== read)
      expect(!apart || same).toBe(true)
    }
  })
})
