/**
 * Only a read of storage opens an `Option`; a value inside a term is never opened, whoever holds it. So a
 * value a term made, or passed on, gives the `Option` an undeclared part holds inside its own however it
 * is read again, and every reader gives what evaluation gives. A part that holds nothing in two ways its
 * Schema declares is refused when the term is built, by whatever builds it.
 *
 * `pnpm mutate packages/metakit/test/opened-once.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Opt, patchFold, Path, Rec } from '@doeixd/metakit'
import { applyCallOp, coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Kept from '@doeixd/metakit/kept'
import * as Operation from '@doeixd/metakit/operation'
import * as Relation from '@doeixd/metakit/relation'

const { Int, NullOr, Struct, Unknown } = Schema
const { some } = Option
const none = Option.none()

const Row = Struct({ n: Schema.Option(Unknown), k: Int })
const State = Struct({
  a: Schema.Option(Unknown),
  r: Row,
  s: Row,
  there: NullOr(Row),
  list: Schema.Array(Row),
  empty: Schema.Array(Row),
  os: Schema.Array(Schema.Option(Unknown)),
  outer: Struct({ r: Row }),
  yes: Schema.Boolean,
  which: Schema.Literals(['p', 'q']),
})
type State = typeof State.Type
type Rows = ReadonlyArray<{ readonly n: unknown; readonly k: number }>
type Term = Expr.Expr<State, unknown>
const $ = Path.forSchema(State)

const same = Operation.define({
  id: 'test/same',
  version: 1,
  args: [Row],
  returns: Row,
  nulls: 'strict',
})
const foreign = Operation.implementations(
  'test',
  Operation.implement(same, row => row),
)

const isNull = <Env>(term: Expr.Expr<Env, unknown>) =>
  Expr.fromNode<Env, boolean>(Node.Call({ op: coreOps['null.isNull'], args: [Path.nodeOf(term)] }))
const listOf = (id: 'arr.append' | 'arr.with', ...args: ReadonlyArray<Expr.Expr<never, unknown>>) =>
  Expr.fromNode<State, Rows>(
    Node.Call({ op: coreOps[id], args: args.map(arg => Path.nodeOf(arg)) }),
  )
const appended = listOf('arr.append', $.empty, $.r)
const fallback: Expr.Expr<State, Rows[number]> = Opt.getOrElse($.there, $.s)
const replaced = listOf('arr.with', $.list, Expr.lit(0), $.r)

/** Terms that give the `Option`, by each way a value a term holds is read again. */
const ways: Readonly<Record<string, Term>> = {
  'the path': $.a,
  'a path through a record': $.outer.r.n,
  'a field of a record': Rec.get($.r, r => r.n),
  'a field of a record of a record': Rec.get(
    Rec.get($.outer, o => o.r),
    r => r.n,
  ),
  'a field of a conditional': Rec.get(Expr.when($.yes, { then: $.r, else: $.s }), r => r.n),
  'a field of a match': Rec.get(Expr.match($.which, { p: $.r, q: $.s }), r => r.n),
  'a field of a fallback': Rec.get(fallback, r => r.n),
  'a field Rec.with left': Rec.get(Rec.with($.r, { k: 2 }), r => r.n),
  'a field Rec.with set': Rec.get(Rec.with($.s, { n: $.a }), r => r.n),
  'a field of Rec.make': Rec.get(Rec.make(Row, { n: $.a, k: 1 }), r => r.n),
  'a field of Rec.pick': Rec.get(
    Rec.pick($.r, r => [r.n]),
    r => r.n,
  ),
  'a field of an operation’s answer': Rec.get(same($.r), r => r.n),
  'a field of a function’s parameter': Rec.get(
    Fn.make({ b: Row }, ({ b }) => b).bare({ b: $.r }),
    r => r.n,
  ),
  'a field of a row found': Rec.get(
    Opt.getOrElse(
      Arr.find($.list, r => Eq.is(r.k, 1)),
      $.s,
    ),
    r => r.n,
  ),
  'a field of a row found in a kept list': Rec.get(
    Opt.getOrElse(
      Arr.find(
        Arr.keep($.list, r => Eq.is(r.k, 1)),
        () => Expr.lit(true),
      ),
      $.s,
    ),
    r => r.n,
  ),
  'a field of a row found in an appended list': Rec.get(
    Opt.getOrElse(
      Arr.find(appended, r => Eq.is(r.k, 1)),
      $.s,
    ),
    r => r.n,
  ),
  'a field of a row found in a list with a row replaced': Rec.get(
    Opt.getOrElse(
      Arr.find(replaced, r => Eq.is(r.k, 1)),
      $.s,
    ),
    r => r.n,
  ),
  'a field of a row by its place': Rec.get(Opt.getOrElse(Arr.at($.list, 0), $.s), r => r.n),
  'a field of a row by its place in an appended list': Rec.get(
    Opt.getOrElse(Arr.at(appended, 0), $.s),
    r => r.n,
  ),
  'an element by its place': Arr.at($.os, 0),
  'an element found': Arr.find($.os, () => Expr.lit(true)),
  'an element found in an appended list': Arr.find(
    Expr.fromNode<State, ReadonlyArray<unknown>>(
      Node.Call({ op: coreOps['arr.append'], args: [Path.nodeOf($.os), Path.nodeOf($.a)] }),
    ),
    () => Expr.lit(true),
  ),
  'an element found in a kept list': Arr.find(
    Arr.keep($.os, () => Expr.lit(true)),
    () => Expr.lit(true),
  ),
}

/** Questions of a fold's row, each asked of the `Option` it holds. */
const folds: Readonly<Record<string, Term>> = {
  'any row': Arr.any($.list, r => isNull(r.n)),
  'every row': Arr.every($.list, r => isNull(r.n)),
  'any row, by its record': Arr.any($.list, r => isNull(Rec.get(r, x => x.n))),
  'any kept row': Arr.any(
    Arr.keep($.list, r => Eq.is(r.k, 1)),
    r => isNull(r.n),
  ),
  'any row of an appended list': Arr.any(appended, r => isNull(r.n)),
  'every row of an appended list': Arr.every(appended, r => isNull(r.n)),
  'any row of a list with a row replaced': Arr.any(replaced, r => isNull(r.n)),
  'any element': Arr.any($.os, o => isNull(o)),
}

/** The terms a page has no form for yet: no column of the table is empty without its name here. */
const notOnPage: ReadonlySet<string> = new Set([
  'a field of a record',
  'a field of a record of a record',
  'a field of a conditional',
  'a field of a match',
  'a field of a fallback',
  'a field Rec.with left',
  'a field Rec.with set',
  'a field of Rec.make',
  'a field of Rec.pick',
  'a field of an operation’s answer',
  'a field of a function’s parameter',
  'a field of a row found',
  'a field of a row found in a kept list',
  'a field of a row found in an appended list',
  'a field of a row found in a list with a row replaced',
  'a field of a row by its place',
  'a field of a row by its place in an appended list',
  'an element by its place',
  'an element found in an appended list',
  'an element found in a kept list',
  'any kept row',
  'any row, by its record',
  'any row of an appended list',
  'every row of an appended list',
  'any row of a list with a row replaced',
])

/** A value as text that says which of its parts are an `Option`. */
const said = (value: unknown): string => JSON.stringify(value) ?? 'undefined'
const saidOf = (result: Result.Result<unknown, Node.Refusal>): string =>
  Result.match(result, { onFailure: refusal => `refused: ${refusal.detail}`, onSuccess: said })

const held: ReadonlyArray<readonly [name: string, held: Option.Option<unknown>, given: unknown]> = [
  ['nothing', none, null],
  ['a value', some(0), 0],
  ['an inner none', some(none), none],
  ['an inner Some', some(some(0)), some(0)],
  ['an inner Some of a record', some(some({ x: 1 })), some({ x: 1 })],
]

const stateOf = (n: Option.Option<unknown>): State => {
  const r = { n, k: 1 }
  return {
    a: n,
    r,
    s: { n: some(9), k: 0 },
    there: r,
    list: [r],
    empty: [],
    os: [n],
    outer: { r },
    yes: true,
    which: 'p',
  }
}

/** What evaluation gives of `term`, once every other reader has been held to it. */
const agreed = (name: string, term: Term, state: State): string => {
  const evaluated = saidOf(Expr.evalResult(term, state, { foreign }))
  const { a, r, list, there, os, yes, which } = state
  const part = { a, r, list, there, os, yes, which }
  const left = (known: object) => Expr.residualize(term, known, { foreign })
  const answers = (rest: Term) => saidOf(Expr.evalResult(rest, state, { foreign }))
  expect({
    left: answers(left(state)),
    'left, part known': answers(left(part)),
    'left twice': answers(Expr.residualize(left(part), state, { foreign })),
  }).toEqual({ left: evaluated, 'left, part known': evaluated, 'left twice': evaluated })
  if (notOnPage.has(name)) {
    expect(() => Compile.expr(term)).toThrow('@')
  } else {
    const compiled = Compile.expr(term)(state)
    expect(compiled.ok ? said(compiled.value) : compiled).toBe(evaluated)
  }
  return evaluated
}

describe.each(held)('an Option of %s', (_, n, given) => {
  const state = stateOf(n)

  it.each(Object.entries(ways))('is opened once: %s', (name, term) => {
    expect(agreed(name, term, state)).toBe(said(given))
    const asked = isNull(term)
    const answer = given === null
    expect(Expr.evalResult(asked, state, { foreign })).toEqual(Result.succeed(answer))
    // No Schema says what an undeclared record holds, so a verdict over one is open.
    const judged = said(n) === said(some(some({ x: 1 }))) ? 'Unknown' : answer ? 'True' : 'False'
    expect(Expr.judge(asked, state, { foreign })._tag).toBe(judged)
    const { list, there, os, r } = state
    expect(Expr.judge(asked, { list, there, os, r }, { foreign })._tag).not.toBe(
      answer ? 'False' : 'True',
    )
  })

  it.each(Object.entries(folds))('is opened once: %s', (name, term) => {
    expect(agreed(name, term, state)).toBe(said(given === null))
  })

  it('stands inside a literal of the whole record or the whole list as it stands in the term', () => {
    const whole = Expr.residualize($.r, state)
    const list = Expr.residualize($.list, state)
    const rest: ReadonlyArray<readonly [Term, Term]> = [
      [whole, $.r],
      [list, $.list],
      [
        isNull(
          Expr.fromNode(
            Node.Call({
              op: coreOps['rec.get'],
              args: [Path.nodeOf(whole), Path.nodeOf(Expr.lit('n'))],
            }),
          ),
        ),
        isNull($.r.n),
      ],
      [
        Arr.any(Expr.fromNode<State, Rows>(Path.nodeOf(list)), r => isNull(Rec.get(r, x => x.n))),
        isNull($.r.n),
      ],
    ]
    for (const [left, term] of rest)
      expect(saidOf(Expr.evalResult(left, state))).toBe(saidOf(Expr.evalResult(term, state)))
  })
})

/** Pipelines whose fold asks a row a map made, beside the term that asks the same of the same rows. */
const Held = Struct({ r: Row, l: Schema.Array(Row) })
const Source = Schema.Array(Held)
const from = Path.forSchema(Struct({ rows: Source }))
const kept = {
  'a row passed on': [Kept.map(Held, h => h.r), Arr.any(from.rows, h => isNull(h.r.n))],
  'a row found': [
    Kept.map(Held, h =>
      Opt.getOrElse(
        Arr.find(h.l, r => Eq.is(r.k, 1)),
        h.r,
      ),
    ),
    Arr.any(from.rows, h =>
      isNull(
        Rec.get(
          Opt.getOrElse(
            Arr.find(h.l, r => Eq.is(r.k, 1)),
            h.r,
          ),
          r => r.n,
        ),
      ),
    ),
  ],
  'a row Rec.with made': [
    Kept.map(Held, h => Rec.with(h.r, { k: 2 })),
    Arr.any(from.rows, h => isNull(Rec.get(Rec.with(h.r, { k: 2 }), r => r.n))),
  ],
} as const

describe('a kept fold over rows a term gave', () => {
  const heldIn = (n: Option.Option<unknown>): typeof Held.Type => ({
    r: { n, k: 1 },
    l: [{ n, k: 1 }],
  })
  const first = heldIn(some(1))

  describe.each(held)('an Option of %s', (_, n, given) => {
    const row = heldIn(n)

    it.each(Object.entries(kept))(
      '%s: a step, a whole run and the term agree',
      (name, [map, term]) => {
        const fold = Kept.pipeFold(
          Kept.pipe(Source, map),
          Kept.any(Row, r => isNull(r.n)),
        )
        const whole = Kept.evaluatePipeline(fold, [
          ['a', first],
          ['b', row],
        ])
        const added = Kept.stepPipeline(Kept.initPipeline(fold, [['a', first]]), [
          Kept.addedDelta('b', row, 1),
        ])
        const updated = Kept.stepPipeline(
          Kept.initPipeline(fold, [
            ['a', first],
            ['b', first],
          ]),
          [Kept.updatedDelta('b', first, row)],
        )
        expect(Kept.pipelineOutcome(added.state)).toEqual(whole)
        expect(Kept.pipelineOutcome(updated.state)).toEqual(whole)
        expect(Expr.evalResult(term, { rows: [first, row] })).toEqual(
          Result.succeed(given === null),
        )
        // A map stores its row as a write does, and a write takes a none it is given as none held (#991).
        const stored = name === 'a row Rec.with made' && given === none
        expect(whole).toMatchObject({ _tag: 'Value', value: given === null || stored })
      },
    )
  })
})

describe('an element whose Schema admits an Option', () => {
  const X = Struct({ x: Int })

  /** What each element of a list of `Element` gives, held to be the same by every way that reads it. */
  const givenBy = <E extends Schema.Top>(Element: E, elements: ReadonlyArray<E['Type']>) => {
    const S = Struct({ l: Schema.Array(Element), i: Int })
    const list = Path.forSchema(S)
    return elements.map(element => {
      const state: typeof S.Type = { l: [element], i: 0 }
      const terms: ReadonlyArray<Expr.Expr<typeof S.Type, unknown>> = [
        Arr.at(list.l, 0),
        Arr.at(list.l, list.i),
        Arr.find(list.l, () => Expr.lit(true)),
      ]
      const answers = terms.flatMap(term => [
        saidOf(Expr.evalResult(term, state)),
        saidOf(Expr.evalResult(Expr.residualize(term, state), state)),
      ])
      expect(new Set(answers).size).toBe(1)
      return answers[0]
    })
  }

  it('is read alike found and by its place', () => {
    expect(givenBy(NullOr(Schema.Option(Int)), [some(5), none, null])).toEqual(
      [5, null, null].map(said),
    )
    expect(givenBy(Schema.Union([Schema.Option(X), X]), [some({ x: 1 }), { x: 1 }, none])).toEqual(
      [{ x: 1 }, { x: 1 }, null].map(said),
    )
    expect(
      givenBy(Schema.Union([Schema.Option(Unknown), Schema.String]), [
        some(some(5)),
        some(none),
        'a',
      ]),
    ).toEqual([some(5), none, 'a'].map(said))
  })

  it('is opened as a path into the value opens it, where no Schema declares the list', () => {
    const any = Path.forSchema(Struct({ l: Schema.Any }))
    for (const [element, given] of [
      [some(1), 1],
      [none, null],
      [some(some(1)), 1],
      [1, 1],
    ]) {
      const state = { l: [element] }
      for (const term of [Arr.at(any.l, 0), Arr.find(any.l, () => Expr.lit(true))])
        expect(saidOf(Expr.evalResult(term, state))).toBe(said(given))
    }
  })

  it('is read by its own position of a tuple, where the index is computed', () => {
    const $tuple = Path.forSchema(
      Struct({
        t: Schema.Tuple([Schema.Option(Unknown), Struct({ n: Schema.Option(Int) })]),
        i: Int,
      }),
    )
    const t = [some(some(0)), { n: some(1) }] as const
    const term = Arr.at($tuple.t, $tuple.i)
    for (const [i, expected] of [some(0), { n: 1 }, null].entries()) {
      expect(saidOf(Expr.evalResult(term, { t, i }))).toBe(said(expected))
      expect(
        applyCallOp(coreOps['arr.at'], [t, i], [Path.nodeOf($tuple.t), Path.nodeOf($tuple.i)]),
      ).toEqual(expected)
    }
  })
})

describe('what a term holds', () => {
  it('gives the Option a literal of the node itself holds, and does not open it', () => {
    const literal = Expr.fromNode<unknown, unknown>(Node.Lit({ value: { n: some(3) } }))
    const read = Expr.fromNode<unknown, unknown>(
      Node.Call({
        op: coreOps['rec.get'],
        args: [Path.nodeOf(literal), Path.nodeOf(Expr.lit('n'))],
      }),
    )
    expect(saidOf(Expr.evalResult(read, {}))).toBe(said(some(3)))
  })

  it('reads the fields a patch of a list it made writes, and opens no other', () => {
    const kept = Path.nodeOf(Arr.keep(appended, r => Eq.is(r.k, 1)))
    if (!Node.$is('Rows')(kept)) throw new Error('a keep is a fold')
    const patched = (field: 'k' | 'n', value: Term) =>
      Expr.fromNode<State, unknown>(
        Node.Rows({ ...kept, fold: patchFold, set: [[field, Path.nodeOf(value)]] }),
      )
    const state = { ...stateOf(some(some(0))), s: { n: some(8), k: 5 } }
    const gives = (term: Term) => saidOf(Expr.evalResult(term, state))
    expect(gives(patched('k', $.s.k))).toBe(said([{ n: some(0), k: 5 }]))
    expect(gives(patched('n', $.s.n))).toBe(said([{ n: 8, k: 1 }]))
  })

  it('refuses an item of a list it appends to in the words the list’s own read has', () => {
    const $list = Path.forSchema(Struct({ l: Schema.Array(Int), v: Int }))
    const append = Expr.fromNode<unknown, unknown>(
      Node.Call({ op: coreOps['arr.append'], args: [Path.nodeOf($list.l), Path.nodeOf($list.v)] }),
    )
    const state = { l: [1, some(1)], v: 2 }
    expect(saidOf(Expr.evalResult(append, state))).toContain('declare it (Schema.Option)')
    expect(saidOf(Expr.evalResult(append, { ...state, l: [1] }))).toBe('[1,2]')
  })

  it('leaves the call an Option is the answer of, with what is known of it settled', () => {
    const state = { ...stateOf(some(some(0))), s: { n: none, k: 0 } }
    const left = Expr.residualize(Arr.at($.os, $.s.k), state)
    expect(Path.nodeOf(left)).toMatchObject({ _tag: 'Call', args: [{}, { _tag: 'Lit', value: 0 }] })
    expect(saidOf(Expr.evalResult(left, state))).toBe(said(some(0)))
  })
})

const twoWays = {
  'Option of an Option': [
    Schema.Option(Schema.Option(Int)),
    'a nested Option (Option of an Option), whose two absences collapse into one null in expressions',
  ],
  'Option of a nullable value': [
    Schema.Option(NullOr(Int)),
    'an Option of a value that may be null, which a path cannot tell from none',
  ],
} as const

describe.each(Object.entries(twoWays))('a part held as an %s', (_, [Two, words]) => {
  const R = Struct({ n: Two, k: Int })
  const T = Schema.Union([
    Struct({ t: Schema.Literal('a'), n: Two, k: Int }),
    Struct({ t: Schema.Literal('b'), n: Two, k: Int }),
  ])
  const S = Struct({
    r: R,
    tagged: T,
    maybe: Schema.Option(T),
    rows: Schema.Array(R),
    tags: Schema.Array(T),
    os: Schema.Array(Two),
    os2: Schema.Array(Two),
    tuple: Schema.Tuple([Two, Int]),
    k: Int,
    yes: Schema.Boolean,
  })
  const s = Path.forSchema(S)
  const answer = Operation.define({
    id: 'test/t',
    version: 1,
    args: [T],
    returns: T,
    nulls: 'strict',
  })
  const Children = Relation.make('children', R)

  const builders: Readonly<Record<string, () => unknown>> = {
    'a path': () => s.r.n,
    'a path to a field every variant has': () => s.tagged.n,
    'Rec.get of a record': () => Rec.get(s.r, r => r.n),
    'Rec.get of a union': () => Rec.get(s.tagged, r => r.n),
    'Rec.get of a union in an Option': () => Rec.get(s.maybe, r => r.n),
    'Rec.get of a conditional': () =>
      Rec.get(Expr.when(s.yes, { then: s.tagged, else: s.tagged }), r => r.n),
    'Rec.get of a conditional of records that differ': () =>
      Rec.get(Expr.when(s.yes, { then: s.r, else: s.tagged }), r => r.n),
    'Rec.get of a match': () =>
      Rec.get(Expr.match(s.tagged.t, { a: s.tagged, b: s.tagged }), r => r.n),
    'Rec.get of a row found': () =>
      Rec.get(
        Arr.find(s.tags, r => Eq.is(r.k, 1)),
        r => r.n,
      ),
    'Rec.get of a row by its place': () => Rec.get(Arr.at(s.tags, 0), r => r.n),
    'Rec.get of a row of either of two lists that differ': () =>
      Rec.get(Arr.at(Expr.when(s.yes, { then: s.rows, else: s.tags }), 0), r => r.n),
    'Rec.get of what Opt.match binds': () =>
      Opt.match(s.maybe, { onNone: () => Expr.lit(null), onSome: v => Rec.get(v, r => r.n) }),
    'Rec.get of an operation’s answer': () => Rec.get(answer(s.tagged), r => r.n),
    'Rec.get of a function’s parameter': () =>
      Fn.make({ b: T }, ({ b }) => isNull(Rec.get(b, r => r.n))),
    'Rec.pick': () => Rec.pick(s.r, r => [r.n]),
    'Rec.omit': () => Rec.omit(s.r, r => [r.k]),
    'Rec.with': () => Rec.with(s.r, { k: 2 }),
    'Rec.merge': () => Rec.merge(Rec.make(Struct({ q: Int }), { q: 1 }), s.r),
    'Arr.at': () => Arr.at(s.os, 0),
    'Arr.at a computed index': () => Arr.at(s.os, s.k),
    'Arr.at of a tuple': () => Arr.at(s.tuple, 0),
    'Arr.at a computed index of a tuple': () => Arr.at(s.tuple, s.k),
    'Arr.at of a conditional': () => Arr.at(Expr.when(s.yes, { then: s.os, else: s.os2 }), 0),
    'Arr.has': () => Arr.has(s.os, 0),
    'Arr.find': () => Arr.find(s.os, () => Expr.lit(true)),
    'Arr.any': () => Arr.any(s.os, () => Expr.lit(true)),
    'Arr.every': () => Arr.every(s.os, () => Expr.lit(true)),
    'Arr.keep': () => Arr.keep(s.os, () => Expr.lit(true)),
    'Arr.any, a field of its row': () => Arr.any(s.tags, r => isNull(Rec.get(r, x => x.n))),
    'a related row': () => Relation.any(s.r, Children, r => isNull(r.n)),
    'a kept row': () => Kept.any(T, r => isNull(Rec.get(r, x => x.n))),
  }

  it.each(Object.entries(builders))('is refused when it is built: %s', (_name, build) => {
    expect(build).toThrow(words)
  })

  it('stands in the way of no other part', () => {
    expect(() => [
      Rec.get(s.tagged, r => r.k),
      Arr.at(s.tuple, 1),
      Arr.at(s.rows, 0),
      Arr.find(s.rows, r => Eq.is(r.k, 1)),
      Arr.count(s.os),
    ]).not.toThrow()
  })
})
