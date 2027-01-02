// @vitest-environment node
import { BigDecimal, DateTime, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import { inOp } from '../src/ops/eq.js'

describe('Compile & lowered runtime soundness review (H1–H8, M1–M2)', () => {
  describe('H1: bool.and / bool.or validate all operands before short-circuiting on deciding boolean', () => {
    const p = Path.from(Schema.Struct({ x: Schema.Any }))
    const eAnd = Bool.and(false, p.x as unknown as Expr.Expr<{ readonly x: unknown }, boolean>)
    const eOr = Bool.or(true, p.x as unknown as Expr.Expr<{ readonly x: unknown }, boolean>)
    const cAnd = Compile.expr(eAnd)
    const cOr = Compile.expr(eOr)

    it.each([42, 'bad', 0, {}])(
      'bool.and(false, %p) refuses ill-typed matching Expr.evalResult',
      bad => {
        const ref = Expr.evalResult(eAnd, { x: bad })
        const comp = cAnd({ x: bad })
        expect(Result.isFailure(ref)).toBe(true)
        expect(comp.ok).toBe(false)
        if (Result.isFailure(ref) && !comp.ok) {
          expect(comp.refusal.reason).toBe(ref.failure.reason)
          expect(comp.refusal.at).toBe(ref.failure.at)
        }
      },
    )

    it.each(['bad', 42, 0, []])(
      'bool.or(true, %p) refuses ill-typed matching Expr.evalResult',
      bad => {
        const ref = Expr.evalResult(eOr, { x: bad })
        const comp = cOr({ x: bad })
        expect(Result.isFailure(ref)).toBe(true)
        expect(comp.ok).toBe(false)
        if (Result.isFailure(ref) && !comp.ok) {
          expect(comp.refusal.reason).toBe(ref.failure.reason)
          expect(comp.refusal.at).toBe(ref.failure.at)
        }
      },
    )

    it('still short-circuits with null operands', () => {
      expect(cAnd({ x: null })).toEqual({ ok: true, value: false })
      expect(cOr({ x: null })).toEqual({ ok: true, value: true })
    })
  })

  describe('H2: eq.in refusal ordering and sparse-array holes', () => {
    const p = Path.from(Schema.Struct({ a: Schema.Any, b: Schema.Any }))
    const eIn = Eq.in(
      p.a as unknown as Expr.Expr<{ readonly a: unknown; readonly b: unknown }, unknown>,
      p.b as unknown as ReadonlyArray<unknown>,
    )
    const cIn = Compile.expr(eIn)

    it.each([
      { label: 'NaN needle before non-array haystack', a: NaN, b: null, reason: 'non-finite' },
      { label: 'NUL needle before non-array haystack', a: 'a\0b', b: 42, reason: 'unportable' },
      { label: 'valid needle with non-array haystack', a: 1, b: 42, reason: 'ill-typed' },
    ])('$label matches Expr.evalResult', ({ a, b, reason }) => {
      const ref = Expr.evalResult(eIn, { a, b })
      const comp = cIn({ a, b })
      expect(Result.isFailure(ref)).toBe(true)
      expect(comp.ok).toBe(false)
      if (Result.isFailure(ref) && !comp.ok) {
        expect(ref.failure.reason).toBe(reason)
        expect(comp.refusal.reason).toBe(ref.failure.reason)
        expect(comp.refusal.at).toBe(ref.failure.at)
      }
    })

    // Handed to the operator itself, past the read that refuses it, a hole is a null in both kernels.
    it.each([null, 1, 2])('finds %s in a list with a hole as evaluation does', needle => {
      const sparse: Array<unknown> = []
      sparse.length = 1
      sparse.push(1)
      expect(Lowered.isIn(needle, sparse)).toBe(needle !== 2)
      expect(inOp.evaluate([needle, sparse])).toBe(needle !== 2)
    })

    // A sparse array is refused where it is read, by both, as the literal domain refuses one.
    it('refuses a sparse array, matching Expr.evalResult', () => {
      const sparse: Array<unknown> = []
      sparse.length = 1
      sparse.push(1)

      for (const a of [null, 2]) {
        const reference = Expr.evalResult(eIn, { a, b: sparse })
        const compiled = cIn({ a, b: sparse })
        expect(Result.isFailure(reference) ? reference.failure.reason : 'answered').toBe(
          'unsupported',
        )
        expect(compiled.ok ? 'answered' : compiled.refusal.reason).toBe('unsupported')
      }
    })
  })

  describe('H3: plainOption distinguishes None from Some(null)', () => {
    const State = Schema.Struct({ opt: Schema.Option(Schema.Number), n: Schema.Number })
    const Input = Schema.Struct({ n: Schema.Number })
    const t = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    const compiled = Compile.transition(t)

    it('rejects { _tag: "Some", value: null } for Schema.Option(Schema.Number) at [Field("opt")]', () => {
      const ref = Transition.step(
        t,
        { opt: Option.some(null as unknown as number), n: 0 },
        { n: 1 },
      )
      const comp = compiled(
        { opt: { _tag: 'Some', value: null } as unknown as { _tag: 'None' }, n: 0 },
        { n: 1 },
      )
      expect(Result.isFailure(ref)).toBe(true)
      expect(comp.ok).toBe(false)
      if (!comp.ok) {
        // The start is refused as the caller's, before the write (row 291).
        expect(comp.why).toEqual({ _tag: 'State', at: [{ _tag: 'Field', name: 'opt' }] })
      }
    })

    it('matches Machine.dispatch on { _tag: "Some", value: null }', () => {
      const m = Machine.make({ state: State, transitions: { set: t } })
      const cm = Compile.machine(m)
      const ref = Machine.dispatch(
        m,
        { opt: Option.some(null as unknown as number), n: 0 },
        { _tag: 'set', input: { n: 1 } },
      )
      const comp = cm(
        { opt: { _tag: 'Some', value: null } as unknown as { _tag: 'None' }, n: 0 },
        { _tag: 'set', input: { n: 1 } },
      )
      expect(Result.isFailure(ref)).toBe(true)
      expect(comp.ok).toBe(false)
      if (!comp.ok) {
        expect(comp.why._tag).toBe('State')
      }
    })

    it('still accepts { _tag: "None" } and accepts Some(null) when inner schema allows null', () => {
      const okNone = compiled({ opt: { _tag: 'None' }, n: 0 }, { n: 1 })
      expect(okNone).toEqual({
        ok: true,
        state: { opt: { _tag: 'None' }, n: 1 },
        emitted: [],
        writes: [['n']],
      })

      const NullableState = Schema.Struct({
        opt: Schema.Option(Schema.NullOr(Schema.Number)),
        n: Schema.Number,
      })
      const tNull = Transition.make({
        state: NullableState,
        input: Input,
        apply: ({ state, input }) => [Transition.set(state.n, input.n)],
      })
      const cNull = Compile.transition(tNull)
      const okSomeNull = cNull({ opt: { _tag: 'Some', value: null }, n: 0 }, { n: 1 })
      expect(okSomeNull).toEqual({
        ok: true,
        state: { opt: { _tag: 'Some', value: null }, n: 1 },
        emitted: [],
        writes: [['n']],
      })
    })
  })

  describe('H4: Set canonicalization on reads and Set/KeyedTable recursion in holdsNul/equalityRefusal', () => {
    it('canonicalizes Sets.of reads to sorted arrays matching Transition.step', () => {
      const S = Schema.Struct({ tags: Sets.of(Schema.String), ok: Schema.Boolean })
      const t = Transition.make({
        state: S,
        input: Schema.Struct({ dummy: Schema.Number }),
        apply: ({ state }) => [
          Transition.set(
            state.ok,
            Eq.is(
              state.tags as unknown as Expr.Expr<unknown, ReadonlyArray<string>>,
              ['a', 'b'] as ReadonlyArray<string>,
            ),
          ),
        ],
      })
      const compiled = Compile.transition(t)
      const st = { tags: new Set(['b', 'a']), ok: false }
      const ref = Transition.step(t, st, { dummy: 1 })
      const comp = compiled(st as unknown as Compile.Held<typeof S.Type>, { dummy: 1 })
      expect(Result.isSuccess(ref) && ref.success.state.ok).toBe(true)
      expect(comp.ok && comp.state.ok).toBe(true)

      const p = Path.from(S)
      const readTags = Compile.expr(p.tags)
      expect(readTags(st as unknown as Compile.Held<typeof S.Type>)).toEqual({
        ok: true,
        value: ['a', 'b'],
      })
    })

    it('screens Set contents for NUL and NaN in Eq.is matching Transition.step', () => {
      const t = Transition.make({
        state: Schema.Struct({ ok: Schema.Boolean }),
        input: Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown }),
        apply: ({ state, input }) => [Transition.set(state.ok, Eq.is(input.a, input.b))],
      })
      const compiled = Compile.transition(t)

      const refNul = Transition.step(
        t,
        { ok: false },
        { a: new Set(['a\0b']), b: new Set(['a\0b']) },
      )
      const compNul = compiled({ ok: false }, { a: new Set(['a\0b']), b: new Set(['a\0b']) })
      expect(Result.isFailure(refNul)).toBe(true)
      expect(compNul.ok).toBe(false)
      if (!compNul.ok && compNul.why._tag === 'Evaluation') {
        expect(compNul.why.refusal.reason).toBe('unportable')
      }

      const refNaN = Transition.step(t, { ok: false }, { a: new Set([NaN]), b: new Set([NaN]) })
      const compNaN = compiled({ ok: false }, { a: new Set([NaN]), b: new Set([NaN]) })
      expect(Result.isFailure(refNaN)).toBe(true)
      expect(compNaN.ok).toBe(false)
      if (!compNaN.ok && compNaN.why._tag === 'Evaluation') {
        expect(compNaN.why.refusal.reason).toBe('non-finite')
      }
    })

    it('screens KeyedTable rows for NUL and NaN in holdsNul and equalityRefusal', () => {
      const p = Path.from(Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown }))
      const eEq = Eq.is(p.a, p.b)
      const cEq = Compile.expr(eEq)

      const nulTable = Lowered.keyed('id', [{ id: 'a', v: 'x\0y' }])
      const nanTable = Lowered.keyed('id', [{ id: 'a', v: NaN }])

      const compNul = cEq({ a: nulTable, b: nulTable })
      expect(compNul.ok).toBe(false)
      if (!compNul.ok) expect(compNul.refusal.reason).toBe('unportable')

      const compNaN = cEq({ a: nanTable, b: nanTable })
      expect(compNaN.ok).toBe(false)
      if (!compNaN.ok) expect(compNaN.refusal.reason).toBe('non-finite')

      expect(Lowered.nulRefusal('match', nulTable)?.reason).toBe('unportable')
      expect(Lowered.nulRefusal('match', new Set(['x\0y']))?.reason).toBe('unportable')
    })
  })

  describe('H5: loweredBase.same matches Equal.equals on Date, BigDecimal, DateTime, and RegExp', () => {
    const t = Transition.make({
      state: Schema.Struct({ ok: Schema.Boolean }),
      input: Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown }),
      apply: ({ state, input }) => [Transition.set(state.ok, Eq.is(input.a, input.b))],
    })
    const compiled = Compile.transition(t)

    it('compares Date by timestamp in Transition.step and Compile.transition', () => {
      const refEq = Transition.step(t, { ok: false }, { a: new Date(1000), b: new Date(1000) })
      const compEq = compiled({ ok: false }, { a: new Date(1000), b: new Date(1000) })
      expect(Result.isSuccess(refEq) && refEq.success.state.ok).toBe(true)
      expect(compEq.ok && compEq.state.ok).toBe(true)

      const refNeq = Transition.step(t, { ok: true }, { a: new Date(1000), b: new Date(2000) })
      const compNeq = compiled({ ok: true }, { a: new Date(1000), b: new Date(2000) })
      expect(Result.isSuccess(refNeq) && refNeq.success.state.ok).toBe(false)
      expect(compNeq.ok && compNeq.state.ok).toBe(false)
    })

    it('compares BigDecimal, DateTime, and RegExp matching Expr.evalResult', () => {
      const p = Path.from(Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown }))
      const e = Eq.is(p.a, p.b)
      const c = Compile.expr(e)

      const pairs: ReadonlyArray<readonly [unknown, unknown, boolean]> = [
        [BigDecimal.make(10n, 1), BigDecimal.make(10n, 1), true],
        [BigDecimal.make(10n, 1), BigDecimal.make(100n, 2), true],
        [BigDecimal.make(10n, 1), BigDecimal.make(20n, 1), false],
        [Option.getOrThrow(DateTime.make(1000)), Option.getOrThrow(DateTime.make(1000)), true],
        [Option.getOrThrow(DateTime.make(1000)), Option.getOrThrow(DateTime.make(2000)), false],
        [/abc/gi, /abc/gi, true],
        [/abc/gi, /abc/g, false],
      ]

      for (const [a, b, expected] of pairs) {
        const ref = Expr.evalResult(e, { a, b })
        const comp = c({ a, b })
        expect(Result.isSuccess(ref) && ref.success).toBe(expected)
        expect(comp).toEqual({ ok: true, value: expected })
      }
    })
  })

  describe('H6: indexed path reads into a KeyedTable', () => {
    const Row = Schema.Struct({ id: Schema.String, n: Schema.Number })
    const Items = Arr.keyed(Row, r => r.id)
    const p = Path.from(Schema.Struct({ items: Items }))
    const rows = [
      { id: 'a', n: 10 },
      { id: 'b', n: 20 },
    ]
    const refEnv = { items: Keyed.make(Items, rows) }
    const compEnv = { items: Lowered.keyed('id', rows) }

    it('reads ordinal rows and returns null for out-of-bounds or non-index segments', () => {
      const e0 = (
        p.items as unknown as ReadonlyArray<{ readonly n: Expr.Expr<unknown, number> }>
      )[0]!.n
      const e1 = (
        p.items as unknown as ReadonlyArray<{ readonly n: Expr.Expr<unknown, number> }>
      )[1]!.n
      const e2 = (
        p.items as unknown as ReadonlyArray<{ readonly n: Expr.Expr<unknown, number> }>
      )[2]!.n

      expect(Result.getOrThrow(Expr.evalResult(e0, refEnv))).toBe(10)
      expect(Compile.expr(e0)(compEnv)).toEqual({ ok: true, value: 10 })

      expect(Result.getOrThrow(Expr.evalResult(e1, refEnv))).toBe(20)
      expect(Compile.expr(e1)(compEnv)).toEqual({ ok: true, value: 20 })

      expect(Result.getOrThrow(Expr.evalResult(e2, refEnv))).toBe(null)
      expect(Compile.expr(e2)(compEnv)).toEqual({ ok: true, value: null })

      expect(Lowered.at(compEnv.items, '-1')).toBe(null)
      expect(Lowered.at(compEnv.items, 'foo')).toBe(null)
    })
  })

  describe('H7 & M2: Compile.migration supplied coercion, non-boolean when guards, and State on invalid from', () => {
    const From = Schema.Struct({ x: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)) })
    const To = Schema.Struct({ y: Schema.Number })

    it('H7a: does not coerce null/undefined supplied to {}', () => {
      const m = Migration.make({
        from: From,
        to: To,
        supplied: { bonus: Schema.optionalKey(Schema.Number) },
        transform: ({ from, supplied }) =>
          Rec.make(To, { y: Num.add(from.x, Opt.getOrElse(supplied.bonus, 0)) }),
      })
      const compiled = Compile.migration(m)

      for (const bad of [null, undefined]) {
        const ref = Migration.run(m, { x: 1 }, bad as unknown as { readonly bonus: number })
        const comp = compiled({ x: 1 }, bad as unknown as { readonly bonus: number })
        expect(Result.isFailure(ref)).toBe(true)
        expect(comp).toEqual({ ok: false, why: { _tag: 'Supplied' } })
      }

      const okRef = Migration.run(m, { x: 1 }, {} as unknown as { readonly bonus: number })
      const okComp = compiled({ x: 1 }, {} as unknown as { readonly bonus: number })
      expect(Result.isSuccess(okRef) && okRef.success).toEqual({ y: 1 })
      expect(okComp).toEqual({ ok: true, value: { y: 1 } })
    })

    it('H7b: returns Guard({ answer: false }) on non-boolean when guard matching Migration.run', () => {
      const m = Migration.make({
        from: From,
        to: To,
        when: ({ from }) => from.x as unknown as Expr.Expr<unknown, boolean>,
        transform: ({ from }) => Rec.make(To, { y: from.x }),
      })
      const compiled = Compile.migration(m)

      const ref = Migration.run(m, { x: 42 })
      const comp = compiled({ x: 42 })
      expect(Result.isFailure(ref)).toBe(true)
      if (Result.isFailure(ref)) {
        expect(ref.failure.why._tag).toBe('Guard')
      }
      expect(comp).toEqual({ ok: false, why: { _tag: 'Guard', answer: false } })
    })

    it('M2: reports State with at on invalid from matching Migration.run', () => {
      const m = Migration.make({
        from: From,
        to: To,
        transform: ({ from }) => Rec.make(To, { y: from.x }),
      })
      const compiled = Compile.migration(m)

      const ref = Migration.run(m, { x: -5 })
      const comp = compiled({ x: -5 })
      expect(Result.isFailure(ref)).toBe(true)
      if (Result.isFailure(ref)) {
        expect(ref.failure.why._tag).toBe('State')
      }
      expect(comp).toEqual({
        ok: false,
        why: { _tag: 'State', at: [{ _tag: 'Field', name: 'x' }] },
      })
    })
  })

  describe('H8 & M1: Option union with Unknown/Any refused, exact keys on plain Option', () => {
    it('H8: refuses Union([Option(T), Unknown]) and Union([Option(T), Any])', () => {
      for (const other of [Schema.Unknown, Schema.Any]) {
        const S = Schema.Struct({
          v: Schema.Union([Schema.Option(Schema.Number), other]),
          out: Schema.Unknown,
        })
        const reason = /union mixing Option with Unknown or Any/
        expect(() => Path.forSchema(S).v).toThrow(reason)
        const raw = Path.of<{ state: typeof S.Type }>()
        const t = Transition.make({
          state: S,
          input: Schema.Struct({ dummy: Schema.Number }),
          apply: ({ state }) => [Transition.set(state.out, raw.state.v)],
        })
        expect(() => Compile.transition(t)).toThrow(reason)
      }
    })

    it('M1: rejects extra properties and inherited _tag on plain Option in both input and state', () => {
      const S = Schema.Struct({ opt: Schema.Option(Schema.Number), n: Schema.Number })
      const I = Schema.Struct({ opt: Schema.Option(Schema.Number), n: Schema.Number })
      const tWriteOpt = Transition.make({
        state: S,
        input: I,
        apply: ({ state, input }) => [Transition.set(state.opt, input.opt)],
      })
      const tWriteN = Transition.make({
        state: S,
        input: I,
        apply: ({ state, input }) => [Transition.set(state.n, input.n)],
      })
      const compiledOpt = Compile.transition(tWriteOpt)
      const compiledN = Compile.transition(tWriteN)

      const badOptions: ReadonlyArray<unknown> = [
        { _tag: 'None', extra: 1 },
        { _tag: 'Some', value: 5, extra: 1 },
      ]

      for (const bad of badOptions) {
        // Rejected in input (admits)
        const badIn = compiledOpt(
          { opt: { _tag: 'None' }, n: 0 },
          { opt: bad as { _tag: 'None' }, n: 1 },
        )
        expect(badIn.ok).toBe(false)
        if (!badIn.ok) expect(badIn.why._tag).toBe('Input')

        // Rejected in state (plainOption / written) when another field changes
        const badState = compiledN(
          { opt: bad as { _tag: 'None' }, n: 0 },
          { opt: { _tag: 'Some', value: 1 }, n: 1 },
        )
        expect(badState.ok).toBe(false)
        if (!badState.ok) expect(badState.why._tag).toBe('State')
      }

      // Inherited _tag is also rejected in both input and state
      const inherited = Object.create({ _tag: 'None' }) as { _tag: 'None' }
      expect(compiledOpt({ opt: { _tag: 'None' }, n: 0 }, { opt: inherited, n: 1 }).ok).toBe(false)
      expect(
        compiledN({ opt: inherited, n: 0 }, { opt: { _tag: 'Some', value: 1 }, n: 1 }).ok,
      ).toBe(false)

      // Valid exact-key options still pass
      const ok = compiledOpt(
        { opt: { _tag: 'None' }, n: 0 },
        { opt: { _tag: 'Some', value: 7 }, n: 1 },
      )
      // Run in this process it builds the Effect `Option` `Transition.step` builds.
      expect(ok).toStrictEqual({
        ok: true,
        state: { opt: Option.some(7), n: 0 },
        emitted: [],
        writes: [['opt']],
      })
    })
  })
})
