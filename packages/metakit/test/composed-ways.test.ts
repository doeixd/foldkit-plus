/**
 * A value read by one Schema and passed to a place of another, narrower one, is stored as it was
 * held: the parameter of a bare call, a row found, a branch, a record made of it. Each way below
 * changes what the value is read as before it reaches the place, so a reader that opens it on the
 * way takes `Some(null)` for none. Every way runs in every reader, over an Option of a value whose
 * Schema does not say it may be null.
 *
 * `pnpm mutate packages/metakit/test/composed-ways.mutations.ts`.
 */
import { Arr, Eq, Expr, Opt, Rec, Transition } from '@doeixd/metakit'
import type { Node, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import { Formatter, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { Array: List, Int, Struct } = Schema

const everyReader = [
  'step',
  'compiled step',
  'left where a part is known',
  'left where all is known',
  'migration',
  'compiled migration',
  'a result',
  'an operation',
  'a derived operation',
] as const
type Reader = (typeof everyReader)[number]
type Outcome =
  | { readonly _tag: 'Stored'; readonly value: unknown }
  | { readonly _tag: 'Refused'; readonly why: string }
const stored = (value: unknown): Outcome => ({ _tag: 'Stored', value })
const refused = (why: unknown): Outcome => ({
  _tag: 'Refused',
  why: why instanceof Error ? String(why) : Formatter.formatJson(why),
})

/** The ways, over a part that is `Schema.Option(Any)` and holds `held`. */
const waysOf = (Any: typeof Schema.Unknown, held: Option.Option<unknown>) => {
  const Part = Schema.Option(Any)
  const S = Struct({ n: Part, k: Int })
  const Wide = Struct({ n: Part, k: Int, x: Int })
  const More = Struct({ n: Part, k: Int, z: Schema.optionalKey(Int) })
  const Many = Struct({ rows: List(S) })
  const Either = Schema.Union([S, Schema.String])
  const In = Struct({ s: S })
  const State = Struct({
    yes: Schema.Boolean,
    wide: Wide,
    wides: List(Wide),
    many: Struct({ rows: List(Wide), y: Int }),
  })
  type From = Path.PathAccessor<(typeof State)['Type'], (typeof State)['Type']>
  const a = { n: held, k: 1 }
  const w = { n: Option.none(), k: 0 }
  const state: (typeof State)['Type'] = {
    yes: true,
    wide: { ...a, x: 9 },
    wides: [
      { ...w, x: 9 },
      { ...a, x: 9 },
    ],
    many: { rows: [{ ...a, x: 9 }], y: 1 },
  }

  const way = (given: Schema.Top, zero: unknown, read: (from: From) => unknown, want: unknown) => {
    // cast: a reader gives any term to the place of its Schema, whose type is taken to be the record's
    const into = given as typeof S
    // cast: the term fits that place whatever its type, and the path it is given holds the state's fields
    const value = read as (from: unknown) => never
    // cast: a value of the place, as above
    const start = { ...state, out: zero as typeof S.Type }
    const Whole = Struct({ ...State.fields, out: into })
    const setting = (through: (value: never) => never) =>
      Transition.make({
        state: Whole,
        input: Struct({}),
        apply: ({ state: from }) => [Transition.set(from.out, through(value(from)))],
      })
    const step = (through: (value: never) => never, foreign?: Node.ForeignImplementations) =>
      Result.match(
        Transition.step(setting(through), start, {}, {}, foreign === undefined ? {} : { foreign }),
        { onFailure: refused, onSuccess: after => stored(after.state.out) },
      )
    const Box = Struct({ x: into })
    const migration = () =>
      Migration.make({
        from: State,
        to: Box,
        transform: ({ from }) => Rec.make(Box, { x: value(from) }),
      })
    const readers: Readonly<Record<Reader, () => Outcome>> = {
      step: () => step(term => term),
      'compiled step': () => {
        // cast: the compiled step takes and gives the state as it is held, which these values are
        const run = Compile.transition(setting(term => term)) as unknown as (
          state: typeof start,
          input: {},
        ) => { readonly ok: true; readonly state: typeof start } | { readonly ok: false }
        const after = run(start, {})
        return after.ok ? stored(after.state.out) : refused(after)
      },
      // cast (this and the next): the term left is given to the place the term is
      'left where a part is known': () =>
        step(term => Expr.residualize(term, { state: { yes: true } } as never) as never),
      'left where all is known': () =>
        step(term => Expr.residualize(term, { state: start } as never) as never),
      migration: () =>
        Result.match(Migration.run(migration(), state), {
          onFailure: refused,
          onSuccess: to => stored(to.x),
        }),
      'compiled migration': () => {
        const to = Compile.migration(migration())(state)
        return to.ok ? stored(to.value.x) : refused(to)
      },
      'a result': () =>
        Result.match(
          Fn.runChecked(Fn.make({ from: State }, ({ from }) => value(from)).returns(into), {
            from: state,
          }),
          { onFailure: refused, onSuccess: stored },
        ),
      'an operation': () => {
        const same = Operation.define({
          id: 'test/same',
          version: 1,
          args: [into],
          returns: into,
          nulls: 'strict',
        })
        return step(
          // cast: the result of the operation fits the place as its argument does
          term => same(term) as never,
          Operation.implementations(
            'test',
            Operation.implement(same, x => x),
          ),
        )
      },
      'a derived operation': () => {
        const same = Operation.derived({
          id: 'test/derived',
          version: 1,
          definition: Fn.make({ x: into }, ({ x }) => x).returns(into),
          args: ({ x }) => [x],
        })
        return step(
          // cast: as above
          term => same(term) as never,
          Operation.implementations('test', same.implementation),
        )
      },
    }
    return { want, readers }
  }

  const same = Fn.make({ b: S }, ({ b }) => b)
  return {
    'the parameter whole': way(S, w, $ => same.bare({ b: $.wide }), a),
    'the parameter, of one optional field more': way(
      More,
      w,
      $ => Fn.make({ b: More }, ({ b }) => b).bare({ b: $.wide }),
      a,
    ),
    'the parameter, of a union with the record as a member': way(
      Either,
      w,
      $ => Fn.make({ b: Either }, ({ b }) => b).bare({ b: $.wide }),
      a,
    ),
    'a field of the parameter': way(
      Part,
      Option.none(),
      $ => Fn.make({ b: S }, ({ b }) => b.n).bare({ b: $.wide }),
      held,
    ),
    'a row found': way(
      S,
      w,
      $ =>
        same.bare({
          b: Opt.getOrElse(
            Arr.find($.wides, row => Eq.is(row.k, 1)),
            $.wide,
          ),
        }),
      a,
    ),
    'a branch of a conditional': way(
      S,
      w,
      $ => same.bare({ b: Expr.when($.yes, { then: $.wide, else: $.wide }) }),
      a,
    ),
    'a list whole': way(
      List(S),
      [],
      $ => Fn.make({ b: List(S) }, ({ b }) => b).bare({ b: $.wides }),
      [w, a],
    ),
    'a record of a list': way(
      Many,
      { rows: [] },
      $ => Fn.make({ b: Many }, ({ b }) => b).bare({ b: $.many }),
      { rows: [a] },
    ),
    'Rec.make over the parameter': way(
      In,
      { s: w },
      $ => Fn.make({ b: S }, ({ b }) => Rec.make(In, { s: b })).bare({ b: $.wide }),
      { s: a },
    ),
    'Rec.with over the parameter': way(
      S,
      w,
      $ => Fn.make({ b: S }, ({ b }) => Rec.with(b, { k: 1 })).bare({ b: $.wide }),
      a,
    ),
    'a call given a call': way(
      S,
      w,
      $ => same.bare({ b: Fn.make({ b: Wide }, ({ b }) => b).bare({ b: $.wide }) }),
      a,
    ),
    'a literal': way(S, w, () => same.bare({ b: a }), a),
    'Rec.make of a wider record': way(In, { s: w }, $ => Rec.make(In, { s: $.wide }), { s: a }),
    'Rec.make of a wider list': way(Many, { rows: [] }, $ => Rec.make(Many, { rows: $.wides }), {
      rows: [w, a],
    }),
  }
}
type WayName = keyof ReturnType<typeof waysOf>

/**
 * The readers that do not keep the value yet, by way: a term that opens the part reads a none
 * and a null alike (#991). One that begins to keep it fails the second test below, and leaves this list.
 */
const open: Readonly<Partial<Record<WayName, ReadonlyArray<Reader>>>> = {
  'a field of the parameter': everyReader,
  'Rec.with over the parameter': everyReader,
  // A literal holds no Option.
  'a literal': everyReader,
  // Refused when it is built, by a refusal that names the way through a function of the place, which
  // keeps the value: collapsed-absence.test.ts, a record moved to a place that declares fewer of its fields.
  'Rec.make of a wider record': everyReader,
  'Rec.make of a wider list': everyReader,
  // An operation of one's own neither takes nor answers a list.
  'a list whole': ['an operation', 'a derived operation'],
}

const shown = (value: unknown): string => {
  if (Option.isOption(value))
    return Option.match(value, { onNone: () => 'None', onSome: held => `Some(${shown(held)})` })
  if (Array.isArray(value)) return `[${value.map(shown).join()}]`
  if (typeof value !== 'object' || value === null) return String(value)
  return `{${Object.entries(value)
    .map(([name, part]) => `${name}: ${shown(part)}`)
    .sort()
    .join()}}`
}
/** A check whole over `Schema.Json` has no compiled form: the page is refused, whatever the term. */
const unlowered = /LowerUnsupportedError|has no plain form/

const kinds: ReadonlyArray<readonly [string, typeof Schema.Unknown, Option.Option<unknown>]> = [
  // cast: Json stands where the types see Unknown, which holds every value of it
  ['Some(null) of Json', Schema.Json as unknown as typeof Schema.Unknown, Option.some(null)],
  ['Some(null) of Unknown', Schema.Unknown, Option.some(null)],
  ['Some(undefined) of Unknown', Schema.Unknown, Option.some(undefined)],
]
describe.each(kinds)('%s, passed through a term', (_name, Any, held) => {
  const cells = Object.entries(waysOf(Any, held)).flatMap(([name, { want, readers }]) =>
    everyReader.map(reader => {
      const run = () => {
        try {
          return readers[reader]()
        } catch (error) {
          return refused(error)
        }
      }
      const isOpen = Object.entries(open).some(
        ([way, notYet]) => way === name && notYet.includes(reader),
      )
      return { cell: `${name}, ${reader}`, want: shown(want), run, isOpen }
    }),
  )
  /** What a cell made of the value where it is not `want`. */
  const wrong = (isOpen: boolean) =>
    cells
      .filter(cell => cell.isOpen === isOpen)
      .flatMap(({ cell, want, run }) => {
        const got = run()
        if (got._tag === 'Refused')
          return cell.includes('compiled') && unlowered.test(got.why) && !isOpen
            ? []
            : [`${cell}: refused, ${got.why}`]
        const value = shown(got.value)
        return value === want ? [] : [`${cell}: ${value} for ${want}`]
      })

  it('is stored as it was held', { timeout: 60_000 }, () => {
    expect(wrong(false)).toEqual([])
  })

  it('is not kept yet where the list above says so', { timeout: 60_000 }, () => {
    expect(wrong(true)).toHaveLength(cells.filter(({ isOpen }) => isOpen).length)
  })
})
