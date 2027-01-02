/**
 * Tests for `rec.get` core operator and `Rec.get` dual helper (W12 item 25(b)).
 */
import { Effect, Option, Result, Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Num, Opt, Path, Rec, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Language from '@doeixd/metakit/language'
import * as Sql from '@doeixd/metakit/sql'

const Pos = Schema.Struct({
  row: Schema.Int,
  col: Schema.Int,
})
type Pos = typeof Pos.Type

const Outer = Schema.Struct({
  pos: Pos,
  maybePos: Schema.NullOr(Pos),
  optPos: Schema.Option(Pos),
})
type Outer = typeof Outer.Type

const WithOptionals = Schema.Struct({
  id: Schema.Int,
  note: Schema.Option(Schema.String),
  nullable: Schema.NullOr(Schema.Int),
  label: Schema.optionalKey(Schema.String),
  score: Schema.Number,
})
type WithOptionals = typeof WithOptionals.Type

const State = Schema.Struct({
  pos: Pos,
  maybePos: Schema.NullOr(Pos),
  optPos: Schema.Option(Pos),
  outer: Outer,
  opt: WithOptionals,
  positions: Schema.Array(Pos),
  index: Schema.Int,
  step: Schema.Int,
})
type State = typeof State.Type
const $ = Path.from(State)

const sample: State = {
  pos: { row: 2, col: 5 },
  maybePos: { row: 10, col: 20 },
  optPos: Option.some({ row: 7, col: 8 }),
  outer: {
    pos: { row: 3, col: 4 },
    maybePos: { row: 11, col: 12 },
    optPos: Option.some({ row: 13, col: 14 }),
  },
  opt: {
    id: 1,
    note: Option.some('hello'),
    nullable: 99,
    label: 'tagged',
    score: -0,
  },
  positions: [
    { row: 1, col: 2 },
    { row: 6, col: 9 },
  ],
  index: 1,
  step: 3,
}

describe('Rec.get concrete evaluation', () => {
  it('reads fields from a plain struct in data-first and data-last forms', () => {
    const first = Rec.get($.pos, r => r.row)
    const last = pipe(
      $.pos,
      Rec.get(r => r.col),
    )
    expect(Result.getOrThrow(Expr.evalResult(first, sample))).toBe(2)
    expect(Result.getOrThrow(Expr.evalResult(last, sample))).toBe(5)
  })

  it('reads nested structs and propagates RecordSchemaKey for chained Rec.get', () => {
    const inner = Rec.get($.outer, r => r.pos)
    expect(Option.getOrThrow(Rec.schemaOf(inner))).toBe(Pos)
    const nestedRow = pipe(
      inner,
      Rec.get(p => p.row),
    )
    expect(Result.getOrThrow(Expr.evalResult(nestedRow, sample))).toBe(3)

    const maybeInner = pipe(
      $.outer,
      Rec.get(r => r.maybePos),
    )
    expect(Option.isSome(Rec.schemaOf(maybeInner))).toBe(true)
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          pipe(
            maybeInner,
            Rec.get(p => p.col),
          ),
          sample,
        ),
      ),
    ).toBe(12)

    const optInner = pipe(
      $.outer,
      Rec.get(r => r.optPos),
    )
    expect(Option.isSome(Rec.schemaOf(optInner))).toBe(true)
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          pipe(
            optInner,
            Rec.get(p => p.row),
          ),
          sample,
        ),
      ),
    ).toBe(13)

    // Unknown field on propagated nested struct is rejected at definition time.
    expect(() => pipe(inner, Rec.get(((p: Record<string, never>) => p['nope']) as never))).toThrow(
      /has no field "nope"/,
    )
  })

  it('unwraps Option fields (Some and None), NullOr, optionalKey, and normalizes -0', () => {
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get($.opt, r => r.note),
          sample,
        ),
      ),
    ).toBe('hello')
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get($.opt, r => r.nullable),
          sample,
        ),
      ),
    ).toBe(99)
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get($.opt, r => r.label),
          sample,
        ),
      ),
    ).toBe('tagged')

    const score = Result.getOrThrow(
      Expr.evalResult(
        Rec.get($.opt, r => r.score),
        sample,
      ),
    )
    expect(Object.is(score, 0)).toBe(true)

    const emptyOpt: State = {
      ...sample,
      opt: { id: 2, note: Option.none(), nullable: null, score: 0 },
    }
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get($.opt, r => r.note),
          emptyOpt,
        ),
      ),
    ).toBeNull()
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get($.opt, r => r.nullable),
          emptyOpt,
        ),
      ),
    ).toBeNull()
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get($.opt, r => r.label),
          emptyOpt,
        ),
      ),
    ).toBeNull()
  })

  it('returns null when the record operand is null or Option.none()', () => {
    const nullState: State = { ...sample, maybePos: null, optPos: Option.none() }
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get($.maybePos, r => r.row),
          nullState,
        ),
      ),
    ).toBeNull()
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get($.optPos, r => r.col),
          nullState,
        ),
      ),
    ).toBeNull()
  })

  it('reads fields over Rec.make and preserves refusals from sibling fields', () => {
    const built = Rec.make(Pos, { row: Num.add($.pos.row, $.step), col: 42 })
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          Rec.get(built, r => r.row),
          sample,
        ),
      ),
    ).toBe(5)
    expect(
      Result.getOrThrow(
        Expr.evalResult(
          pipe(
            built,
            Rec.get(r => r.col),
          ),
          sample,
        ),
      ),
    ).toBe(42)

    const refusing = Rec.make(Pos, { row: 1, col: Num.add(Number.MAX_SAFE_INTEGER, $.step) })
    const res = Expr.evalResult(
      Rec.get(refusing, r => r.row),
      sample,
    )
    expect(Result.isFailure(res)).toBe(true)
  })

  it('reads fields over Arr.at of records (in-range and out-of-range)', () => {
    const rowAt = pipe(
      Arr.at($.positions, $.index),
      Rec.get(r => r.row),
    )
    expect(Result.getOrThrow(Expr.evalResult(rowAt, sample))).toBe(6)
    expect(Result.getOrThrow(Expr.evalResult(rowAt, { ...sample, index: 99 }))).toBeNull()
  })

  it('handles getOp directly: own-property only, undefined/-0, null strictness, refusals, ill-typed', () => {
    // Prototype properties are never read.
    expect(Node.apply(Rec.getOp, [{ a: 1 }, 'constructor'])).toBeNull()
    expect(Node.apply(Rec.getOp, [{ a: 1 }, 'toString'])).toBeNull()
    expect(Node.apply(Rec.getOp, [{ a: 1 }, '__proto__'])).toBeNull()

    // Null-prototype plain object is accepted.
    const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, { a: 7 })
    expect(Node.apply(Rec.getOp, [nullProto, 'a'])).toBe(7)
    expect(Node.apply(Rec.getOp, [nullProto, 'missing'])).toBeNull()

    // NaN, Infinity, and NUL text (read field or unread sibling) are returned without refusing.
    expect(Number.isNaN(Node.apply(Rec.getOp, [{ x: NaN }, 'x']) as number)).toBe(true)
    expect(Node.apply(Rec.getOp, [{ x: Infinity }, 'x'])).toBe(Infinity)
    expect(Node.apply(Rec.getOp, [{ x: 'a\u0000b', y: 1 }, 'x'])).toBe('a\u0000b')
    expect(Node.apply(Rec.getOp, [{ x: 'a\u0000b', y: 1 }, 'y'])).toBe(1)

    // The operator is given a term's own value, and only a read of storage opens an Option.
    expect(Node.apply(Rec.getOp, [{ a: Option.some(3) }, 'a'])).toEqual(Option.some(3))
    expect(Object.is(Node.apply(Rec.getOp, [{ a: -0 }, 'a']), 0)).toBe(true)
    expect(Node.apply(Rec.getOp, [{ a: undefined }, 'a'])).toBeNull()

    // Strict null propagation on either operand
    expect(Node.apply(Rec.getOp, [null, 'a'])).toBeNull()
    expect(Node.apply(Rec.getOp, [{ a: 1 }, null])).toBeNull()

    // Refusal propagation on either operand
    const refusal = Node.illTyped('test', 'x', 1)
    expect(Node.apply(Rec.getOp, [refusal, 'a'])).toBe(refusal)
    expect(Node.apply(Rec.getOp, [{ a: 1 }, refusal])).toBe(refusal)

    // Non-plain-object record -> ill-typed refusal
    for (const bad of [42, 'str', true, [1, 2], new Date()]) {
      const result = Node.apply(Rec.getOp, [bad, 'a'])
      expect(Node.isRefusal(result)).toBe(true)
      if (Node.isRefusal(result)) {
        expect(result.reason).toBe('ill-typed')
        expect(result.at).toBe('rec.get')
      }
    }

    // Non-string fieldName -> ill-typed refusal
    for (const bad of [42, true, {}]) {
      const result = Node.apply(Rec.getOp, [{ a: 1 }, bad])
      expect(Node.isRefusal(result)).toBe(true)
      if (Node.isRefusal(result)) {
        expect(result.reason).toBe('ill-typed')
        expect(result.at).toBe('rec.get')
      }
    }
  })

  it('rejects undeclared field names at definition time when struct Schema is known', () => {
    expect(() => Rec.get($.pos, ((r: Record<string, never>) => r['nope']) as never)).toThrow(
      /has no field "nope"/,
    )
  })
})

describe('Rec.get readers', () => {
  it('Sql.toWhere refuses rec.get by name', () => {
    const pred = Eq.is(
      Rec.get($.pos, r => r.row),
      2,
    )
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const lowered = Sql.toWhere(pred, { dialect })
      expect(Result.isFailure(lowered)).toBe(true)
      if (Result.isFailure(lowered)) {
        expect(lowered.failure.message).toContain('rec.get')
      }
    }
  })

  it('Expr.residualize and Expr.judge handle rec.get', () => {
    const readRow = Rec.get($.pos, r => r.row)
    const folded = Path.nodeOf(Expr.residualize(readRow, { pos: { row: 2, col: 5 } }))
    expect(Node.$is('Lit')(folded) && folded.value === 2).toBe(true)

    const open = Path.nodeOf(Expr.residualize(readRow, {}))
    expect(Node.$is('Call')(open) && open.op.id === 'rec.get').toBe(true)

    const pred = Eq.is(readRow, 2)
    expect(Verdict.isTrue(Expr.judge(pred, { pos: { row: 2, col: 5 } }))).toBe(true)
    expect(Verdict.isFalse(Expr.judge(pred, { pos: { row: 9, col: 5 } }))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(pred, {}))).toBe(true)
  })

  it('Artifact round-trips rec.get and safeIntK3 does not admit rec.get', async () => {
    const expr = Eq.is(
      Rec.get($.pos, r => r.row),
      2,
    )
    const decoded = await Effect.runPromise(
      Artifact.encodeExpr(expr).pipe(
        Effect.flatMap(wire =>
          Artifact.decodeExpr(wire, { env: State.fields, result: Schema.Boolean }),
        ),
      ),
    )
    expect(Result.getOrThrow(Expr.evalResult(decoded, sample))).toBe(true)
    expect(
      Result.getOrThrow(Expr.evalResult(decoded, { ...sample, pos: { row: 9, col: 5 } })),
    ).toBe(false)

    const report = Language.readiness(expr, Language.safeIntK3)
    expect(report.supported).toBe(false)
    expect(report.requiredCoreOps).toContain('rec.get')
    expect(report.unsupportedNodes.some(u => u.detail.includes('rec.get'))).toBe(true)
  })

  it('Conformance.checkOpSoundness passes for rec.get', () => {
    const report = Conformance.checkOpSoundness(Rec.getOp)
    expect(report.ok).toBe(true)
    expect(report.failures).toEqual([])
    expect(report.checked).toBeGreaterThan(0)
  })

  it('Tier 3 Abstract.checkGoal does not falsely prove Eq.is reflexivity over Rec.get of String (NUL) or Number (NaN)', () => {
    const S = Schema.Struct({
      rec: Schema.Struct({
        name: Schema.String,
        score: Schema.Number,
      }),
    })
    const NoInput = Schema.Struct({})
    const env = Path.forEnv({ state: S, next: S })

    const nameStep = Transition.make({
      state: S,
      input: NoInput,
      when: ({ state }) => Opt.isSome(Rec.get(state.rec, r => r.name)),
      apply: () => [],
    })
    const nameGoal = Eq.is(
      Rec.get(env.state.rec, r => r.name),
      Rec.get(env.state.rec, r => r.name),
    )
    expect(Verdict.isUnknown(Abstract.checkGoal(S, nameStep, { goal: nameGoal }))).toBe(true)

    const scoreStep = Transition.make({
      state: S,
      input: NoInput,
      when: ({ state }) => Opt.isSome(Rec.get(state.rec, r => r.score)),
      apply: () => [],
    })
    const scoreGoal = Eq.is(
      Rec.get(env.state.rec, r => r.score),
      Rec.get(env.state.rec, r => r.score),
    )
    expect(Verdict.isUnknown(Abstract.checkGoal(S, scoreStep, { goal: scoreGoal }))).toBe(true)
  })
})
