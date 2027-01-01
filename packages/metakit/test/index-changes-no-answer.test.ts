/**
 * An index changes no answer: each operator over a list gives over a keyed
 * list what it gives over the plain list of the same rows, evaluated,
 * compiled and residualized, a refusal and its reason included. The rows are
 * drawn from a fixed seed: numbers past the safe integers, both infinities
 * and `-0`; keys of text no identifier would hold; lists in rows; and keys of
 * two fields.
 * `pnpm mutate packages/metakit/test/index-changes-no-answer.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Compile from '../src/compile.js'
import * as Text from '../src/domain/text.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import { Arr, Bool, Eq, Expr, Node, Num, Path, Rec, Transition, patchFold } from '../src/index.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'

const seeded = (seed: number) => {
  let s = seed >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    below: (n: number) => Math.floor(next() * n),
    pick: <A>(from: ReadonlyArray<A>): A => from[Math.floor(next() * from.length)]!,
  }
}

/** A term over any environment: a drawn one is given to it as it is. */
type Term = Expr.Expr<never, unknown>
type Answer =
  | { readonly value: unknown }
  | { readonly refused: string }
  | { readonly declined: string }

const evaluated = (term: Term, env: object): Answer =>
  // cast: each environment is drawn of the Schema the term's paths are of.
  Result.match(Expr.evalResult(term, env as never), {
    onFailure: ({ reason }) => ({ refused: reason }),
    onSuccess: value => ({ value }),
  })

/** What the page's code gives, or the operator it has no code for. */
const compiled = (term: Term): ((env: object) => Answer) => {
  try {
    const run = Compile.expr(term)
    return env => {
      // cast: as above.
      const ran = run(env as never)
      return ran.ok ? { value: ran.value } : { refused: ran.refusal.reason }
    }
  } catch (thrown) {
    return () => ({ declined: String(thrown) })
  }
}

const agree = (a: Answer, b: Answer): boolean =>
  'declined' in a ||
  ('refused' in a
    ? 'refused' in b && a.refused === b.refused
    : 'value' in b && 'value' in a && sameAnswer(a.value, b.value))

const shown = (value: unknown): string =>
  JSON.stringify(value, (_, each: unknown) =>
    typeof each === 'number' && (!Number.isFinite(each) || Object.is(each, -0))
      ? Object.is(each, -0)
        ? '-0'
        : String(each)
      : each,
  )

/**
 * The faults of `terms` over drawn environments: a way that does not answer what evaluation does of the
 * plain list. `ran` is each list and term the page has code for: it takes few operators outside a write.
 */
const compare = (
  terms: ReadonlyArray<readonly [name: string, keyed: Term, plain: Term]>,
  draws: ReadonlyArray<{ readonly keyed: object; readonly plain: object }>,
) => {
  const found = new Map<string, string>()
  const ran = new Set<string>()
  for (const [name, over, under] of terms) {
    const lists = [
      ['keyed', over, compiled(over)],
      ['plain', under, compiled(under)],
    ] as const
    for (const draw of draws) {
      const wanted = evaluated(under, draw.plain)
      for (const [list, term, run] of lists) {
        const env = draw[list]
        const answers = [
          ['evaluated', evaluated(term, env)],
          ['compiled', run(env)],
          // cast: as above.
          ['residualized', evaluated(Expr.residualize(term, env as never), env)],
        ] as const
        for (const [way, answer] of answers) {
          const at = `${name}, ${list}, ${way}`
          if (way === 'compiled' && !('declined' in answer)) ran.add(`${name}, ${list}`)
          if (agree(answer, wanted) || found.has(at)) continue
          found.set(at, `${at}: ${shown(answer)}, not ${shown(wanted)}, over ${shown(draw.plain)}`)
        }
      }
    }
  }
  return { faults: [...found.values()], ran }
}

const call = (op: Node.Op, ...args: ReadonlyArray<Term | string | object>): Term =>
  Expr.fromNode<never, unknown>(
    Node.Call({
      op,
      args: args.map(arg => (Expr.isExpr(arg) ? Path.nodeOf(arg) : Node.Lit({ value: arg }))),
    }),
  )

/** `arr.patch` as an expression: `field` of each row `kept` keeps becomes `value`. */
const patched = (kept: Term, field: string, value: unknown): Term => {
  const node = Path.nodeOf(kept)
  if (!Node.$is('Rows')(node)) throw new Error('a keep is a fold')
  return Expr.fromNode<never, unknown>(
    Node.Rows({ ...node, fold: patchFold, set: [[field, Node.Lit({ value })]] }),
  )
}

describe('an index changes no answer', () => {
  it('over rows keyed by a number, whatever number it is', { timeout: 60_000 }, () => {
    const Row = Schema.Struct({ id: Schema.Number, v: Schema.Number, tag: Schema.String })
    const Lines = Arr.keyed(Row, row => row.id)
    const rest = { target: Schema.Number, to: Schema.Number, extra: Row }
    const Plain = Schema.Struct({ rows: Schema.Array(Row), ...rest })
    const Indexed = Schema.Struct({ rows: Lines, ...rest })
    const plain = Path.from(Plain)
    // cast: a keyed list is read as its rows; the terms are written once, over both.
    const keyed = Path.from(Indexed) as unknown as typeof plain

    const terms = ($: typeof plain): ReadonlyArray<readonly [string, Term]> => {
      const appended = Expr.fromNode<typeof Plain.Type, ReadonlyArray<typeof Row.Type>>(
        Path.nodeOf(call(Arr.appendOp, $.rows, $.extra)),
      )
      return [
        ['count', Arr.count($.rows)],
        ['isEmpty', Arr.isEmpty($.rows)],
        ['at', Arr.at($.rows, $.to)],
        ['append', appended],
        ['append, count', Arr.count(appended)],
        ['append, find', Arr.find(appended, row => Eq.is(row.id, $.target))],
        ['with', Arr.with($.rows, $.to, $.extra)],
        ['move', call(Arr.moveOp, $.rows, 'id', $.target, $.to)],
        ['move by another field', call(Arr.moveOp, $.rows, 'v', $.target, $.to)],
        ['any', Arr.any($.rows, row => Eq.is(row.id, $.target))],
        ['every', Arr.every($.rows, row => Eq.is(row.id, $.target))],
        ['count where', Arr.count($.rows, row => Eq.is(row.id, $.target))],
        ['find', Arr.find($.rows, row => Eq.is(row.id, $.target))],
        [
          'the',
          Arr.the(
            $.rows,
            row => row.v,
            row => Eq.is(row.id, $.target),
          ),
        ],
        ['keep', Arr.keep($.rows, row => Eq.is(row.id, $.target))],
        ['keep the others', Arr.keep($.rows, row => Eq.isNot(row.id, $.target))],
        [
          'patch',
          patched(
            Arr.keep($.rows, row => Eq.is(row.id, $.target)),
            'v',
            99,
          ),
        ],
        [
          'patch every key to one',
          patched(
            Arr.keep($.rows, () => true),
            'id',
            0,
          ),
        ],
        [
          'patch after append',
          patched(
            Arr.keep(appended, row => Eq.is(row.id, $.target)),
            'v',
            99,
          ),
        ],
        ['sum', Arr.sum($.rows, row => row.v)],
        ['min', Arr.min($.rows, row => row.v)],
        ['max', Arr.max($.rows, row => row.v)],
        ['countDistinct', Arr.countDistinct($.rows, row => row.id)],
        ['is itself', Eq.is($.rows, $.rows)],
        ['has a row', call(Eq.inOp, $.extra, $.rows)],
        ['is among', call(Eq.amongOp, $.extra, $.rows)],
      ]
    }
    const numbers = [
      -0,
      0,
      1,
      2,
      -1,
      0.5,
      Infinity,
      -Infinity,
      Number.MAX_SAFE_INTEGER,
      Number.MIN_SAFE_INTEGER,
      9007199254740992,
    ]
    const tags = ['', 'a', '\ud800', '\ufffd', '__proto__']
    const { below, pick } = seeded(20261226)
    const row = () => ({
      id: pick(numbers),
      v: pick([0, -0, 1, 2, -5, 9007199254740991]),
      tag: pick(tags),
    })
    const draws = Array.from({ length: 200 }, () => {
      const rows: Array<typeof Row.Type> = []
      for (let n = below(4); n > 0; n--) {
        const next = row()
        if (!rows.some(({ id }) => id === next.id)) rows.push(next)
      }
      const target = rows.length > 0 && below(2) === 0 ? pick(rows).id : pick(numbers)
      const rest = { target, to: pick([-1, 0, 1, 2, 0.5]), extra: row() }
      // cast: as above.
      const held = { rows: Keyed.make(Lines, rows), ...rest } as unknown as typeof Plain.Type
      return { keyed: held, plain: { rows, ...rest } }
    })
    // The draws must hold what the repair was of: a move past a row whose key is infinite.
    expect(
      draws.filter(
        ({ plain: { rows, target } }) =>
          Number.isFinite(target) &&
          rows.some(({ id }) => id === target) &&
          rows.some(({ id }) => !Number.isFinite(id)),
      ).length,
    ).toBeGreaterThan(10)
    const under = terms(plain)
    const { faults, ran } = compare(
      terms(keyed).map(([name, over], at) => [name, over, under[at]![1]]),
      draws,
    )
    expect(faults).toEqual([])
    for (const name of ['append', 'any', 'every', 'count where', 'find', 'keep', 'patch'])
      for (const list of ['keyed', 'plain']) expect(ran).toContain(`${name}, ${list}`)
  })

  it(
    'over rows keyed by text or by two fields, with a keyed list in each row',
    { timeout: 60_000 },
    () => {
      const Part = Schema.Struct({ sub: Schema.String, n: Schema.Int })
      const Parts = Arr.keyed(Part, part => part.sub)
      const fields = { id: Text.wellFormed, no: Schema.Int, v: Schema.Int }
      const rest = { id: Schema.String, no: Schema.Int, sub: Schema.String }
      const Plain = Schema.Struct({
        rows: Schema.Array(Schema.Struct({ ...fields, parts: Schema.Array(Part) })),
        ...rest,
      })
      const Row = Schema.Struct({ ...fields, parts: Parts })
      const plain = Path.from(Plain)
      const indexes = {
        'one field': Arr.keyed(Row, row => row.id),
        'a tuple': Arr.keyed(
          Row,
          Key.by(row => [row.id, row.no]),
        ),
        'a struct': Arr.keyed(
          Row,
          Key.by(row => ({ a: row.id, b: row.no })),
        ),
      }
      const terms = ($: typeof plain): ReadonlyArray<readonly [string, Term]> => {
        const Both = Schema.Struct({ a: Schema.String, b: Schema.Int })
        return [
          ['find', Arr.find($.rows, row => Eq.is(row.id, $.id))],
          [
            'find by both',
            Arr.find($.rows, row => Bool.and(Eq.is(row.id, $.id), Eq.is(row.no, $.no))),
          ],
          ['keep the others', Arr.keep($.rows, row => Eq.isNot(row.id, $.id))],
          ['move', call(Arr.moveOp, $.rows, 'id', $.id, Expr.lit(0))],
          [
            'move by both',
            call(
              Arr.moveOp,
              $.rows,
              {
                struct: [
                  ['a', 'id'],
                  ['b', 'no'],
                ],
              },
              Rec.make(Both, { a: $.id, b: $.no }),
              Expr.lit(0),
            ),
          ],
          [
            'patch',
            patched(
              Arr.keep($.rows, row => Eq.is(row.id, $.id)),
              'v',
              9,
            ),
          ],
          [
            'any in any',
            Arr.any($.rows, row => Arr.any(row.parts, part => Eq.is(part.sub, $.sub))),
          ],
          ['sum of counts', Arr.sum($.rows, row => Num.add(Arr.count(row.parts), row.v))],
          ['is itself', Eq.is($.rows, $.rows)],
        ]
      }
      const texts = [
        '',
        'a',
        '__proto__',
        'constructor',
        'a.b',
        'a\\b',
        '$',
        '0',
        '01',
        '\ufffd',
        '\u{1f600}',
        'a\nb',
        '["a",1]',
      ]
      const { below, pick } = seeded(20261227)
      const drawn = Array.from({ length: 150 }, () => {
        const rows: Array<(typeof Plain.Type)['rows'][number]> = []
        for (let n = below(4); n > 0; n--) {
          const id = pick(texts)
          if (rows.some(row => row.id === id)) continue
          const subs = new Set(Array.from({ length: below(3) }, () => pick(texts)))
          rows.push({
            id,
            no: pick([-0, 1, -1]),
            v: n,
            parts: [...subs].map((sub, at) => ({ sub, n: at })),
          })
        }
        return {
          rows,
          id: pick([...texts, '\ud800']),
          no: pick([0, 1]),
          sub: pick([...texts, '\udfff']),
        }
      })
      for (const [name, Lines] of Object.entries(indexes)) {
        // cast: each index is of the same rows, and a keyed list is read as its rows.
        const List = Lines as (typeof indexes)['one field']
        const keyed = Path.from(Schema.Struct({ rows: List, ...rest })) as unknown as typeof plain
        const draws = drawn.map(env => {
          const rows = env.rows.map(row => ({ ...row, parts: Keyed.make(Parts, row.parts) }))
          return {
            plain: env,
            keyed: { ...env, rows: Keyed.make(List, rows) } as unknown as typeof Plain.Type,
          }
        })
        const under = terms(plain)
        const { faults, ran } = compare(
          terms(keyed).map(([term, over], at) => [term, over, under[at]![1]]),
          draws,
        )
        expect(faults, name).toEqual([])
        for (const term of ['find', 'keep the others', 'patch', 'any in any'])
          expect(ran, name).toContain(`${term}, keyed`)
        if (name === 'a struct') expect(ran).toContain('move by both, keyed')
      }
    },
  )

  it('a move reads a key of another row as an equality does', () => {
    const moved = (rows: ReadonlyArray<object>, key: unknown) =>
      Arr.moveOp.evaluate([rows, 'id', key, 0])
    expect(moved([{ id: Infinity }, { id: 1 }], 1)).toStrictEqual([{ id: 1 }, { id: Infinity }])
    expect(moved([{ id: null }, {}, { id: 1 }], 1)).toStrictEqual([{ id: 1 }, { id: null }, {}])
    expect(moved([{ id: NaN }, { id: 1 }], 1)).toMatchObject({
      reason: 'non-finite',
      at: 'arr.move',
    })
    expect(moved([{ id: 'a\u0000' }, { id: 'b' }], 'b')).toMatchObject({
      reason: 'unportable',
      at: 'arr.move',
    })
  })

  it('a step moves a row past one whose key is infinite, and refuses past a NaN', () => {
    const Row = Schema.Struct({ id: Schema.Number, no: Schema.Number })
    const Rows = Arr.keyed(Row, row => row.id)
    const keyed = Transition.make({
      state: Schema.Struct({ rows: Rows }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.move(state.rows, 1, 0)],
    })
    const plain = Transition.make({
      state: Schema.Struct({ rows: Schema.Array(Row) }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.move(state.rows, 1, 0, { key: row => row.id })],
    })
    // A page declines a move by a number, and a key of two fields takes no number that may be infinite.
    expect(() => Compile.transition(keyed)).toThrow(/arr\.move has no lowering/)
    const one = { id: 1, no: 1 }
    for (const id of [Infinity, -Infinity]) {
      const rows = [{ id, no: 1 }, one]
      const moved = [one, { id, no: 1 }]
      const stepped = Result.getOrThrow(Transition.step(plain, { rows }, {}))
      expect(stepped.state.rows).toStrictEqual(moved)
      const held = { rows: Keyed.make(Rows, rows) }
      expect(
        Keyed.toArray(Result.getOrThrow(Transition.step(keyed, held, {})).state.rows),
      ).toStrictEqual(moved)
    }
    expect(Result.isFailure(Transition.step(plain, { rows: [{ id: NaN, no: 1 }, one] }, {}))).toBe(
      true,
    )
  })
})
