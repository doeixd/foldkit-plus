/**
 * A residual bakes in no value while a reader of it still waits on something.
 *
 * A row's related rows (`Relation.withRows`) are no part of its value, so a row held whole may be
 * told its related rows later. Where a fold asks a row for them, what partial evaluation leaves
 * keeps the read the row came from, however the row gets there: through a condition, a `match`, a
 * `find` whose key is open, a list a condition chooses, a fold inside a fold.
 *
 * Over drawn terms, drawn parts of a drawn state, and that state as the completion:
 *
 * 1. The residual gives over the completion what the term gives, refusals included.
 * 2. Specialized under one part and then another, it gives what it gives under both at once.
 * 3. A verdict the judge reaches from the part is the term's own.
 * 4. The judge answers as the residual does, the reads it names included (`residualVerdict`).
 * `pnpm mutate packages/metakit/test/residual-waits.mutations.ts`
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Ord, Path, Rec, Verdict } from '@doeixd/metakit'
import { sameAnswer } from '@doeixd/metakit/build'
import * as Relation from '@doeixd/metakit/relation'
import { judgeNode } from '../src/ops/judge.js'
import { residualVerdict } from '../src/residualJudge.js'
import { seeded, type Draw } from './support/sqlStress.js'

const Line = Schema.Struct({ n: Schema.Int })
const Row = Schema.Struct({ id: Schema.Int })
const Note = Schema.Struct({ n: Schema.Int })
const Lines = Relation.make('lines', Line, { cardinality: 'many' })
/** The rows related to a row that is itself related: what a line is told apart from the row's lines. */
const Notes = Relation.make('notes', Note, { cardinality: 'many' })
const State = Schema.Struct({
  flag: Schema.Boolean,
  tag: Schema.Literals(['a', 'b']),
  k: Schema.Int,
  a: Row,
  b: Row,
  spare: Schema.NullOr(Row),
  list: Schema.Array(Row),
  more: Schema.Array(Row),
})
type State = typeof State.Type
type Row = typeof Row.Type
const $ = Path.forSchema(State)

type Of<A> = Expr.Expr<State, A>
type Num = Of<number | null>
type Bool = Of<boolean | null>
type ARow = Of<Row | null>
type Rows = Of<ReadonlyArray<Row> | null>

const numbers = [0, 1, 2, 3]

/** Draws terms that may ask a row for its lines, each a step smaller inside. */
const drawer = ({ pick }: Draw) => {
  const oneOf = <A>(...ways: ReadonlyArray<() => A>): A => pick(ways)()
  const small = () => pick(numbers)

  const num = (depth: number): Num =>
    depth <= 0
      ? oneOf<Num>(
          () => $.k,
          () => Expr.lit(small()),
        )
      : oneOf<Num>(
          () => Relation.count(row(depth - 1), Lines),
          () => Relation.count(row(depth - 1), Lines, line => Eq.is(line.n, small())),
          () => Relation.sum(row(depth - 1), Lines, line => line.n),
          () => Arr.count(rows(depth - 1), each => Ord.gt(Relation.count(each, Lines), small())),
          () => Arr.sum(rows(depth - 1), each => Relation.count(each, Lines)),
          () => Relation.sum(row(depth - 1), Lines, line => Relation.count(line, Notes)),
          () =>
            Relation.count(
              Relation.the(
                row(depth - 1),
                Lines,
                line => line,
                line => Eq.is(line.n, num(0)),
              ),
              Notes,
            ),
          () => Num.add(num(depth - 1), num(depth - 1)),
          () => Rec.get(row(depth - 1), each => each.id),
        )
  const bool = (depth: number): Bool =>
    depth <= 0
      ? oneOf<Bool>(
          () => $.flag,
          () => Eq.is($.tag, 'a'),
          () => Ord.gt($.k, 1),
        )
      : oneOf<Bool>(
          () => Relation.any(row(depth - 1), Lines, line => Eq.is(line.n, small())),
          () => Relation.every(row(depth - 1), Lines, line => Ord.gt(line.n, small())),
          () => Arr.any(rows(depth - 1), each => Ord.gt(Relation.count(each, Lines), small())),
          () =>
            Arr.every(rows(depth - 1), each =>
              Relation.any(each, Lines, line => Ord.gt(line.n, 0)),
            ),
          () =>
            Relation.any(row(depth - 1), Lines, line =>
              Ord.gt(Relation.count(line, Notes), small()),
            ),
          () => Ord.gt(num(depth - 1), small()),
          () => Bool.not(bool(depth - 1)),
          () => Bool.and(bool(depth - 1), bool(depth - 1)),
        )
  const row = (depth: number): ARow =>
    depth <= 0
      ? oneOf<ARow>(
          () => $.a,
          () => $.b,
          () => $.spare,
        )
      : oneOf<ARow>(
          () => $.a,
          () => Expr.when(bool(depth - 1), { then: row(depth - 1), else: row(depth - 1) }),
          () => Expr.match($.tag, { a: row(depth - 1), b: row(depth - 1) }),
          () => Opt.getOrElse($.spare, row(depth - 1)),
          () => Arr.find(rows(depth - 1), each => Eq.is(each.id, num(depth - 1))),
          () => Arr.find(rows(depth - 1), each => Ord.gt(Relation.count(each, Lines), small())),
          () =>
            Arr.find(
              rows(depth - 1),
              each => Eq.is(each.id, num(0)),
              each => Expr.when($.flag, { then: each, else: $.b }),
            ),
          () => Arr.at(rows(depth - 1), num(0)),
        )
  const rows = (depth: number): Rows =>
    depth <= 0
      ? oneOf<Rows>(
          () => $.list,
          () => $.more,
        )
      : oneOf<Rows>(
          () => $.list,
          () => Expr.when(bool(0), { then: rows(depth - 1), else: rows(depth - 1) }),
          () => Expr.match($.tag, { a: rows(depth - 1), b: rows(depth - 1) }),
          () => Arr.keep(rows(depth - 1), each => Ord.gt(each.id, num(0))),
        )
  return { num, bool }
}

/** A row beside its lines, and a line beside its notes, so a part may hold the one and not the other. */
interface Drawn {
  readonly row: Row
  readonly lines: ReadonlyArray<{
    readonly line: typeof Line.Type
    readonly notes: ReadonlyArray<typeof Note.Type>
  }>
}
const told = ({ row, lines }: Drawn): Row =>
  Relation.withRows(
    row,
    Lines,
    lines.map(({ line, notes }) => Relation.withRows(line, Notes, notes)),
  )

const drawState = ({ pick }: Draw) => {
  const drawRow = (id: number): Drawn => ({
    row: { id },
    lines: Array.from({ length: pick(numbers) }, () => ({
      line: { n: pick(numbers) },
      notes: Array.from({ length: pick(numbers) }, () => ({ n: pick(numbers) })),
    })),
  })
  const drawRows = () => Array.from({ length: pick(numbers) }, (_, id) => drawRow(id))
  const held = {
    a: drawRow(1),
    b: drawRow(2),
    spare: drawRow(3),
    list: drawRows(),
    more: drawRows(),
  }
  const hasSpare = pick([true, false])
  const plain = {
    flag: pick([true, false]),
    tag: pick(['a', 'b'] as const),
    k: pick(numbers),
  }
  const full: State = {
    ...plain,
    a: told(held.a),
    b: told(held.b),
    spare: hasSpare ? told(held.spare) : null,
    list: held.list.map(told),
    more: held.more.map(told),
  }
  /** A row held whole, with no word of its lines, with one of them, with all but no word of their notes, or with all of it. */
  const known = (drawn: Drawn): Row =>
    pick([
      drawn.row,
      drawn.row,
      told(drawn),
      Relation.withRows(
        drawn.row,
        Lines,
        drawn.lines.map(({ line }) => line),
      ),
      Relation.withRows(
        drawn.row,
        Lines,
        drawn.lines.slice(0, 1).map(({ line }) => line),
        { whole: false },
      ),
    ])
  const part = (): Expr.PartialEnv<State> => {
    const all: State = {
      ...plain,
      a: known(held.a),
      b: known(held.b),
      spare: hasSpare ? known(held.spare) : null,
      list: held.list.map(known),
      more: held.more.map(known),
    }
    return Object.fromEntries(Object.entries(all).filter(() => pick([true, true, false])))
  }
  return { full, part }
}

const seed = 20261226
const cases = 3_000

const drawCases = () =>
  Array.from({ length: cases }, (_, index) => {
    const draw = seeded(seed + index)
    const terms = drawer(draw)
    const { full, part } = drawState(draw)
    return {
      index,
      num: terms.num(3),
      bool: terms.bool(3),
      full,
      parts: [part(), part()] as const,
    }
  })

const answer = <A>(term: Of<A>, env: State): unknown => Result.merge(Expr.evalResult(term, env))

/** What the first part tells, and what the second tells of the keys the first leaves out. */
const both = (first: Expr.PartialEnv<State>, second: Expr.PartialEnv<State>) => ({
  ...second,
  ...first,
})

describe(`a residual keeps what a fold in it still waits on (seed ${seed}, ${cases} terms of each kind)`, () => {
  const drawn = drawCases()
  const sweep = (claim: (each: (typeof drawn)[number], term: Of<unknown>) => boolean) =>
    drawn.flatMap(each => {
      const terms: ReadonlyArray<Of<unknown>> = [each.num, each.bool]
      return terms
        .filter(term => !claim(each, term))
        .map(term => `${each.index}: ${Expr.show(term)}`)
    })

  it('gives over the completion what the term gives', () => {
    const failed = sweep(({ full, parts: [part] }, term) =>
      sameAnswer(answer(Expr.residualize(term, part), full), answer(term, full)),
    )
    expect(failed).toEqual([])
  }, 60_000)

  it('gives after a second part what it gives under both at once', () => {
    const failed = sweep(({ full, parts: [first, second] }, term) => {
      const twice = Expr.residualize(Expr.residualize(term, first), second)
      const once = Expr.residualize(term, both(first, second))
      return (
        sameAnswer(answer(twice, full), answer(once, full)) &&
        sameAnswer(answer(twice, full), answer(term, full))
      )
    })
    expect(failed).toEqual([])
  }, 60_000)

  it('is judged as the term is', () => {
    const failed = drawn.filter(({ bool, full, parts: [part] }) =>
      Verdict.match(Expr.judge(bool, part), {
        True: () => answer(bool, full) !== true,
        False: ({ witness }) =>
          Option.match(witness, {
            onNone: () => ![false, null].some(value => value === answer(bool, full)),
            onSome: refusal => !sameAnswer(refusal, answer(bool, full)),
          }),
        Unknown: () => false,
      }),
    )
    expect(failed.map(({ index, bool }) => `${index}: ${Expr.show(bool)}`)).toEqual([])
  }, 60_000)

  it('is what the judge says is left, its reads included', () => {
    const failed = drawn.filter(({ bool, parts: [part] }) => {
      const judged = judgeNode(Path.nodeOf(bool), part)
      return JSON.stringify(judged) !== JSON.stringify(residualVerdict(Path.nodeOf(bool), part))
    })
    expect(failed.map(({ index, bool }) => `${index}: ${Expr.show(bool)}`)).toEqual([])
  }, 60_000)

  it('writes in a number told whole, where what it picks still waits', () => {
    const counted = Arr.count(Arr.keep($.more, each => Ord.gt(each.id, 1)))
    const term = Relation.count(Arr.at($.list, counted), Lines)
    const part: Expr.PartialEnv<State> = { more: [{ id: 1 }, { id: 2 }] }
    expect(Expr.show(Expr.residualize(term, part))).toEqual(
      Expr.show(Relation.count(Arr.at($.list, 1), Lines)),
    )
    expect(judgeNode(Path.nodeOf(Ord.gt(term, 1)), part)).toMatchObject({ _tag: 'Unknown' })
  })

  it('draws parts that leave terms open, and parts that decide them', () => {
    const settled = drawn.filter(({ num, parts: [part] }) =>
      Node.$is('Lit')(Path.nodeOf(Expr.residualize(num, part))),
    )
    expect(settled.length).toBeGreaterThan(cases / 10)
    expect(cases - settled.length).toBeGreaterThan(cases / 4)
  })
})
