/**
 * Rule 19 for `docs/semantics.md` §1 (the sentences `semantics-claims.test.ts`
 * leaves: the verdict, writing absence, writing under a union), §2 (the reader
 * matrix) and §3 (the versioning policy): one case per sentence that claims
 * something, named by the sentence. `pnpm mutate packages/metakit/test/semantics-claims-sections.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Exit, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
  Verdict,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Build from '@doeixd/metakit/build'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

const refusedBoolean = Ord.lt(Number.NaN, 0)
const refusedNumber = Num.add(Number.MAX_SAFE_INTEGER, 1)

describe('§1 the verdict', () => {
  const { n } = Path.forEnv({ n: Schema.NullOr(Schema.Int) })
  const positive = Ord.gt(n, 0)

  it('a reader that does not run a term answers a predicate with a Verdict, which says whether it holds, not what it evaluates to', () => {
    const verdict = Expr.judge(positive, { n: 3 })
    expect(Verdict.isTrue(verdict)).toBe(true)
    expect(verdict).not.toBe(true)
  })

  it('True where it holds in every environment asked about', () => {
    expect(Verdict.isTrue(Expr.judge(Ord.gt(Num.add(1, 1), 1), {}))).toBe(true)
    expect(Verdict.isTrue(Expr.judge(positive, { n: 3 }))).toBe(true)
  })

  it('False where the reader knows one where it is false', () => {
    expect(Verdict.isFalse(Expr.judge(positive, { n: -3 }))).toBe(true)
  })

  it('False where the reader knows one where it is null', () => {
    expect(Verdict.isFalse(Expr.judge(positive, { n: null }))).toBe(true)
  })

  it('False where the reader knows one where it is refused, and Expr.judge carries the refusal as the False witness', () => {
    const verdict = Expr.judge(refusedBoolean, {})
    expect(Verdict.isFalse(verdict)).toBe(true)
    expect(Verdict.isFalse(verdict) && verdict.witness).toEqual(
      Option.some(expect.objectContaining({ reason: 'non-finite', at: 'ord.lt' })),
    )
  })

  it('Unknown only where it cannot tell', () => {
    expect(Verdict.isUnknown(Expr.judge(positive, {}))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(positive, { n: 3 }))).toBe(false)
  })
})

describe('§1 writing absence', () => {
  const State = Schema.Struct({
    id: Schema.Int,
    note: Schema.optionalKey(Schema.NullOr(Schema.String)),
    extra: Schema.optionalKey(Schema.Int),
    items: Schema.Array(Schema.Struct({ k: Schema.Int, tag: Schema.optionalKey(Schema.String) })),
  })
  const NoInput = Schema.Struct({})

  it('a step that writes null onto a key the state does not hold leaves the key out, since it reads as null already (Transition.set)', () => {
    const clear = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.note, null)],
    })
    const next = Result.getOrThrow(Transition.run(clear, { id: 1, items: [] }, {}))
    expect('note' in next).toBe(false)
    expect(next).toEqual({ id: 1, items: [] })
  })

  it('a step that writes null onto a key the state does not hold leaves the key out (a list patch)', () => {
    const patch = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state }) => [
        Transition.patchWhere(
          state.items,
          item => Ord.gt(item.k, 0),
          () => ({ tag: null }),
        ),
      ],
    })
    const next = Result.getOrThrow(Transition.run(patch, { id: 1, items: [{ k: 1 }] }, {}))
    expect('tag' in next.items[0]!).toBe(false)
  })

  it('a Transition.opaque body that leaves out a key it declares written deletes that key; it is not written as null', () => {
    const Held = Schema.Struct({ a: Schema.Int, b: Schema.optionalKey(Schema.Int) })
    const drop = Transition.opaque({
      name: 'Drop',
      state: Held,
      input: NoInput,
      reads: () => [],
      writes: ({ state }) => [state.a, state.b],
      run: () => ({ a: 1 }),
    })
    const next = Result.getOrThrow(Transition.run(drop, { a: 0, b: 5 }, {}))
    expect('b' in next).toBe(false)
    expect(next).toEqual({ a: 1 })
  })
})

describe('§1 writing under a union', () => {
  const Letters = Schema.Literals(['a', 'b'])
  const Dialog = Schema.Struct({
    id: Schema.Int,
    saved: Letters,
    phase: Schema.Union([
      Schema.TaggedStruct('Closed', {}),
      Schema.TaggedStruct('Editing', { draft: Letters }),
      Schema.TaggedStruct('Confirming', { draft: Letters }),
    ]),
  })
  type Dialog = typeof Dialog.Type
  const Editing = Dialog.fields.phase.members[1]
  const Input = Schema.Struct({ value: Letters })
  const closed: Dialog = { id: 1, saved: 'a', phase: { _tag: 'Closed' } }
  const editing: Dialog = { id: 1, saved: 'a', phase: { _tag: 'Editing', draft: 'a' } }

  // The typed accessor cannot name `draft` (below); data from the wire can, which a Proxy read gives.
  const draftOf = (phase: object) => Reflect.get(phase, 'draft')
  const writeDraft = Transition.make({
    state: Dialog,
    input: Input,
    apply: ({ state, input }) => [Transition.set(draftOf(state.phase), input.value)],
  })
  const reason = (outcome: Result.Result<unknown, Transition.Refused>) =>
    Result.isFailure(outcome) ? outcome.failure : undefined

  it('a write to a field that only some members declare goes only where the member the state holds declares it', () => {
    expect(Result.getOrThrow(Transition.run(writeDraft, editing, { value: 'b' })).phase).toEqual({
      _tag: 'Editing',
      draft: 'b',
    })
    expect(Result.isFailure(Transition.run(writeDraft, closed, { value: 'b' }))).toBe(true)
  })

  it('phase.draft written on { _tag: Closed } refuses the step (Unwritable, naming the field, the variants that declare it and the variant held)', () => {
    const failure = reason(Transition.run(writeDraft, closed, { value: 'b' }))
    expect(failure?.why._tag).toBe('Unwritable')
    expect(failure?.reason).toContain('"phase.draft"')
    expect(failure?.reason).toContain('"Editing", "Confirming"')
    expect(failure?.reason).toContain('"Closed"')
  })

  it('the member held is told by its tag: a field every member declares as a literal of its own', () => {
    const Kinds = Schema.Struct({
      v: Schema.Union([
        Schema.Struct({ kind: Schema.Literal('x'), p: Schema.Int }),
        Schema.Struct({ kind: Schema.Literal('y') }),
      ]),
    })
    const writeP = Transition.make({
      state: Kinds,
      input: NoInputOf(),
      apply: ({ state }) => [Transition.set(Reflect.get(state.v, 'p'), 1)],
    })
    expect(Result.isSuccess(Transition.run(writeP, { v: { kind: 'x', p: 0 } }, {}))).toBe(true)
    expect(Result.isFailure(Transition.run(writeP, { v: { kind: 'y' } }, {}))).toBe(true)
  })

  it('where no such field tells the members apart, the write refuses whatever the state holds', () => {
    const Plain = Schema.Struct({
      v: Schema.Union([Schema.Struct({ p: Schema.Int }), Schema.Struct({ q: Schema.Int })]),
    })
    const writeP = Transition.make({
      state: Plain,
      input: NoInputOf(),
      apply: ({ state }) => [Transition.set(Reflect.get(state.v, 'p'), 1)],
    })
    expect(Result.isFailure(Transition.run(writeP, { v: { p: 0 } }, {}))).toBe(true)
    expect(Result.isFailure(Transition.run(writeP, { v: { q: 0 } }, {}))).toBe(true)
  })

  it('the member is the one held before the step, so a tag written in the same step does not admit a field of the new variant', () => {
    const both = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state, input }) => [
        Transition.set(state.phase._tag, 'Editing'),
        Transition.set(draftOf(state.phase), input.value),
      ],
    })
    expect(Result.isFailure(Transition.run(both, closed, { value: 'b' }))).toBe(true)
  })

  it('changing the variant is a write of the whole union, Transition.replace, which builds the variant from the member Schema and leaves none of the old fields', () => {
    const open = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state }) => [Transition.replace(state.phase, Editing, { draft: state.saved })],
    })
    const next = Result.getOrThrow(Transition.run(open, closed, { value: 'b' }))
    expect(next.phase).toEqual({ _tag: 'Editing', draft: 'a' })
    const confirming: Dialog = { ...editing, phase: { _tag: 'Confirming', draft: 'b' } }
    expect(Result.getOrThrow(Transition.run(open, confirming, { value: 'b' })).phase).toEqual({
      _tag: 'Editing',
      draft: 'a',
    })
    const close = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state }) => [Transition.replace(state.phase, Dialog.fields.phase.members[0], {})],
    })
    expect(Result.getOrThrow(Transition.run(close, editing, { value: 'b' })).phase).toEqual({
      _tag: 'Closed',
    })
  })

  it('a write of the tag alone goes only where it writes the tag held: phase._tag := Editing on Closed refuses (Unwritable, naming the union and both tags)', () => {
    const toEditing = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state }) => [Transition.set(state.phase._tag, 'Editing')],
    })
    const failure = reason(Transition.run(toEditing, closed, { value: 'a' }))
    expect(failure?.why._tag).toBe('Unwritable')
    expect(failure?.reason).toContain('"phase"')
    expect(failure?.reason).toContain('"Closed"')
    expect(failure?.reason).toContain('"Editing"')
    expect(Result.isSuccess(Transition.run(toEditing, editing, { value: 'a' }))).toBe(true)
  })

  it('phase._tag := Closed on { _tag: Editing, draft } refuses too, since it would leave a draft that Closed does not declare', () => {
    const toClosed = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state }) => [Transition.set(state.phase._tag, 'Closed')],
    })
    expect(Result.isFailure(Transition.run(toClosed, editing, { value: 'a' }))).toBe(true)
  })

  it('neither clears or fills a field: the step writes what it is given', () => {
    const toEditing = Transition.make({
      state: Dialog,
      input: Input,
      apply: ({ state }) => [Transition.set(state.phase._tag, 'Editing')],
    })
    const next = Result.getOrThrow(Transition.run(toEditing, editing, { value: 'a' }))
    expect(next.phase).toEqual({ _tag: 'Editing', draft: 'a' })
  })

  it('the typed accessor cannot name such a field (state.phase.draft is a type error), but data from the wire can', () => {
    Transition.make({
      state: Dialog,
      input: Input,
      // @ts-expect-error `draft` is declared by only some members of the union
      apply: ({ state }) => [Transition.set(state.phase.draft, 'a')],
    })
    expect(Result.isFailure(Transition.run(writeDraft, closed, { value: 'a' }))).toBe(true)
  })

  it('Sql.toUpdate leaves a row whose tag column names another variant as it was', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE "t" ("id" INTEGER, "saved" TEXT, "phase__tag" TEXT, "phase_draft" TEXT);
      INSERT INTO "t" VALUES (1, 'a', 'Closed', NULL), (2, 'a', 'Editing', 'a')`)
    const given: typeof Input.Type = { value: 'b' }
    const update = Result.getOrThrow(Sql.toUpdate('t', writeDraft, given, { dialect: 'sqlite' }))
    db.prepare(update.text).run(...params(update.params))
    expect(db.prepare(`SELECT "id", "phase_draft" AS d FROM "t" ORDER BY "id"`).all()).toEqual([
      { id: 1, d: null },
      { id: 2, d: 'b' },
    ])
    db.close()
  })

  it('Prove.transition takes the refusal as no counterexample', async () => {
    const verdict = await Effect.runPromise(
      Prove.transition(Dialog, writeDraft, { timeoutMs: 10_000 }),
    )
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  it('a guard on the tag compares a text field, which SQL lowers and the prover reads', async () => {
    const guarded = Transition.make({
      state: Dialog,
      input: Input,
      when: ({ state }) => Eq.is(state.phase._tag, 'Editing'),
      apply: ({ state, input }) => [Transition.set(draftOf(state.phase), input.value)],
    })
    const { phase } = Path.forSchema(Dialog)
    for (const dialect of ['postgres', 'sqlite'] as const) {
      expect(
        Result.isSuccess(
          Sql.toWhere(Eq.is(phase._tag, 'Editing'), { dialect, rowPrefix: Path.root() }),
        ),
      ).toBe(true)
    }
    expect(Verdict.isTrue(await Effect.runPromise(Prove.transition(Dialog, guarded)))).toBe(true)
  })
})

function NoInputOf() {
  return Schema.Struct({})
}

// §2: the reader matrix.

const Row = Schema.Struct({
  id: Schema.String,
  a: Schema.NullOr(Schema.Int),
  b: Schema.NullOr(Schema.Int),
  s: Schema.NullOr(Schema.String),
})
type Row = typeof Row.Type
const rows: ReadonlyArray<Row> = [
  { id: 'r1', a: 1, b: 2, s: 'x' },
  { id: 'r2', a: 5, b: 2, s: 'y' },
  { id: 'r3', a: null, b: 2, s: null },
  { id: 'r4', a: 2, b: 2, s: 'x' },
]
const { row } = Path.forEnv({ row: Row })
const scalar = Bool.and(Ord.lt(row.a, row.b), Eq.is(row.s, 'x'))

const params = (values: ReadonlyArray<unknown>): Array<SQLInputValue> =>
  values.map(value => {
    if (value === null || typeof value === 'number' || typeof value === 'string') return value
    throw new Error(`unexpected param ${String(value)}`)
  })

describe('§2 the reader matrix', () => {
  let pg: PGlite
  let sqlite: DatabaseSync
  beforeAll(async () => {
    pg = new PGlite()
    await pg.exec(`CREATE TABLE t (id TEXT, a BIGINT, b BIGINT, s TEXT)`)
    sqlite = new DatabaseSync(':memory:')
    sqlite.exec(`CREATE TABLE "t" ("id" TEXT, "a" INTEGER, "b" INTEGER, "s" TEXT)`)
    for (const { id, a, b, s } of rows) {
      await pg.query(`INSERT INTO t VALUES ($1, $2, $3, $4)`, [id, a, b, s])
      sqlite.prepare(`INSERT INTO "t" VALUES (?, ?, ?, ?)`).run(id, a, b, s)
    }
  }, 60_000)
  afterAll(async () => {
    await pg.close()
    sqlite.close()
  })

  const expected = rows.filter(r => Expr.holds(scalar, { row: r })).map(r => r.id)

  it('core scalar ops: the JS reference is exact', () => {
    expect(expected).toEqual(['r1'])
    expect(Expr.evaluate(Num.add(2, 3), {})).toBe(5)
    expect(Expr.evaluate(Str.concat('a', 'b'), {})).toBe('ab')
  })

  it('core scalar ops: the judge is exact when known, else residual / Unknown', () => {
    expect(Verdict.isTrue(Expr.judge(scalar, { row: rows[0]! }))).toBe(true)
    expect(Verdict.isFalse(Expr.judge(scalar, { row: rows[1]! }))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(scalar, {}))).toBe(true)
    const partial = Expr.residualize(Ord.lt(row.a, row.b), { row: { b: 2 } })
    expect(Expr.reads(partial)).toEqual(Option.some([['row', 'a']]))
  })

  it('core scalar ops: PostgreSQL lowers equivalent SQL', async () => {
    const where = Result.getOrThrow(Sql.toWhere(scalar, { dialect: 'postgres' }))
    const found = await pg.query<{ id: string }>(
      `SELECT id FROM t WHERE ${where.text} ORDER BY id`,
      [...where.params],
    )
    expect(found.rows.map(r => r.id)).toEqual(expected)
  })

  it('core scalar ops: SQLite lowers equivalent SQL', () => {
    const where = Result.getOrThrow(Sql.toWhere(scalar, { dialect: 'sqlite' }))
    const found = sqlite
      .prepare(`SELECT "id" FROM "t" WHERE ${where.text} ORDER BY "id"`)
      .all(...params(where.params))
    expect(found.map(r => r.id)).toEqual(expected)
  })

  it('core scalar ops: Tier 3 / Z3 is a sound approximation, exact on a linear fragment', async () => {
    const Small = Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))
    const Pair = Schema.Struct({ x: Small, y: Small })
    const { x, y } = Path.forSchema(Pair)
    const proved = await Effect.runPromise(
      Prove.invariant(
        Pair,
        Ord.gte(Num.add(Num.mul(x, 2), Num.mul(y, 2)), Num.mul(2, Num.add(x, y))),
      ),
    )
    expect(Verdict.isTrue(proved)).toBe(true)
    const refuted = await Effect.runPromise(Prove.invariant(Pair, Ord.gt(x, y)))
    expect(Verdict.isFalse(refuted)).toBe(true)
  })

  const Lists = Schema.Struct({
    xs: Schema.Array(Schema.Int),
    ys: Schema.Array(Schema.Int),
  })
  const { lists } = Path.forEnv({ lists: Lists })

  it('Arr & Sets ops: JS reference exact, the judge exact when known else Unknown', () => {
    const term = Arr.has(Sets.union(lists.xs, lists.ys), 3)
    expect(Expr.evaluate(term, { lists: { xs: [1], ys: [3] } })).toBe(true)
    expect(Verdict.isTrue(Expr.judge(term, { lists: { xs: [1], ys: [3] } }))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(term, {}))).toBe(true)
  })

  it('Arr & Sets ops: the supported subset lowers to PostgreSQL and SQLite', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      expect(
        Result.isSuccess(Sql.toWhere(Arr.has(lists.xs, 1), { dialect, rowPrefix: Path.root() })),
      ).toBe(true)
    }
  })

  it('Arr & Sets ops: an unsupported one is refused loudly, in both dialects', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const refused = Sql.toValue(Arr.at(lists.xs, 0), { dialect })
      expect(Result.isFailure(refused) && refused.failure._tag).toBe('LowerUnsupportedError')
      const union = Sql.toWhere(Ord.gt(Arr.count(Sets.union(lists.xs, lists.ys)), 1), { dialect })
      expect(Result.isFailure(union) && union.failure._tag).toBe('LowerUnsupportedError')
    }
  })

  it('Arr & Sets ops: Z3 proves a fact over a set union (native sets)', async () => {
    const Bounded = Schema.Struct({
      xs: Schema.Array(Schema.Int).check(Schema.isMaxLength(3)),
      ys: Schema.Array(Schema.Int).check(Schema.isMaxLength(3)),
    })
    const { xs, ys } = Path.forSchema(Bounded)
    const goal = Bool.or(Bool.not(Arr.has(xs, 1)), Arr.has(Sets.union(xs, ys), 1))
    const verdict = await Effect.runPromise(Prove.invariant(Bounded, goal, { timeoutMs: 20_000 }))
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  const Choice = Schema.Struct({ n: Schema.Int })
  const { n } = Path.forSchema(Choice)

  const Branch = Schema.Struct({ tag: Schema.Literals(['a', 'b']) })
  const { tag } = Path.forSchema(Branch)
  const matched = Expr.match(tag, { a: 1, b: 2 })
  const conditional = Expr.when(Eq.is(tag, 'a'), { then: 1, else: 2 })

  it('If & Match: only the selected branch runs, the judge needs the selector', () => {
    let calls = 0
    const other = Expr.opaque({ reads: [tag] }, (_: typeof Branch.Type) => ++calls)
    for (const term of [
      Expr.when(Eq.is(tag, 'a'), { then: 7, else: other }),
      Expr.match(tag, { a: 7, b: other }),
    ]) {
      expect(Expr.evaluate(term, { tag: 'a' })).toBe(7)
      expect(Verdict.isTrue(Expr.judge(Eq.is(term, 7), { tag: 'a' }))).toBe(true)
      expect(Verdict.isUnknown(Expr.judge(Eq.is(term, 7), {}))).toBe(true)
      expect(calls).toBe(0)
    }
    expect(Expr.evaluate(other, { tag: 'b' })).toBe(1)
  })

  it('If & Match: both dialects use searched CASE for If and simple CASE for Match', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const sql = (branch: typeof matched | typeof conditional) =>
        Result.getOrThrow(Sql.toWhere(Eq.is(branch, 1), { dialect, rowPrefix: Path.root() })).text
      expect(sql(conditional)).toContain('CASE WHEN')
      const selector = dialect === 'postgres' ? '"tag"' : '("tag" COLLATE BINARY)'
      expect(sql(matched)).toContain(`CASE ${selector} WHEN`)
    }
  })

  it('If & Match: Z3 proves equivalent branches for both tags', async () => {
    const Inputs = Schema.Struct({
      tag: Branch.fields.tag,
      x: Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 })),
    })
    const inputs = Path.forSchema(Inputs)
    const byTag = Expr.match(inputs.tag, { a: Num.mul(inputs.x, 2), b: 1 })
    const byTest = Expr.when(Eq.is(inputs.tag, 'a'), { then: Num.add(inputs.x, inputs.x), else: 1 })
    const same = await Effect.runPromise(Prove.invariant(Inputs, Eq.is(byTag, byTest)))
    expect(Verdict.isTrue(same)).toBe(true)
    expect(Verdict.isTrue(same) && Option.getOrThrow(same.evidence).tier).toBe('z3')
    const clamp = Expr.when(Ord.gt(n, 0), { then: n, else: 0 })
    const verdict = await Effect.runPromise(Prove.invariant(Choice, Ord.gte(clamp, 0)))
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  it('Rows: JS exact, the judge partial when the list is known, Unknown otherwise', () => {
    const any = Arr.any(lists.xs, x => Ord.gt(x, 1))
    expect(Expr.evaluate(any, { lists: { xs: [1, 2], ys: [] } })).toBe(true)
    expect(Verdict.isTrue(Expr.judge(any, { lists: { xs: [1, 2], ys: [] } }))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(any, {}))).toBe(true)
  })

  it('Rows: a fold over a list column is refused where SQL does not lower it', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const refused = Sql.toWhere(
        Arr.any(lists.xs, x => Ord.gt(x, 1)),
        { dialect },
      )
      expect(Result.isFailure(refused) && refused.failure._tag).toBe('LowerUnsupportedError')
    }
  })

  it('Rows: Z3 is Unknown where its encoding does not apply (a list with no bound), a proof where it does', async () => {
    const Unbounded = Schema.Struct({ xs: Schema.Array(Schema.Int) })
    const Bounded = Schema.Struct({ xs: Schema.Array(Schema.Int).check(Schema.isMaxLength(3)) })
    const { xs } = Path.forSchema(Unbounded)
    const goal = Bool.or(
      Arr.any(xs, x => Ord.gt(x, 0)),
      Arr.every(xs, x => Ord.lte(x, 0)),
    )
    const unbounded = await Effect.runPromise(Prove.invariant(Unbounded, goal))
    expect(Verdict.isUnknown(unbounded) && unbounded.reason).toContain(
      'the fold rows.any over "xs", whose Schema sets no greatest length',
    )
    const bounded = await Effect.runPromise(Prove.invariant(Bounded, goal))
    expect(Verdict.isTrue(bounded) && Option.getOrThrow(bounded.evidence).tier).toBe('z3')
  })

  const Lone = Operation.define({
    id: 'readers.lone',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const Pure = Operation.define({
    id: 'readers.pure',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
    claims: { monotone: ['up'] },
  })
  const implementations = Operation.implementations(
    'pure',
    Operation.implement(Pure, value => value + 1),
  )
  const lowerings = OperationSql.lowerings(
    OperationSql.lowering(Pure, {
      postgres: v => OperationSql.piece`(${v} + 1)`,
      sqlite: v => OperationSql.piece`(${v} + 1)`,
    }),
  )

  it('ForeignOp: the JS reference runs the supplied implementations, and refuses unsupported if absent', () => {
    expect(Expr.evaluate(Pure(1), {}, { foreign: implementations })).toBe(2)
    expect(Expr.evalResult(Lone(1), {})).toMatchObject({ failure: { reason: 'unsupported' } })
  })

  it('ForeignOp: the judge runs it only when the arguments are known and the implementation is supplied, else Unknown', () => {
    const term = Ord.gt(Pure(n), 1)
    expect(Verdict.isTrue(Expr.judge(term, { n: 1 }, { foreign: implementations }))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(term, {}, { foreign: implementations }))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(term, { n: 1 }))).toBe(true)
  })

  it('ForeignOp: PostgreSQL and SQLite run the supplied lowerings, and refuse a call with none', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const lowered = Sql.toWhere(Ord.gt(Pure(n), 1), {
        dialect,
        rowPrefix: Path.root(),
        foreign: lowerings,
      })
      expect(Result.isSuccess(lowered)).toBe(true)
      const bare = Sql.toWhere(Ord.gt(Pure(n), 1), { dialect, rowPrefix: Path.root() })
      expect(Result.isFailure(bare) && bare.failure._tag).toBe('LowerUnsupportedError')
    }
  })

  it('ForeignOp: Z3 names a remaining foreign call in Unknown even with a monotone claim', async () => {
    for (const op of [Lone, Pure]) {
      const verdict = await Effect.runPromise(Prove.invariant(Choice, Ord.gt(op(n), 1)))
      expect(Verdict.isUnknown(verdict) && verdict.reason).toContain(
        `the foreign operation ${op.descriptor.id}@${op.descriptor.version}`,
      )
    }
  })

  const opaque = Expr.opaque({ reads: [n] }, (env: { readonly n: number }) => env.n > 0)

  it('Opaque: the JS reference executes the closure', () => {
    expect(Expr.evaluate(opaque, { n: 1 })).toBe(true)
  })

  it('Opaque: the judge runs it if the declared reads are all known, else Unknown', () => {
    expect(Verdict.isTrue(Expr.judge(opaque, { n: 1 }))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(opaque, {}))).toBe(true)
  })

  it('Opaque: PostgreSQL and SQLite refuse it as not portable', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const refused = Sql.toWhere(opaque, { dialect, rowPrefix: Path.root() })
      expect(Result.isFailure(refused) && refused.failure._tag).toBe('LowerUnsupportedError')
    }
  })

  it('Opaque: Z3 is soundly Unknown', async () => {
    const verdict = await Effect.runPromise(Prove.invariant(Choice, opaque))
    expect(Verdict.isUnknown(verdict)).toBe(true)
  })

  it('Portable codec: a fold, conditional and match answer as before decoding', async () => {
    const Env = { n: Schema.Int, w: Schema.Literals(['a', 'b']), xs: Schema.Array(Schema.Int) }
    const term = Expr.in(Env, ({ n, w, xs }) =>
      Expr.when(
        Arr.any(xs, x => Ord.gt(x, n)),
        {
          then: Expr.match(w, { a: Num.add(n, 1), b: 0 }),
          else: Opt.getOrElse(Expr.lit<number | null>(null), 7),
        },
      ),
    )
    const wire = await Effect.runPromise(Artifact.encodeExpr(term))
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(JSON.parse(JSON.stringify(wire)), { env: Env, result: Schema.Unknown }),
    )
    for (const env of [
      { n: 1, w: 'a' as const, xs: [0, 2] },
      { n: 1, w: 'b' as const, xs: [0, 2] },
      { n: 5, w: 'b' as const, xs: [0] },
    ]) {
      expect(Expr.evaluate(decoded, env)).toEqual(Expr.evaluate(term, env))
    }
  })

  it('Portable codec: a decoded term gives the same answer from every other reader', async () => {
    const Env = { n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(2)) }
    const schema = Schema.Struct(Env)
    const term = Expr.in(Env, ({ n }) => Ord.gt(n, 1))
    const wire = await Effect.runPromise(Artifact.encodeExpr(term))
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(wire, { env: Env, result: Schema.NullOr(Schema.Boolean) }),
    )
    for (const goal of [term, decoded]) {
      expect(Verdict.isTrue(Expr.judge(goal, { n: 2 }))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkInvariant(schema, goal))).toBe(true)
      expect(Verdict.isTrue(await Effect.runPromise(Prove.invariant(schema, goal)))).toBe(true)
    }
    for (const dialect of ['postgres', 'sqlite'] as const) {
      expect(Result.getOrThrow(Sql.toWhere(decoded, { dialect, rowPrefix: Path.root() }))).toEqual(
        Result.getOrThrow(Sql.toWhere(term, { dialect, rowPrefix: Path.root() })),
      )
    }
  })

  it('a SQL CHECK passes when a row is valid and rejects when the predicate is FALSE, with null-aware guards for optional and NullOr', () => {
    const Checked = Schema.Struct({
      n: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
      m: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    })
    const db = new DatabaseSync(':memory:')
    const check = Result.getOrThrow(Sql.toCheck(Checked, { dialect: 'sqlite' }))
    db.exec(`CREATE TABLE "c" ("n" INTEGER, "m" INTEGER, ${check})`)
    const put = (n: number | null, m: number | null) => () =>
      db.prepare(`INSERT INTO "c" VALUES (?, ?)`).run(n, m)
    expect(put(1, 1)).not.toThrow()
    expect(put(null, null)).not.toThrow()
    expect(put(-1, 1)).toThrow()
    expect(put(1, -1)).toThrow()
    db.close()
  })

  it('a solver timeout or Unknown is neither a proof nor a counterexample', async () => {
    const verdict = await Effect.runPromise(Prove.invariant(Choice, opaque))
    expect(Verdict.isUnknown(verdict)).toBe(true)
    expect(Verdict.isTrue(verdict) || Verdict.isFalse(verdict)).toBe(false)
  })
})

describe('§3 portable artifact versioning policy', () => {
  const Env = { n: Schema.Int }
  const term = Expr.in(Env, ({ n }) => Num.add(n, 1))

  it('CODEC_VERSION is 6, and every encoded artifact carries codecVersion: 6', async () => {
    expect(Artifact.CODEC_VERSION).toBe(6)
    expect((await Effect.runPromise(Artifact.encodeExpr(term))).codecVersion).toBe(6)
  })

  it('an artifact is its node table: each distinct node once, every node after its children, the root last', async () => {
    const shared = Num.add(term, term)
    const { nodes } = await Effect.runPromise(Artifact.encodeExpr(shared))
    expect(nodes.map(node => node._tag)).toEqual(['Path', 'Lit', 'Call', 'Call'])
    expect(nodes.at(-1)).toMatchObject({ args: [2, 2] })
  })

  it('version 6 lists supplied fields first, then each omitted field in its own list', async () => {
    const optional = Schema.optionalKey(Schema.NullOr(Schema.Int))
    const Row = Schema.Struct({ first: optional, id: Schema.Int, empty: optional, last: optional })
    const record = Expr.in(Env, ({ n }) => Rec.make(Row, { id: n, empty: null }))
    const wire = await Effect.runPromise(Artifact.encodeExpr(record))
    expect(wire.nodes[0]).toEqual({ _tag: 'Lit', value: ['id', 'empty', ['first'], ['last']] })
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(wire, { env: Env, result: Schema.Unknown }),
    )
    expect(Expr.evaluate(decoded, { n: 3 })).toStrictEqual({
      id: 3,
      empty: null,
      first: null,
      last: null,
    })
  })

  it('decoders reject an unknown version with ArtifactDecodeError (phase: version)', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(term))
    const error = await Effect.runPromise(
      Effect.flip(
        Artifact.decodeExpr({ ...wire, codecVersion: 1 }, { env: Env, result: Schema.Int }),
      ),
    )
    expect(error).toBeInstanceOf(Artifact.ArtifactDecodeError)
    expect(error).toMatchObject({
      phase: 'version',
      detail:
        'unsupported codecVersion 1; expected 6: write the definition, or the history that holds it, again with this version of MetaKit',
    })
  })

  it('the core operators are a closed set of 52', () => {
    expect(Object.keys(Build.coreOps).filter(Build.isCoreOpId)).toHaveLength(52)
  })

  it('a foreign operation is identified by (id, version) with version a positive integer', () => {
    for (const version of [0, -1, 1.5]) {
      expect(() =>
        Operation.define({ id: 'v.bad', version, args: [Schema.Int], returns: Schema.Int }),
      ).toThrow()
    }
    expect(() =>
      Operation.define({ id: 'v.ok', version: 2, args: [Schema.Int], returns: Schema.Int }),
    ).not.toThrow()
  })

  it('registries reject conflicting registrations for the same id@version (DuplicateOperationError)', async () => {
    const one = Operation.define({
      id: 'dup.op',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
    })
    const other = Operation.define({
      id: 'dup.op',
      version: 1,
      args: [Schema.String],
      returns: Schema.Int,
    })
    const error = await Effect.runPromise(Effect.flip(Artifact.registry(one, other)))
    expect(error).toBeInstanceOf(Artifact.DuplicateOperationError)
    expect(Exit.isSuccess(await Effect.runPromiseExit(Artifact.registry(one, one)))).toBe(true)
  })

  it('a bundle is one rule in one profile (metakit/safe-int-k3@1), with the values it reads as typed slots and each subterm stated once', async () => {
    const rule = Expr.in(Env, ({ n }) => Ord.gt(Num.mul(Num.add(n, 1), Num.add(n, 1)), 3))
    const bundle = await Effect.runPromise(
      Artifact.encodeExprBundle(rule, { env: Env, profile: Language.safeIntK3 }),
    )
    expect(bundle.profile).toBe('metakit/safe-int-k3@1')
    expect(bundle.slots).toEqual([{ path: ['n'], kind: 'int', nullable: false }])
    expect(
      bundle.nodes.filter(node => node._tag === 'Call' && node.op.id === 'num.add'),
    ).toHaveLength(1)
    const again = await Effect.runPromise(
      Artifact.decodeBundle(JSON.parse(JSON.stringify(bundle)), {
        env: Env,
        profile: Language.safeIntK3,
      }),
    )
    expect(again).toEqual(bundle)
  })

  it('a transition is a bundle too (encodeTransitionBundle)', async () => {
    const State = Schema.Struct({ n: Schema.Int })
    const bump = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.add(state.n, 1)],
    })
    const bundle = await Effect.runPromise(
      Artifact.encodeTransitionBundle(bump, { profile: Language.safeIntK3 }),
    )
    expect(bundle._tag).toBe('Transition')
  })

  const deep = (depth: number): unknown => ({
    codecVersion: Artifact.CODEC_VERSION,
    nodes: [
      { _tag: 'Lit', value: 1 },
      ...Array.from({ length: depth }, (_, i) => ({
        _tag: 'Call',
        op: { _tag: 'Core', id: 'num.neg' },
        args: [i],
      })),
    ],
  })

  it('untrusted wire inputs: decode accepts depth 64 and rejects the next call by default', async () => {
    expect(Artifact.DEFAULT_LIMITS).toMatchObject({ maxDepth: 64, maxNodes: 2048 })
    const decode = (depth: number) =>
      Artifact.decodeExpr(deep(depth), { env: {}, result: Schema.Number })
    expect(Expr.evaluate(await Effect.runPromise(decode(64)), {})).toBe(1)
    const error = await Effect.runPromise(Effect.flip(decode(65)))
    expect(error).toBeInstanceOf(Artifact.ArtifactLimitError)
    expect(error).toMatchObject({ kind: 'depth', limit: 64, actual: 65 })
  })

  it('untrusted wire inputs: an allowlist of { foreign: [] } rejects a foreign operation', async () => {
    const Plus = Operation.define({
      id: 'wire.plus',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
    })
    const wire = await Effect.runPromise(Artifact.encodeExpr(Expr.in(Env, ({ n }) => Plus(n))))
    const registry = await Effect.runPromise(Artifact.registry(Plus))
    const options = { env: Env, result: Schema.Int, registry }
    const missing = await Effect.runPromise(
      Effect.flip(Artifact.decodeExpr(wire, { env: Env, result: Schema.Int })),
    )
    expect(missing).toBeInstanceOf(Artifact.UnknownOperationError)
    expect(Exit.isSuccess(await Effect.runPromiseExit(Artifact.decodeExpr(wire, options)))).toBe(
      true,
    )
    const error = await Effect.runPromise(
      Effect.flip(Artifact.decodeExpr(wire, { ...options, allowlist: { foreign: [] } })),
    )
    expect(error).toBeInstanceOf(Artifact.UnknownOperationError)
  })

  it('Opaque nodes are always rejected by the codec', async () => {
    const exit = await Effect.runPromiseExit(Artifact.encodeExpr(Expr.opaque({}, () => 1)))
    expect(Exit.isFailure(exit)).toBe(true)
  })

  const literalWire = (value: unknown) => ({
    codecVersion: Artifact.CODEC_VERSION,
    nodes: [{ _tag: 'Lit', value }],
  })
  const decodeLiteral = (value: unknown) =>
    Artifact.decodeExpr(literalWire(value), { env: {}, result: Schema.Unknown })

  it('untrusted wire inputs: the default 2048 nodes count the literal and its elements', async () => {
    const values = Array.from({ length: 2047 }, (_, i) => i)
    expect(Expr.evaluate(await Effect.runPromise(decodeLiteral(values)), {})).toEqual(values)
    const error = await Effect.runPromise(Effect.flip(decodeLiteral([...values, 2047])))
    expect(error).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'nodes',
      limit: 2048,
      actual: 2049,
    })
  })

  it('a finite literal is accepted in the current wire shape', async () => {
    const decoded = await Effect.runPromise(decodeLiteral(1))
    expect(Expr.evaluate(decoded, {})).toBe(1)
  })

  it('the decoder refuses functions, symbols and class instances in a literal', async () => {
    class Box {
      readonly n = 1
    }
    for (const value of [() => 1, Symbol(), new Box()]) {
      const error = await Effect.runPromise(Effect.flip(decodeLiteral(value)))
      expect(error).toMatchObject({
        _tag: 'ArtifactDecodeError',
        phase: 'schema',
        detail: 'non-plain wire value',
      })
    }
  })

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-0', -0],
  ])('non-JSON-safe literals are always rejected: %s', async (_, value) => {
    const error = await Effect.runPromise(Effect.flip(decodeLiteral(value)))
    expect(error).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'schema',
      path: '$',
      detail: Object.is(value, -0)
        ? expect.stringContaining('negative zero')
        : 'non-plain wire value',
    })
    const encoded = await Effect.runPromiseExit(
      Artifact.encodeExpr(Expr.fromNode(Node.Lit({ value }))),
    )
    expect(Exit.isFailure(encoded)).toBe(true)
  })
})
