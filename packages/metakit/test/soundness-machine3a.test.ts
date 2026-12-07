/**
 * Third fresh soundness pass over the machine core (H1, H2, H6, H7, H12–H15):
 * counterexamples turned into regression tests plus a seeded no-throw property
 * test over generated transitions and states.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Absent } from '../src/absent.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
import * as Keyed from '../src/keyedList.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Opt from '../src/ops/opt.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Sets from '../src/ops/set.js'
import * as Str from '../src/ops/str.js'
import * as Transition from '../src/transition.js'

// ---------------------------------------------------------------------------
// H1: Transition.step never throws on Keyed duplicate keys or Absent deletion
//     inside a Keyed list, nor across generated states and transitions.
// ---------------------------------------------------------------------------
describe('H1: Transition.step refuses cleanly instead of throwing on Keyed writes and Absent deletions', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    n: Schema.Number,
    note: Schema.optionalKey(Schema.String),
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const State = Schema.Struct({ items: Rows })

  it('returns Refused(Evaluation) instead of throwing when a nested write causes a duplicate key in a Keyed list', () => {
    const t = Transition.make({
      state: State,
      input: Schema.Struct({ newId: Schema.String }),
      apply: ({ input }) => [
        // cast: indexed path into a Keyed row's key field
        Transition.set(Path.make(['state', 'items', '0', 'id']) as never, input.newId),
      ],
    })
    const s0 = {
      items: Keyed.make(Rows, [
        { id: 'a', n: 1 },
        { id: 'b', n: 2 },
      ]),
    }
    const result = Transition.step(t, s0, { newId: 'b' })
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure.why._tag).toBe('Evaluation')
      if (result.failure.why._tag === 'Evaluation') {
        expect(result.failure.why.refusal.reason).toBe('duplicate-key')
      }
    }
  })

  it('preserves a Keyed list when an Absent deletion removes an optionalKey inside a row', () => {
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [
        Transition.set(
          // cast: indexed path into a Keyed row's optionalKey field
          Path.make(['state', 'items', '0', 'note']) as never,
          Expr.opaque({ name: 'delete-note', reads: [] }, () => Absent) as never,
        ),
      ],
    })
    const s0 = {
      items: Keyed.make(Rows, [
        { id: 'a', n: 1, note: 'hi' },
        { id: 'b', n: 2, note: 'yo' },
      ]),
    }
    const result = Transition.step(t, s0, {})
    expect(Result.isSuccess(result)).toBe(true)
    if (Result.isSuccess(result)) {
      expect(Keyed.isKeyed(result.success.state.items)).toBe(true)
      const rows = Keyed.toArray(result.success.state.items)
      expect(rows).toEqual([
        { id: 'a', n: 1 },
        { id: 'b', n: 2, note: 'yo' },
      ])
      expect(Object.hasOwn(rows[0]!, 'note')).toBe(false)
    }
  })

  it('returns Refused(Evaluation) instead of throwing when Absent deletes a Keyed row key colliding with another null key', () => {
    const OptIdRow = Schema.Struct({ id: Schema.optionalKey(Schema.String), n: Schema.Number })
    const OptRows = Arr.keyed(OptIdRow, r => r.id)
    const OptState = Schema.Struct({ items: OptRows })
    const t = Transition.make({
      state: OptState,
      input: Schema.Struct({}),
      apply: () => [
        Transition.set(
          // cast: indexed path into a Keyed row's optional key field
          Path.make(['state', 'items', '0', 'id']) as never,
          Expr.opaque({ name: 'delete-id', reads: [] }, () => Absent) as never,
        ),
      ],
    })
    const s0 = {
      items: Keyed.make(OptRows, [
        { id: 'a', n: 1 },
        { n: 2 },
      ]),
    }
    const result = Transition.step(t, s0, {})
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure.why._tag).toBe('Evaluation')
      if (result.failure.why._tag === 'Evaluation') {
        expect(result.failure.why.refusal.reason).toBe('duplicate-key')
      }
    }
  })

  it('returns Refused(Unwritable) instead of throwing when Absent targets the root state', () => {
    const Simple = Schema.Struct({ n: Schema.Number })
    const t = Transition.make({
      state: Simple,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state,
          Expr.opaque({ name: 'delete-root', reads: [] }, () => Absent) as never,
        ),
      ],
    })
    const result = Transition.step(t, { n: 1 }, {})
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure.why._tag).toBe('Unwritable')
    }
  })

  it('seeded no-throw property: stepping generated transitions on generated states never throws', () => {
    let seed = 0x3a5eed01
    const next = (): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
    }
    const randInt = (n: number): number => Math.floor(next() * n)
    const pick = <A>(items: ReadonlyArray<A>): A => items[randInt(items.length)]!

    const Item = Schema.Struct({
      id: Schema.String,
      n: Schema.Number,
      note: Schema.optionalKey(Schema.String),
    })
    const Items = Arr.keyed(Item, r => r.id)
    const VarA = Schema.TaggedStruct('A', { x: Schema.Number, label: Schema.String })
    const VarB = Schema.TaggedStruct('B', { flag: Schema.Boolean })
    const Phase = Schema.Union([VarA, VarB])
    const GenState = Schema.Struct({
      count: Schema.NullOr(Schema.Number),
      text: Schema.NullOr(Schema.String),
      opt: Schema.Option(Schema.String),
      optKey: Schema.optionalKey(Schema.String),
      sub: Schema.NullOr(Schema.Struct({ v: Schema.Number, note: Schema.optionalKey(Schema.String) })),
      phase: Phase,
      items: Items,
      tags: Sets.of(Schema.String),
    })
    const GenInput = Schema.Struct({
      id: Schema.String,
      n: Schema.NullOr(Schema.Number),
      s: Schema.NullOr(Schema.String),
      flag: Schema.NullOr(Schema.Boolean),
    })
    type S = typeof GenState.Type
    type I = typeof GenInput.Type
    type E = Transition.TransitionEnv<S, I>
    type P = Transition.TransitionPaths<S, I, Transition.NoSupplied>

    const numPool: ReadonlyArray<number | null> = [
      0,
      -0,
      1,
      -5,
      Number.MAX_SAFE_INTEGER,
      Number.MIN_SAFE_INTEGER,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      null,
    ]
    const strPool: ReadonlyArray<string | null> = ['', 'a', 'b', 'c', 'hi\u0000', '\uD800', null]
    const idPool = ['a', 'b', 'c', '', 'x\u0000'] as const

    const genNumExpr = (env: P, depth: number): Expr.Expr<E, number | null> => {
      if (depth <= 0 || next() < 0.45) {
        return pick<Expr.Expr<E, number | null>>([
          env.state.count,
          env.input.n,
          Expr.lit(0),
          Expr.lit(1),
          Expr.lit(Number.MAX_SAFE_INTEGER),
          Expr.lit(null),
        ])
      }
      return pick([
        Num.add(genNumExpr(env, depth - 1), genNumExpr(env, depth - 1)),
        Num.sub(genNumExpr(env, depth - 1), genNumExpr(env, depth - 1)),
        Num.mul(genNumExpr(env, depth - 1), genNumExpr(env, depth - 1)),
        Opt.getOrElse(genNumExpr(env, depth - 1), Expr.lit(0)),
      ])
    }

    const genStrExpr = (env: P, depth: number): Expr.Expr<E, string | null> => {
      if (depth <= 0 || next() < 0.5) {
        return pick<Expr.Expr<E, string | null>>([
          env.state.text,
          env.state.opt,
          env.state.optKey,
          env.input.s,
          env.input.id,
          Expr.lit('a'),
          Expr.lit('b'),
          Expr.lit(null),
        ])
      }
      return pick([
        Str.concat(genStrExpr(env, depth - 1), genStrExpr(env, depth - 1)),
        Str.trim(genStrExpr(env, depth - 1)),
        Opt.getOrElse(genStrExpr(env, depth - 1), Expr.lit('fallback')),
      ])
    }

    const genBoolExpr = (env: P, depth: number): Expr.Expr<E, boolean | null> => {
      if (depth <= 0 || next() < 0.4) {
        return pick<Expr.Expr<E, boolean | null>>([
          env.input.flag,
          Expr.lit(true),
          Expr.lit(false),
          Expr.lit(null),
          Eq.is(env.state.count, env.input.n),
          Eq.is(env.state.text, env.input.s),
          Ord.gt(genNumExpr(env, 1), Expr.lit(0)),
        ])
      }
      return pick([
        Bool.and(genBoolExpr(env, depth - 1), genBoolExpr(env, depth - 1)),
        Bool.or(genBoolExpr(env, depth - 1), genBoolExpr(env, depth - 1)),
        Bool.not(genBoolExpr(env, depth - 1)),
      ])
    }

    const genWrite = (env: P, kind: number): Transition.WriteEquation<S, I, unknown> => {
      switch (kind) {
        case 0:
          return Transition.set(env.state.count, genNumExpr(env, 1))
        case 1:
          return Transition.set(env.state.text, genStrExpr(env, 1))
        case 2:
          return Transition.set(env.state.opt, genStrExpr(env, 1))
        case 3:
          return Transition.set(env.state.optKey, genStrExpr(env, 1))
        case 4:
          return Transition.set(env.state.sub.v as never, genNumExpr(env, 1) as never)
        case 5:
          return Transition.set(
            Path.make(['state', 'items', '0', 'id']) as never,
            pick([env.input.id, Expr.lit('b'), Expr.lit('a')]) as never,
          )
        case 6:
          return Transition.set(
            Path.make(['state', 'items', '0', 'note']) as never,
            pick([
              Expr.opaque({ name: 'del', reads: [] }, () => Absent) as never,
              genStrExpr(env, 1) as never,
            ]),
          )
        case 7:
          return Transition.patch(env.state.items, env.input.id, r => ({
            n: Num.add(r.n, 1),
          }))
        case 8:
          return Transition.append(env.state.items, {
            id: env.input.id,
            n: Opt.getOrElse(env.input.n, 0),
          })
        case 9:
          return Transition.remove(env.state.items, env.input.id)
        case 10:
          return Transition.replace(env.state.phase, VarA, {
            x: Opt.getOrElse(env.input.n, 0),
            label: Opt.getOrElse(env.input.s, 'x'),
          })
        default:
          return Transition.set(
            Path.make(['state', 'phase', 'x']) as never,
            genNumExpr(env, 1) as never,
          )
      }
    }

    const genState = (): S => {
      const rowCount = randInt(3)
      const usedIds = new Set<string>()
      const rows: Array<typeof Item.Type> = []
      for (let i = 0; i < rowCount; i++) {
        const id = pick(['a', 'b', 'c', 'd'])
        if (usedIds.has(id)) continue
        usedIds.add(id)
        rows.push(next() < 0.5 ? { id, n: randInt(5) } : { id, n: randInt(5), note: 'hi' })
      }
      const base: S = {
        count: pick(numPool),
        text: pick(strPool),
        opt: next() < 0.5 ? Option.none() : Option.some(pick(['a', 'b', ''])),
        ...(next() < 0.5 ? {} : { optKey: pick(['k1', 'k2']) }),
        sub:
          next() < 0.4
            ? null
            : next() < 0.5
              ? { v: randInt(10) }
              : { v: randInt(10), note: 'sub' },
        phase:
          next() < 0.5
            ? { _tag: 'A', x: randInt(10), label: 'a' }
            : { _tag: 'B', flag: next() < 0.5 },
        items: Keyed.make(Items, rows),
        tags: new Set(next() < 0.5 ? [] : ['t1', 't2']),
      }
      return base
    }

    const genInput = (): I => ({
      id: pick(idPool),
      n: pick(numPool),
      s: pick(strPool),
      flag: pick([true, false, null]),
    })

    let cases = 0
    for (let ti = 0; ti < 60; ti++) {
      const writeCount = 1 + randInt(3)
      const useGuard = next() < 0.7
      // Pick distinct target groups so Transition.make accepts every generated transition.
      const kinds: Array<number> = []
      const usedGroups = new Set<number>()
      const groupOf = (k: number): number =>
        k >= 5 && k <= 9 ? 50 : k === 10 || k === 11 ? 60 : k
      while (kinds.length < writeCount) {
        const k = randInt(12)
        const g = groupOf(k)
        if (usedGroups.has(g)) continue
        usedGroups.add(g)
        kinds.push(k)
      }
      const tx = Transition.make({
        state: GenState,
        input: GenInput,
        when: env => (useGuard ? genBoolExpr(env, 2) : Expr.lit(true)),
        apply: env => kinds.map(k => genWrite(env, k)),
      })
      for (let si = 0; si < 10; si++) {
        const state = genState()
        const input = genInput()
        cases++
        let outcome: Result.Result<Transition.StepResult<S, never>, Transition.Refused> | undefined
        expect(() => {
          outcome = Transition.step(tx, state, input)
        }, `case ${cases} threw`).not.toThrow()
        expect(outcome).toBeDefined()
        if (outcome !== undefined && Result.isFailure(outcome)) {
          expect(outcome.failure._tag).toBe('Refused')
        }
      }
    }
    expect(cases).toBe(600)
  })
})
