/**
 * What an early review of the logical read (row 304 F) found: thirteen programs that answered
 * before the switch and did not on its first copy. A reading must not leave evaluation, a place is
 * read once, a value a term only carries is stored as it stood, and a list a term makes has one form.
 * The union cases are drawn over every way a value moves in `union-member-kept.test.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Opt, Path, Rec, Sets, Transition, Verdict } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
/** A value as stored, an Option, a Set and an instance told from what they hold. */
const show = (value: any): string => {
  if (Option.isOption(value)) return Option.isSome(value) ? `some(${show(value.value)})` : 'none'
  if (value instanceof Set) return `Set{${[...value].map(show)}}`
  if (Array.isArray(value)) return `[${value.map(show)}]`
  if (typeof value !== 'object' || value === null) return String(JSON.stringify(value))
  const name = Object.getPrototypeOf(value) === Object.prototype ? '' : value.constructor.name
  return `${name}{${Object.entries(value).map(([key, each]) => `${key}:${show(each)}`)}}`
}

const S: any = Schema,
  A: any = Arr,
  R: any = Rec,
  O: any = Opt,
  T: any = Transition,
  E: any = Expr,
  I: any = Interpreter,
  V: any = Verdict
const some = Option.some,
  N = Option.none()
const Row = S.Struct({ id: S.Int, o: S.Option(S.Int) })
const St = S.Struct({ rows: S.Array(Row), q: Row }),
  e = {
    rows: [
      { id: 1, o: some(1) },
      { id: 2, o: N },
    ],
    q: { id: 1, o: some(1) },
  },
  $: any = Path.forSchema(St)
const after = (State: any, state: any, apply: (s: any) => any) => {
  const r: any = Result.merge(
    T.step(
      T.make({ state: State, input: S.Struct({}), apply: ({ state: s }: any) => apply(s) }),
      state,
      {},
    ),
  )
  return show(r.state ?? r.why)
}
const eq = () => Eq.is(A.at($.rows, 0), $.q)

it('1a residualize gives no reading', () =>
  expect(Path.nodeOf(E.residualize(A.at($.rows, 0), e))).toMatchObject({
    _tag: 'Lit',
    value: { id: 1 },
  }))
it('1b residualize agrees with evaluate', () =>
  expect(Path.nodeOf(E.residualize(eq(), e))).toMatchObject({ _tag: 'Lit', value: true }))
it('1c judge agrees with evaluate', () => expect(V.isTrue(E.judge(eq(), e))).toBe(true))
it('1d a prepared plan agrees with evaluate', () => {
  const plan: any = Effect.runSync((I.prepare(eq()) as any).pipe(Effect.provide(I.layer())))
  const got = plan.evaluate(e)
  expect(Effect.isEffect(got) ? Effect.runSync(got as any) : got).toBe(true)
})
for (const [n, U] of Object.entries({
  list: S.Union([Sets.of(S.Int), S.Array(S.Int)]),
  struct: S.Union([Sets.of(S.Int), S.Struct({ a: S.Int })]),
  set: S.Union([Sets.of(S.Int), Sets.of(S.String)]),
}))
  it(`2 a set in a union beside a ${n} is read at the end of a path`, () => {
    const p: any = Path.forSchema(S.Struct({ x: U }))
    expect(show(Result.getOrThrow(E.evalResult(p.x, { x: new Set([2, 1]) })))).toBe('[1,2]')
  })
const Two = S.Union([S.Struct({ a: S.Option(S.Int) }), S.Struct({ a: S.Int })])
it('3a a carried union value keeps its alternative', () =>
  expect(
    after(S.Struct({ u: Two, v: Two }), { u: { a: some(1) }, v: { a: 5 } }, s => [T.set(s.v, s.u)]),
  ).toBe('{u:{a:some(1)},v:{a:some(1)}}'))
const Key = S.Union([
  S.Struct({ a: S.Option(S.Int) }),
  S.Struct({ b: S.Int, a: S.optionalKey(S.Null) }),
])
it('3b a carried union value is stored', () =>
  expect(
    after(S.Struct({ u: Key, v: Key }), { u: { a: some(1) }, v: { b: 5 } }, s => [T.set(s.v, s.u)]),
  ).toBe('{u:{a:some(1)},v:{a:some(1)}}'))
class C extends (S.Class('C')({ a: S.Int }) as new (held: object) => any) {}
it('4a an instance is carried', () =>
  expect(
    after(S.Struct({ c: C, d: C }), { c: new C({ a: 1 }), d: new C({ a: 2 }) }, s => [
      T.set(s.d, s.c),
    ]),
  ).toBe('{c:C{a:1},d:C{a:1}}'))
it('4b an instance is appended', () =>
  expect(
    after(S.Struct({ c: C, l: S.Array(C) }), { c: new C({ a: 1 }), l: [] }, s => [
      T.append(s.l, s.c),
    ]),
  ).toBe('{c:C{a:1},l:[C{a:1}]}'))
const Tr: any = S.Struct({ v: S.Option(S.Int), kids: S.Array(S.suspend(() => Tr)) }),
  tree = { v: some(1), kids: [{ v: N, kids: [{ v: some(3), kids: [] }] }] }
it('5 a tree is appended', () =>
  expect(
    after(S.Struct({ a: Tr, f: S.Array(Tr) }), { a: tree, f: [] }, s => [T.append(s.f, s.a)]),
  ).toBe(`{a:${show(tree)},f:[${show(tree)}]}`))
it('6 a list a term makes holds one form', () => {
  const l: any = Result.merge(E.evalResult(A.with($.rows, 1, $.q), e))
  expect(show(l[0])).toBe(show(l[1]))
})
