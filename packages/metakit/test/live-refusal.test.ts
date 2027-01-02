/** Decision 331. Only the reader can supply a refusal at a storage boundary. */
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Opt, Path, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Operation from '@doeixd/metakit/operation'

const root = Path.forSchema(Schema.Unknown)
const record = Schema.Struct({ field: Schema.Unknown, flag: Schema.Boolean })
const row = Path.forSchema(record)
const caller = { reason: 'failed', at: 'caller', detail: 'private diagnostic' } as const
const live = new Node.Refusal(caller)
const plainStack = new Node.Refusal(caller)
Object.defineProperty(plainStack, 'stack', { value: 'data' })
const unsupported = {
  ok: false,
  refusal: {
    reason: 'unsupported',
    at: 'path',
    detail: 'a refusal supplied as data',
  },
} as const

const answer = <A>(result: Result.Result<A, Node.Refusal>) =>
  Result.isFailure(result)
    ? { ok: false, refusal: result.failure }
    : { ok: true, value: result.success }

const host = <E, A>(term: Expr.Expr<E, A>, env: NoInfer<E & Expr.PartialEnv<E>>) => {
  const prepared = Effect.runSync(Interpreter.prepare(term))
  const sync = prepared.evaluateSync(env)
  return {
    reference: answer(Expr.evalResult(term, env)),
    specialized: answer(Expr.evalResult(Expr.specialize(term, env).expr, env)),
    synchronous: Node.isRefusal(sync) ? { ok: false, refusal: sync } : { ok: true, value: sync },
    effect: answer(Effect.runSync(Effect.result(prepared.evaluate(env)))),
  }
}

const check = <E, A>(
  term: Expr.Expr<E, A>,
  env: NoInfer<E & Expr.PartialEnv<E> & Compile.Held<E>>,
  expected:
    | { ok: true; value: A }
    | { ok: false; refusal: Pick<Node.Refusal, 'reason' | 'at'> } = unsupported,
) => {
  const readers = { ...host(term, env), compiled: Compile.expr(term)(env) }
  for (const [reader, result] of Object.entries(readers))
    expect.soft(result, reader).toMatchObject(expected)
}

it('refuses the live instance before inspecting its descriptors or projecting a field', () => {
  check(root, live)
  check(root, plainStack)
  check(Path.forSchema(Schema.Struct({ detail: Schema.String })).detail, plainStack)
  check(row.field, { field: plainStack, flag: false })
  check(Opt.getOrElse(Path.forSchema(Schema.Option(Schema.Unknown)), 'fallback'), Option.some(live))
})

it('refuses an observed part of a whole value without inspecting an unread sibling', () => {
  const env = { field: plainStack, flag: false }
  check(root, env)
  check(root, new Set([plainStack]))
  check(Path.forSchema(Schema.Struct({ row: record })).row, { row: env })
  check(row.flag, env, { ok: true, value: false })
  const choose = Expr.when(row.flag, { then: row.field, else: 'skipped' })
  check(choose, env, { ok: true, value: 'skipped' })
  check(choose, { ...env, flag: true })
})

it('keeps a supplied diagnostic out of Path.get errors even on a nested read', () => {
  for (const value of [plainStack, { field: plainStack }, [plainStack], new Set([plainStack])])
    expect(() => Path.get(root, value)).toThrow('[metakit] Path.get: a refusal supplied as data')
  expect(Path.get(row.flag, { field: live, flag: false })).toEqual(Option.some(false))
})

it('checks origin before taking a fast path for a plain record', () => {
  const schema = Schema.Struct({ detail: Schema.String })
  const rows = Path.forSchema(Schema.Array(schema))
  const selected = Arr.keep(rows, each => Eq.is(each.detail, caller.detail))
  for (const proto of [Object.prototype, null]) {
    const value = new Node.Refusal(caller)
    Object.setPrototypeOf(value, proto)
    check(Path.forSchema(schema).detail, value)
    check(selected, [value])
  }
})

it('checks the selected row only', () => {
  const rows = Path.forSchema(Schema.Tuple([Schema.Unknown, Schema.Unknown]))
  const values = [plainStack, 'other'] as const
  check(rows[0], values)
  check(rows[1], values, { ok: true, value: 'other' })
})

it('checks the raw row selected without consulting its fields', () => {
  const rows = Path.forSchema(Schema.Array(Schema.Unknown))
  const find = Arr.find(rows, () => true)
  check(find, [plainStack])
  check(find, [{ field: plainStack }])
  check(find, ['first', plainStack], { ok: true, value: 'first' })
  // The fold "the" has no JavaScript lowering.
  const only = Arr.the(
    rows,
    each => each,
    () => true,
  )
  for (const [reader, result] of Object.entries(host(only, [plainStack])))
    expect.soft(result, reader).toMatchObject(unsupported)
})

it('checks the contents of a kept row and leaves filtered rows alone', () => {
  const rows = Path.forSchema(Schema.Array(record))
  const keep = Arr.keep(rows, each => each.flag)
  check(keep, [{ flag: true, field: plainStack }])
  check(keep, [{ flag: false, field: plainStack }], { ok: true, value: [] })
})

it('checks the row selected from a keyed list in both representations', () => {
  const schema = Arr.keyed(Schema.Struct({ id: Schema.String, field: Schema.Unknown }), r => r.id)
  const rows = [
    { id: 'selected', field: plainStack },
    { id: 'other', field: 2 },
  ]
  const list = Path.forSchema(schema)
  const held = Schema.decodeUnknownSync(schema)(rows)
  const table = Lowered.keyed('id', rows)
  for (const key of ['selected', 'other']) {
    const read = Arr.byKey(list, key)
    const expected = key === 'selected' ? unsupported : { ok: true, value: rows[1] }
    const readers = { ...host(read, held), compiled: Compile.expr(read)(table) }
    for (const [reader, result] of Object.entries(readers))
      expect.soft(result, reader).toMatchObject(expected)
  }
})

it('ignores an unobserved root', () => {
  check(Expr.lit('constant'), live, { ok: true, value: 'constant' })
})

it('accepts plain data with the same fields', () => {
  const data = { _tag: 'Refusal', ...caller }
  check(root, data, { ok: true, value: data })
})

it('keeps an operator refusal but replaces the same failure replayed as data', () => {
  const text = Path.forSchema(Schema.String)
  const equal = Eq.is(text, text)
  check(equal, '\u0000', { ok: false, refusal: { reason: 'unportable', at: 'eq.is' } })
  check(Eq.is(equal, true), '\u0000', { ok: false, refusal: { reason: 'unportable', at: 'eq.is' } })
  const failure = Result.getFailure(Expr.evalResult(equal, '\u0000'))
  const replay = Option.getOrThrow(failure)
  check(root, replay)
  const verdict = Expr.judge(Eq.is(row.field, row.field), { field: replay, flag: true })
  expect(Verdict.isFalse(verdict) && Option.getOrThrow(verdict.witness)).toMatchObject(
    unsupported.refusal,
  )
})

it('preserves a failure in a residual branch until that branch is selected', () => {
  const { flag, text } = Path.forSchema(
    Schema.Struct({ flag: Schema.Boolean, text: Schema.String }),
  )
  const expr = Expr.when(flag, { then: Eq.is(text, text), else: true })
  const known = { text: '\u0000' }
  const residual = Expr.residualize(expr, known)
  const branch = Path.nodeOf(residual)
  expect(
    Node.$is('If')(branch) && Node.$is('Lit')(branch.then) && Node.isRefusal(branch.then.value),
  ).toBe(true)
  expect(Expr.evaluate(residual, { ...known, flag: false })).toBe(true)
  expect(answer(Expr.evalResult(residual, { ...known, flag: true }))).toMatchObject({
    ok: false,
    refusal: { reason: 'unportable', at: 'eq.is' },
  })
})

it('keeps a foreign failure until replayed as caller data', () => {
  const op = Operation.define({
    id: 'test.liveRefusal',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
    nulls: 'strict',
  })
  const foreign = Operation.implementations(
    'fail',
    Operation.implement(op, () => {
      throw new Error('foreign failure')
    }),
  )
  const call = op(1)
  const replay = Option.getOrThrow(Result.getFailure(Expr.evalResult(call, {}, { foreign })))
  expect(replay).toMatchObject({ reason: 'failed', at: 'test.liveRefusal' })
  const prepared = Effect.runSync(
    Interpreter.prepare(call).pipe(Effect.provide(Interpreter.withForeign(foreign))),
  )
  expect(prepared.evaluateSync({})).toEqual(replay)
  expect(Effect.runSync(Effect.flip(prepared.evaluate({})))).toEqual(replay)
  check(root, replay)
})
