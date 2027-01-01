/**
 * Third fresh soundness pass over the machine core (H1, H2, H6, H7, H12–H15):
 * counterexamples turned into regression tests plus a seeded no-throw property
 * test over generated transitions and states.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Transition,
} from '../src/index.js'
import { appendOp, moveOp } from '../src/ops/arrOps.js'
import { wrap } from '../src/ops/core.js'
import type { KeyedArray } from '../src/keyedArray.js'
import * as Keyed from '../src/keyedList.js'
import * as Machine from '../src/machine.js'

// ---------------------------------------------------------------------------
// H1: Transition.step never throws on Keyed duplicate keys or a key deleted
//     inside a Keyed list, nor across generated states and transitions.
// ---------------------------------------------------------------------------
describe('H1: Transition.step refuses cleanly instead of throwing on Keyed writes and deleted keys', () => {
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

  /** A write of null at a field of the first row, which leaves an optional key out. */
  const nullAt = (field: string) =>
    // cast: indexed path into a Keyed row's field
    Transition.set(Path.make(['state', 'items', '0', field]) as never, null as never)

  it.each([
    [
      'a step written as code leaves out',
      Transition.opaque({
        name: 'drop-note',
        state: State,
        input: Schema.Struct({}),
        reads: () => [],
        writes: ({ state }) => [state.items],
        run: ({ items }) => ({
          items: Keyed.make(
            Rows,
            Keyed.toArray(items).map(row => (row.id === 'a' ? { id: row.id, n: row.n } : row)),
          ),
        }),
      }),
    ],
    [
      'a write of null deletes',
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: () => [nullAt('note')],
      }),
    ],
  ])('keeps a Keyed list, without the optional key of a row that %s', (_, t) => {
    const s0 = {
      items: Keyed.make(Rows, [
        { id: 'a', n: 1, note: 'hi' },
        { id: 'b', n: 2, note: 'yo' },
      ]),
    }
    const { items } = Result.getOrThrow(Transition.step(t, s0, {})).state
    expect(Keyed.isKeyed(items)).toBe(true)
    // toStrictEqual: a key held as undefined is not one left out.
    expect(Keyed.toArray(items)).toStrictEqual([
      { id: 'a', n: 1 },
      { id: 'b', n: 2, note: 'yo' },
    ])
  })

  const OptIdRow = Schema.Struct({ id: Schema.optionalKey(Schema.String), n: Schema.Number })
  const OptRows = Arr.keyed(OptIdRow, r => r.id)
  const OptState = Schema.Struct({ items: OptRows })
  it.each([
    [
      'a step written as code leaves both without it',
      Transition.opaque({
        name: 'drop-ids',
        state: OptState,
        input: Schema.Struct({}),
        reads: () => [],
        writes: ({ state }) => [state.items],
        run: () => JSON.parse('{ "items": [{ "n": 1 }, { "n": 2 }] }'),
      }),
    ],
    [
      'a write of null deletes one beside a row with none',
      Transition.make({ state: OptState, input: Schema.Struct({}), apply: () => [nullAt('id')] }),
    ],
  ])('refuses two rows of one key by name, and does not throw, where %s', (_, t) => {
    const s0 = { items: Keyed.make(OptRows, [{ id: 'a', n: 1 }, { n: 2 }]) }
    const refused = Result.getFailure(Transition.step(t, s0, {}))
    expect(Option.getOrThrow(refused).why).toMatchObject({
      _tag: 'Evaluation',
      refusal: { reason: 'duplicate-key' },
    })
  })

  // `Invalid`, as for any state its Schema refuses: a body gives a value, and has no way to delete the root.
  it.each([
    ['null', () => JSON.parse('null')],
    ['a value of another kind', () => JSON.parse('[1]')],
    ['a record without a key its Schema requires', () => JSON.parse('{}')],
  ])('refuses the write of the root by name where the code gives %s', (_, run) => {
    const t = Transition.opaque({
      name: 'no-root',
      state: Schema.Struct({ n: Schema.Number }),
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state],
      run,
    })
    const refused = Result.getFailure(Transition.step(t, { n: 1 }, {}))
    expect(Option.getOrThrow(refused).why).toMatchObject({
      _tag: 'Invalid',
      origin: { _tag: 'Write', target: [] },
    })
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
      sub: Schema.NullOr(
        Schema.Struct({ v: Schema.Number, note: Schema.optionalKey(Schema.String) }),
      ),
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
            pick([Expr.lit(null) as never, genStrExpr(env, 1) as never]),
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
          next() < 0.4 ? null : next() < 0.5 ? { v: randInt(10) } : { v: randInt(10), note: 'sub' },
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
      const groupOf = (k: number): number => (k >= 5 && k <= 9 ? 50 : k === 10 || k === 11 ? 60 : k)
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

// ---------------------------------------------------------------------------
// H2: Machine.each (eachPatchFold) preserves Option-only HoldPlans when no
//     outer stateSchema re-hydrates the list.
// ---------------------------------------------------------------------------
describe('H2: Machine.each eachPatchFold preserves Option-only hold plans', () => {
  it('hydrates optionalKey(Option), nested Option in Struct, and Array(Option) when needsEachPatch is true without an outer stateSchema', () => {
    const Box = Schema.Struct({ opt: Schema.Option(Schema.String) })
    const Row = Schema.Struct({
      id: Schema.String,
      sub: Schema.NullOr(Schema.Struct({ x: Schema.Number })),
      note: Schema.optionalKey(Schema.Option(Schema.String)),
      box: Box,
      opts: Schema.Array(Schema.Option(Schema.String)),
    })
    const child = Machine.make({
      state: Row,
      transitions: {
        Update: Transition.make({
          state: Row,
          input: Schema.Struct({ s: Schema.NullOr(Schema.String) }),
          apply: ({ state, input }) => [
            // Writing under nullable `sub` forces needsEachPatch = true
            Transition.set(state.sub.x as never, 42),
            Transition.set(state.note, input.s),
            Transition.set(state.box, Expr.lit({ opt: 'hello' }) as never),
            Transition.set(state.opts, Expr.lit(['hello', null]) as never),
          ],
        }),
      },
    })
    const Rows = Arr.keyed(Row, r => r.id)
    const rowsPath = Path.make<
      { readonly rows: typeof Rows.Type },
      KeyedArray<typeof Row.Type, 'id'>
    >(['rows'], Option.some(Rows.ast))
    const lifted = Machine.each(rowsPath, child)
    const row0: typeof Row.Type = { id: '1', sub: { x: 0 }, box: { opt: Option.none() }, opts: [] }

    const direct = Result.getOrThrow(
      Transition.step(child.transitions.Update, row0, { s: 'hello' }),
    )
    const viaEach = Result.getOrThrow(
      Transition.step(
        lifted.transitions.Update,
        { rows: Keyed.make(Rows, [row0]) },
        { id: '1', s: 'hello' },
      ),
    )
    const eachRow = Keyed.toArray(viaEach.state.rows)[0]!
    expect(Option.isOption(direct.state.note)).toBe(true)
    expect(Option.isOption(eachRow.note)).toBe(true)
    expect(eachRow.note).toEqual(Option.some('hello'))
    expect(Option.isOption(eachRow.box.opt)).toBe(true)
    expect(eachRow.box.opt).toEqual(Option.some('hello'))
    expect(Option.isOption(eachRow.opts[0])).toBe(true)
    expect(eachRow.opts[0]).toEqual(Option.some('hello'))
    expect(Option.isOption(eachRow.opts[1])).toBe(true)
    expect(eachRow.opts[1]).toEqual(Option.none())

    // Writing null onto an absent optionalKey(Option) leaves the key absent
    const viaEachNull = Result.getOrThrow(
      Transition.step(
        lifted.transitions.Update,
        { rows: Keyed.make(Rows, [row0]) },
        { id: '1', s: null },
      ),
    )
    const eachRowNull = Keyed.toArray(viaEachNull.state.rows)[0]!
    expect(Object.hasOwn(eachRowNull, 'note')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// H7: Hold plans in untagged unions of structs compare structurally instead
//     of by SchemaAST reference identity.
// ---------------------------------------------------------------------------
describe('H7: untagged union of structs with inline Sets.of / Option / Arr.keyed', () => {
  it('holds Sets.of and Schema.Option on whole-union write when members declare identical Schemas inline', () => {
    const A = Schema.Struct({
      a: Schema.Number,
      tags: Sets.of(Schema.String),
      note: Schema.Option(Schema.String),
    })
    const B = Schema.Struct({
      b: Schema.String,
      tags: Sets.of(Schema.String),
      note: Schema.Option(Schema.String),
    })
    const State = Schema.Struct({ u: Schema.Union([A, B]) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.u, Expr.lit({ a: 1, tags: ['x'], note: 'hi' }) as never),
      ],
    })
    const r = Result.getOrThrow(
      Transition.step(t, { u: { b: 'init', tags: new Set<string>(), note: Option.none() } }, {}),
    )
    expect((r.state.u as typeof A.Type).tags instanceof Set).toBe(true)
    expect([...(r.state.u as typeof A.Type).tags]).toEqual(['x'])
    expect(Option.isOption((r.state.u as typeof A.Type).note)).toBe(true)
    expect((r.state.u as typeof A.Type).note).toEqual(Option.some('hi'))
  })

  it('holds inline Arr.keyed, Sets.of, and Schema.Option on direct sub-field writes under an untagged union', () => {
    const Item = Schema.Struct({ id: Schema.String, v: Schema.Number })
    const A = Schema.Struct({
      a: Schema.Number,
      items: Arr.keyed(Item, r => r.id),
      tags: Sets.of(Schema.String),
      note: Schema.Option(Schema.String),
    })
    const B = Schema.Struct({
      b: Schema.String,
      items: Arr.keyed(Item, r => r.id),
      tags: Sets.of(Schema.String),
      note: Schema.Option(Schema.String),
    })
    const State = Schema.Struct({ u: Schema.Union([A, B]) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [
        Transition.set(Path.make(['state', 'u', 'items']) as never, [{ id: 'k', v: 1 }] as never),
        Transition.set(Path.make(['state', 'u', 'tags']) as never, ['t1'] as never),
        Transition.set(Path.make(['state', 'u', 'note']) as never, 'yo' as never),
      ],
    })
    const r = Result.getOrThrow(
      Transition.step(
        t,
        {
          u: {
            a: 1,
            items: Keyed.empty(Arr.keyed(Item, r => r.id)),
            tags: new Set<string>(),
            note: Option.none(),
          },
        },
        {},
      ),
    )
    const u = r.state.u as typeof A.Type
    expect(Keyed.isKeyed(u.items)).toBe(true)
    expect(u.tags instanceof Set).toBe(true)
    expect(Option.isOption(u.note)).toBe(true)
    expect(u.note).toEqual(Option.some('yo'))
  })

  it('does not apply a hold plan when untagged union members disagree (Option vs plain String)', () => {
    const A = Schema.Struct({ a: Schema.Number, note: Schema.Option(Schema.String) })
    const B = Schema.Struct({ b: Schema.String, note: Schema.String })
    const State = Schema.Struct({ u: Schema.Union([A, B]) })
    const t = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.u, Expr.lit({ b: 'ok', note: 'plain' }) as never),
      ],
    })
    const r = Result.getOrThrow(Transition.step(t, { u: { b: 'init', note: 'old' } }, {}))
    expect(Option.isOption(r.state.u.note)).toBe(false)
    expect(r.state.u.note).toBe('plain')
  })
})

// ---------------------------------------------------------------------------
// H6: Transition.replace, Machine.states, and Machine.phases omit null on
//     optionalKey fields (matching Rec.make's fieldSpec rule).
// ---------------------------------------------------------------------------
describe('H6: Transition.replace, Machine.states, and Machine.phases omit null for optionalKey fields', () => {
  const Input = Schema.Struct({ note: Schema.optionalKey(Schema.String) })

  it('Machine.states omits optionalKey field when given a null-evaluating expression', () => {
    const m = Machine.make({
      states: Machine.states({
        A: { n: Schema.Number },
        B: {
          note: Schema.optionalKey(Schema.String),
          nullableNote: Schema.optionalKey(Schema.NullOr(Schema.String)),
          optNote: Schema.optionalKey(Schema.Option(Schema.String)),
        },
      }),
      transitions: ({ state, on }) => ({
        Go: on(Input)
          .from(state.A)
          .to(state.B, ({ input }) => ({
            note: input.note,
            nullableNote: input.note,
            optNote: input.note,
          })),
        GoShorthand: on(Input)
          .from(state.A)
          .to(state.B, ({ input }) => input),
      }),
    })
    const r1 = Result.getOrThrow(
      Machine.dispatch(m, { _tag: 'A', n: 1 }, { _tag: 'Go', input: {} }),
    )
    expect(Object.hasOwn(r1.state, 'note')).toBe(false)
    expect(Object.hasOwn(r1.state, 'nullableNote')).toBe(true)
    expect((r1.state as { readonly nullableNote?: string | null }).nullableNote).toBeNull()
    expect((r1.state as { readonly optNote?: Option.Option<string> }).optNote).toEqual(
      Option.none(),
    )
    expect(Schema.is(m.stateSchema as Schema.Top)(r1.state)).toBe(true)

    const rShort = Result.getOrThrow(
      Machine.dispatch(m, { _tag: 'A', n: 1 }, { _tag: 'GoShorthand', input: {} }),
    )
    expect(Object.hasOwn(rShort.state, 'note')).toBe(false)
    expect(Schema.is(m.stateSchema as Schema.Top)(rShort.state)).toBe(true)

    const rPresent = Result.getOrThrow(
      Machine.dispatch(m, { _tag: 'A', n: 1 }, { _tag: 'Go', input: { note: 'hi' } }),
    )
    expect((rPresent.state as { readonly note?: string }).note).toBe('hi')
    expect((rPresent.state as { readonly optNote?: Option.Option<string> }).optNote).toEqual(
      Option.some('hi'),
    )
  })

  it('Transition.replace and Machine.phases follow the same fieldSpec rule for optionalKey fields', () => {
    const StateA = Schema.TaggedStruct('A', { n: Schema.Number })
    const StateB = Schema.TaggedStruct('B', {
      note: Schema.optionalKey(Schema.String),
      tags: Schema.optionalKey(Sets.of(Schema.String)),
    })
    const Phase = Schema.Union([StateA, StateB])
    const State = Schema.Struct({ phase: Phase })
    const TagInput = Schema.Struct({
      note: Schema.optionalKey(Schema.String),
      tags: Schema.optionalKey(Schema.Array(Schema.String)),
    })

    const tReplace = Transition.make({
      state: State,
      input: TagInput,
      apply: ({ state, input }) => [
        Transition.replace(state.phase, StateB, {
          note: input.note,
          tags: input.tags as never,
        }),
      ],
    })
    const rEmpty = Result.getOrThrow(Transition.step(tReplace, { phase: { _tag: 'A', n: 1 } }, {}))
    expect(Object.hasOwn(rEmpty.state.phase, 'note')).toBe(false)
    expect(Object.hasOwn(rEmpty.state.phase, 'tags')).toBe(false)
    expect(Schema.is(State)(rEmpty.state)).toBe(true)

    const rFull = Result.getOrThrow(
      Transition.step(tReplace, { phase: { _tag: 'A', n: 1 } }, { note: 'ok', tags: ['a', 'b'] }),
    )
    expect((rFull.state.phase as typeof StateB.Type).note).toBe('ok')
    expect((rFull.state.phase as typeof StateB.Type).tags instanceof Set).toBe(true)

    const p = Machine.phases(State, s => s.phase)
    const tPhase = p
      .from(p.phase.A)
      .input(Input)
      .to(p.phase.B, ({ input }) => ({ with: { note: input.note } }))
    const rPhase = Result.getOrThrow(Transition.step(tPhase, { phase: { _tag: 'A', n: 1 } }, {}))
    expect(Object.hasOwn(rPhase.state.phase, 'note')).toBe(false)
    expect(Schema.is(State)(rPhase.state)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H12–H15: oneWriter completeness & precision + Machine.states optional start
// ---------------------------------------------------------------------------
describe('H12–H15: oneWriter refuses every second writer and accepts valid transitions; child optional start with undefined', () => {
  const Counter = Schema.Struct({ count: Schema.Number })
  const counterMachine = Machine.make({
    state: Counter,
    start: { count: 0 },
    transitions: {
      Inc: Transition.make({
        state: Counter,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.add(state.count, 1)],
      }),
    },
  })

  it('H12: refuses a root write leaving state B that enters state A with a non-start value for A child (while accepting start or other states)', () => {
    const StateA = Schema.TaggedStruct('A', { child: Counter })
    const StateB = Schema.TaggedStruct('B', { x: Schema.Number })
    const StateC = Schema.TaggedStruct('C', { done: Schema.Boolean })
    const UnionState = Schema.Union([StateA, StateB, StateC])

    expect(() =>
      Machine.make({
        states: Machine.states({
          A: { child: counterMachine },
          B: { x: Schema.Number },
          C: { done: Schema.Boolean },
        }),
        transitions: () => ({
          Smuggle: Transition.make({
            state: UnionState,
            input: Schema.Struct({}),
            when: ({ state }) => Eq.is(state._tag, 'B'),
            apply: ({ state }) => [Transition.set(state, { _tag: 'A', child: { count: 999 } })],
          }) as never,
        }),
      }),
    ).toThrow(/only that child's own transitions write/)

    // Entering A omitting required child is also refused
    expect(() =>
      Machine.make({
        states: Machine.states({
          A: { child: counterMachine },
          B: { x: Schema.Number },
        }),
        transitions: () => ({
          OmitChild: Transition.make({
            state: Schema.Union([StateA, StateB]),
            input: Schema.Struct({}),
            when: ({ state }) => Eq.is(state._tag, 'B'),
            apply: ({ state }) => [Transition.set(state, { _tag: 'A' } as never)],
          }) as never,
        }),
      }),
    ).toThrow(/the literal it leaves out "child"/)

    // Entering A with start or entering C from B is accepted
    expect(() =>
      Machine.make({
        states: Machine.states({
          A: { child: counterMachine },
          B: { x: Schema.Number },
          C: { done: Schema.Boolean },
        }),
        transitions: ({ state, from }) => ({
          EnterA: from(state.B).to(state.A),
          EnterC: Transition.make({
            state: UnionState,
            input: Schema.Struct({}),
            when: ({ state: s }) => Eq.is(s._tag, 'B'),
            apply: ({ state: s }) => [Transition.replace(s, StateC, { done: true })],
          }) as never,
        }),
      }),
    ).not.toThrow()
  })

  it('H13: refuses writes into 0-transition placed children across compose, states, attach, and Machine.each', () => {
    const emptyChild = Machine.make({ state: Counter, start: { count: 0 }, transitions: {} })
    const Parent = Schema.Struct({ child: Counter })

    // 1. Machine.compose with 0-transition lifted child
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          WriteInside: Transition.make({
            state: Parent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.child.count, 999)],
          }),
        },
        children: { C: Machine.lift(Path.from(Parent).child, emptyChild) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 2. Machine.states with 0-transition child
    const ActiveState = Schema.TaggedStruct('Active', { child: Counter })
    expect(() =>
      Machine.make({
        states: Machine.states({ Active: { child: emptyChild } }),
        transitions: () => ({
          Hack: Transition.make({
            state: ActiveState,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.child.count, 999)],
          }) as never,
        }),
      }),
    ).toThrow(/only that child's own transitions write/)

    // 3. Machine.attach with 0-transition child onto machine that writes its field
    const base = Machine.make({
      state: Parent,
      transitions: {
        WriteInside: Transition.make({
          state: Parent,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.child.count, 999)],
        }),
      },
    })
    expect(() =>
      Machine.attach(base, 'C', Machine.lift(Path.from(Parent).child, emptyChild)),
    ).toThrow(/only that child's own transitions write/)

    // 4. Machine.compose with 0-transition Machine.each child
    const Row = Schema.Struct({ id: Schema.String, count: Schema.Number })
    const Rows = Arr.keyed(Row, r => r.id)
    const emptyRowChild = Machine.make({ state: Row, transitions: {} })
    const ListParent = Schema.Struct({ items: Rows })
    expect(() =>
      Machine.compose({
        state: ListParent,
        transitions: {
          PatchRow: Transition.make({
            state: ListParent,
            input: Schema.Struct({ id: Schema.String }),
            apply: ({ state, input }) => [
              Transition.patch(state.items, input.id, () => ({ count: 999 })),
            ],
          }),
        },
        children: { R: Machine.each(Path.from(ListParent).items, emptyRowChild) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 5. Two distinct 0-transition children placed at the same path
    const emptyChild2 = Machine.make({ state: Counter, start: { count: 0 }, transitions: {} })
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {},
        children: {
          A: Machine.lift(Path.from(Parent).child, emptyChild),
          B: Machine.lift(Path.from(Parent).child, emptyChild2),
        },
      }),
    ).toThrow(/one part has one writer/)
  })

  it('H14: refuses null overwrite of non-nullable child/ancestor and row-replacing Machine.each appends, while accepting nullable clears and preserving appends', () => {
    const Parent = Schema.Struct({ child: Counter })
    // 1. Overwriting non-nullable child with null
    expect(() =>
      Machine.compose({
        state: Parent,
        transitions: {
          NukeChild: Transition.make({
            state: Parent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.child, null as never)],
          }),
        },
        children: { C: Machine.lift(Path.from(Parent).child, counterMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 2. Overwriting non-nullable ancestor with null or omitting required child
    const Box = Schema.Struct({ child: Counter, other: Schema.Number })
    const BoxParent = Schema.Struct({ box: Box })
    expect(() =>
      Machine.compose({
        state: BoxParent,
        transitions: {
          NukeBox: Transition.make({
            state: BoxParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.box, null as never)],
          }),
        },
        children: { C: Machine.lift(Path.from(BoxParent).box.child, counterMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    expect(() =>
      Machine.compose({
        state: BoxParent,
        transitions: {
          DropChild: Transition.make({
            state: BoxParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.box, Expr.lit({ other: 1 }) as never)],
          }),
        },
        children: { C: Machine.lift(Path.from(BoxParent).box.child, counterMachine) },
      }),
    ).toThrow(/the literal it leaves out "child"/)

    // A valid literal for another variant can still displace the placed child.
    const VariantParent = Schema.Struct({
      box: Schema.Union([
        Schema.TaggedStruct('Full', { child: Counter }),
        Schema.TaggedStruct('Empty', {}),
      ]),
    })
    expect(() =>
      Machine.compose({
        state: VariantParent,
        transitions: {
          DropChild: Transition.make({
            state: VariantParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.box, { _tag: 'Empty' })],
          }),
        },
        // @ts-expect-error JS can place a child on a path only one variant declares
        children: { C: Machine.lift(Path.from(VariantParent).box.child, counterMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Still accepts clearing nullable child and optionalKey child via ancestor Rec.make
    const OptParent = Schema.Struct({
      nullable: Schema.NullOr(Counter),
      box: Schema.NullOr(
        Schema.Struct({ child: Schema.optionalKey(Counter), other: Schema.Number }),
      ),
    })
    const OptBox = Schema.Struct({ child: Schema.optionalKey(Counter), other: Schema.Number })
    expect(() =>
      Machine.compose({
        state: OptParent,
        transitions: {
          ClearNullable: Transition.make({
            state: OptParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.nullable, null)],
          }),
          ClearBox: Transition.make({
            state: OptParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.box, null)],
          }),
          ClearOptKeyChild: Transition.make({
            state: OptParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.box, Rec.make(OptBox, { other: 1 }))],
          }),
          UpdateBoxSibling: Transition.make({
            state: OptParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.box, Rec.with(state.box, { other: 2 }))],
          }),
        },
        children: {
          N: Machine.lift(Path.from(OptParent).nullable, counterMachine),
          B: Machine.lift(Path.from(OptParent).box.child as never, counterMachine),
        },
      }),
    ).not.toThrow()

    // 3. Row-replacing appends on Machine.each
    const Row = Schema.Struct({ id: Schema.String, count: Schema.Number })
    const Rows = Arr.keyed(Row, r => r.id)
    const rowMachine = Machine.make({
      state: Row,
      transitions: {
        Inc: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.add(state.count, 1)],
        }),
      },
    })
    const ListParent = Schema.Struct({ items: Rows })
    const appendNode = (list: Node.Node, row: Node.Node) =>
      wrap(Node.Call({ op: appendOp, args: [list, row] }))
    const moveNode = (list: Node.Node, key: Node.Node, index: number) =>
      wrap(Node.Call({ op: moveOp, args: [list, key, Node.Lit({ value: index })] }))

    // 3a. arr.append(Lit([]), row)
    expect(() =>
      Machine.compose({
        state: ListParent,
        transitions: {
          OverwriteAll: Transition.make({
            state: ListParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [
              Transition.set(
                state.items,
                appendNode(
                  Node.Lit({ value: [] }),
                  Node.Lit({ value: { id: 'a', count: 999 } }),
                ) as never,
              ),
            ],
          }),
        },
        children: { Item: Machine.each(Path.from(ListParent).items, rowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 3b. arr.append(keep(state.items, ...), row)
    expect(() =>
      Machine.compose({
        state: ListParent,
        transitions: {
          ReplaceRow: Transition.make({
            state: ListParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [
              Transition.set(
                state.items,
                appendNode(
                  Path.nodeOf(Arr.keep(state.items, r => Eq.isNot(r.id, 'a'))),
                  Node.Lit({ value: { id: 'a', count: 999 } }),
                ) as never,
              ),
            ],
          }),
        },
        children: { Item: Machine.each(Path.from(ListParent).items, rowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 3c. arr.append(If(true, state.items, Lit([])), row)
    expect(() =>
      Machine.compose({
        state: ListParent,
        transitions: {
          BranchReplace: Transition.make({
            state: ListParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [
              Transition.set(
                state.items,
                appendNode(
                  Path.nodeOf(Expr.when(true, { then: state.items, else: Expr.lit([]) as never })),
                  Node.Lit({ value: { id: 'a', count: 999 } }),
                ) as never,
              ),
            ],
          }),
        },
        children: { Item: Machine.each(Path.from(ListParent).items, rowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // 3d. arr.append(arr.move(keep(state.items, ...), ...), row)
    expect(() =>
      Machine.compose({
        state: ListParent,
        transitions: {
          MoveKeepReplace: Transition.make({
            state: ListParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [
              Transition.set(
                state.items,
                appendNode(
                  Path.nodeOf(
                    moveNode(
                      Path.nodeOf(Arr.keep(state.items, r => Eq.isNot(r.id, 'a'))),
                      Node.Lit({ value: 'b' }),
                      0,
                    ),
                  ),
                  Node.Lit({ value: { id: 'a', count: 999 } }),
                ) as never,
              ),
            ],
          }),
        },
        children: { Item: Machine.each(Path.from(ListParent).items, rowMachine) },
      }),
    ).toThrow(/only that child's own transitions write/)

    // Legitimate preserving appends, chained appends, moves, removes, and clear are accepted
    expect(() =>
      Machine.compose({
        state: ListParent,
        transitions: {
          AddOne: Transition.make({
            state: ListParent,
            input: Row,
            apply: ({ state, input }) => [Transition.append(state.items, input)],
          }),
          AddTwo: Transition.make({
            state: ListParent,
            input: Schema.Struct({ a: Row, b: Row }),
            apply: ({ state, input }) => [
              Transition.set(
                state.items,
                appendNode(
                  Path.nodeOf(appendNode(Path.nodeOf(state.items), Path.nodeOf(input.a))),
                  Path.nodeOf(input.b),
                ) as never,
              ),
            ],
          }),
          MoveThenAdd: Transition.make({
            state: ListParent,
            input: Schema.Struct({ id: Schema.String, row: Row }),
            apply: ({ state, input }) => [
              Transition.set(
                state.items,
                appendNode(
                  Path.nodeOf(moveNode(Path.nodeOf(state.items), Path.nodeOf(input.id), 0)),
                  Path.nodeOf(input.row),
                ) as never,
              ),
            ],
          }),
          RemoveOne: Transition.make({
            state: ListParent,
            input: Schema.Struct({ id: Schema.String }),
            apply: ({ state, input }) => [Transition.remove(state.items, input.id)],
          }),
          ClearAll: Transition.make({
            state: ListParent,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.set(state.items, [])],
          }),
        },
        children: { Item: Machine.each(Path.from(ListParent).items, rowMachine) },
      }),
    ).not.toThrow()
  })

  it('H15: Machine.make({ states }) accepts a placed child whose Schema.optional start holds explicit undefined', () => {
    const ChildState = Schema.Struct({
      n: Schema.Number,
      opt: Schema.optional(Schema.String),
      nested: Schema.Struct({ sub: Schema.optional(Schema.Number) }),
    })
    const child = Machine.make({
      state: ChildState,
      start: { n: 0, opt: undefined, nested: { sub: undefined } },
      transitions: {},
    })
    const parent = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { c: child },
      }),
      transitions: ({ state, from }) => ({
        Start: from(state.Idle).to(state.Active),
      }),
    })
    const r = Result.getOrThrow(
      Machine.dispatch(parent, { _tag: 'Idle' }, { _tag: 'Start', input: {} }),
    )
    expect(r.state).toEqual({ _tag: 'Active', c: { n: 0, nested: {} } })
    expect(Object.hasOwn((r.state as { readonly c: object }).c, 'opt')).toBe(false)
    expect(Schema.is(parent.stateSchema as Schema.Top)(r.state)).toBe(true)
  })
})
