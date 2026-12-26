# A Schema under `Schema.suspend` is read otherwise than the Schema itself (2026-12-22)

Run at `cf34dfba9`. `present` (`packages/metakit/src/schemaAdmits.ts`) gives a Schema's members and opens no `Schema.suspend`, so a reader that asks it sees one member it does not know. The script below puts the same question to a Schema and to the same Schema under one suspend. Scripts 1 to 4 compile with no cast.

| | Question | Plain | Suspended | The step |
| --- | --- | --- | --- | --- |
| 1 | a `String` input written to a `Text.schema` field | abstract `Unknown`, prover `Unknown` | both `True` | refuses a text that holds a NUL |
| 2 | a `String` input written to a string of at least 3 | abstract `Unknown`, prover `False` | both `True` | refuses `'q'` |
| 3 | a `Number` input written to `Union([Int, Array(Int)])` | abstract `Unknown`, prover `Unknown` | abstract `Unknown`, prover `True` | refuses 1.5 |
| 4 | `u._tag := 'A'` | both `Unknown` | abstract `Unknown`, prover `True` | refuses it on variant `B`: plain as `Unwritable`, suspended by the check of the whole state |
| 5 | `u.x := 5`, where only variant `A` declares `x` | both `Unknown` | abstract `Unknown`, prover `True` | plain: refused as `Unwritable`. Suspended: **admitted**, and the state is `{ _tag: 'B', x: 5 }` |
| 6 | `Expr.match` with no case for `'b'` | throws, naming `"b"` | made | |
| 7 | `Arr.at(pair, 5)` on a tuple of 2 | throws, naming the positions | made; it reads null | |
| 8 | `Relation.define` from an `Int` field to a `String` key | throws, naming both | made | |
| 9 | the text `n = 1` is hashed by | `"forms":["exact","exact"]` | `"forms":["exact","value"]`, so another hash | |

Save the script as `packages/metakit/test/zz-suspended.test.ts` and run it from the root with `npx vitest run --project unit packages/metakit/test/zz-suspended.test.ts`. Its last test fails to print what the others saw.

```ts
import { Effect, Schema } from 'effect'
import { it } from 'vitest'
import { Arr, Eq, Expr, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import { Text } from '@doeixd/metakit/domain'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'

const seen: Array<string> = []
const lazy = <S extends Schema.Top>(schema: S) => Schema.suspend(() => schema)
const Said = Schema.Struct({ s: Schema.String, n: Schema.Number })
const show = (value: unknown) => JSON.stringify(value)
const attempt = (run: () => unknown) => {
  try {
    return show(run())
  } catch (error) {
    return String(error)
  }
}
const said = (step: { readonly _tag: string }) =>
  step._tag === 'Success' ? show(step) : `refused ${show(step)}`

it('1 a string that may hold a NUL, written to a text field', async () => {
  for (const [name, name_] of [
    ['plain', Text.schema],
    ['suspended', lazy(Text.schema)],
  ] as const) {
    const State = Schema.Struct({ t: name_ })
    const Put = Transition.make({
      state: State,
      input: Said,
      apply: ({ state, input }) => [Transition.set(state.t, input.s)],
    })
    seen.push(
      `1 ${name}: abstract ${Abstract.checkTransition(State, Put)._tag}, prover ${(await Effect.runPromise(Prove.transition(State, Put)))._tag}, step ${said(Transition.step(Put, { t: 'a' }, { s: '\0', n: 0 }))}`,
    )
  }
})
it('2 a string of any length, written to one of at least three', async () => {
  const Long = Schema.String.check(Schema.isMinLength(3))
  for (const [name, type] of [
    ['plain', Long],
    ['suspended', lazy(Long)],
  ] as const) {
    const State = Schema.Struct({ t: type })
    const Put = Transition.make({
      state: State,
      input: Said,
      apply: ({ state, input }) => [Transition.set(state.t, input.s)],
    })
    seen.push(
      `2 ${name}: abstract ${Abstract.checkTransition(State, Put)._tag}, prover ${(await Effect.runPromise(Prove.transition(State, Put)))._tag}, step ${said(Transition.step(Put, { t: 'abc' }, { s: 'q', n: 0 }))}`,
    )
  }
})
it('3 a number, written to an integer or a list of them', async () => {
  const Either = Schema.Union([Schema.Int, Schema.Array(Schema.Int)])
  for (const [name, type] of [
    ['plain', Either],
    ['suspended', lazy(Either)],
  ] as const) {
    const State = Schema.Struct({ t: type })
    const Put = Transition.make({
      state: State,
      input: Said,
      apply: ({ state, input }) => [Transition.set(state.t, input.n)],
    })
    seen.push(
      `3 ${name}: abstract ${Abstract.checkTransition(State, Put)._tag}, prover ${(await Effect.runPromise(Prove.transition(State, Put)))._tag}, step ${said(Transition.step(Put, { t: 1 }, { s: '', n: 1.5 }))}`,
    )
  }
})
const Phase = Schema.Union([
  Schema.Struct({ _tag: Schema.Literal('A'), x: Schema.Int }),
  Schema.Struct({ _tag: Schema.Literal('B') }),
])
it('4 the tag of one variant, written over another', async () => {
  for (const [name, type] of [
    ['plain', Phase],
    ['suspended', lazy(Phase)],
  ] as const) {
    const State = Schema.Struct({ u: type })
    const Put = Transition.make({
      state: State,
      input: Said,
      apply: ({ state }) => [Transition.set(state.u._tag, 'A')],
    })
    seen.push(
      `4 ${name}: abstract ${Abstract.checkTransition(State, Put)._tag}, prover ${(await Effect.runPromise(Prove.transition(State, Put)))._tag}, step ${said(Transition.step(Put, { u: { _tag: 'B' } }, { s: '', n: 0 }))}`,
    )
  }
})
it('5 a field of one variant, written while another is held', async () => {
  for (const [name, type] of [
    ['plain', Phase],
    ['suspended', lazy(Phase)],
  ] as const) {
    const State = Schema.Struct({ u: type })
    // cast: only one variant declares `x`, so no typed path names it; a definition read from data may
    const Put = Transition.make({
      state: State,
      input: Said,
      apply: ({ state }) => [
        Transition.set(
          (state.u as never as { x: Path.PathAccessor<never, number> }).x as never,
          5 as never,
        ),
      ],
    })
    seen.push(
      `5 ${name}: abstract ${Abstract.checkTransition(State, Put)._tag}, prover ${(await Effect.runPromise(Prove.transition(State, Put)))._tag}, step ${said(Transition.step(Put, { u: { _tag: 'B' } }, { s: '', n: 0 }))}`,
    )
  }
})
it('6 to 9: what a term is refused for as it is built', () => {
  const Lit = Schema.Literals(['a', 'b'])
  const Pair = Schema.Tuple([Schema.Int, Schema.String])
  const one = Path.from(Schema.Struct({ lit: Lit, pair: Pair }))
  const two = Path.from(Schema.Struct({ lit: lazy(Lit), pair: lazy(Pair) }))
  for (const [name, $] of [
    ['plain', one],
    ['suspended', two],
  ] as const) {
    seen.push(
      `6 ${name}: ${attempt(() => (Expr.match($.lit, { a: Expr.lit(1) } as never), 'made'))}`,
    )
    seen.push(`7 ${name}: ${attempt(() => (Arr.at($.pair, 5 as never), 'made'))}`)
  }
  for (const [name, by, key] of [
    ['plain', Schema.Int, Schema.String],
    ['suspended', lazy(Schema.Int), lazy(Schema.String)],
  ] as const) {
    seen.push(
      `8 ${name}: ${attempt(() => (Relation.define({ name: 'r', from: Schema.Struct({ a: by }), to: Schema.Struct({ id: key }), by: (from: any) => from.a, key: (to: any) => to.id } as never), 'made'))}`,
    )
  }
})
it('9 the text a definition is hashed by', async () => {
  for (const [name, type] of [
    ['plain', Schema.Int],
    ['suspended', lazy(Schema.Int)],
  ] as const) {
    const $ = Path.from(Schema.Struct({ n: type }))
    seen.push(
      `9 ${name}: ${show(await Effect.runPromise(Artifact.encodeExpr(Eq.is($.n, 1) as never)))}`,
    )
  }
})
it('shows', () => {
  throw new Error(`\n${seen.join('\n')}\n`)
})
```
