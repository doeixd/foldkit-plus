/**
 * The type of a last map's row beside its value. A term that is a path says what its place holds;
 * a computed term says only what is read.
 */
import { Option, Schema } from 'effect'
import { expect, expectTypeOf, it } from 'vitest'
import { Path, Rec } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'

const Child = Schema.Struct({ v: Schema.Option(Schema.Int) })
const Row = Schema.Struct({ id: Schema.Int, child: Child })
const rows = Schema.Array(Row)
const row = { id: 1, child: { v: Option.some(2) } }
const entries = [['a', row] as const]
const first = <Out>(outcome: Kept.KeptOutcome<ReadonlyArray<Out>>): Out => {
  if (outcome._tag !== 'Value') throw new Error(`expected rows, got ${outcome._tag}`)
  return outcome.value[0]!
}

it('a path gives the stored row, typed as its place holds it', () => {
  const whole = first(
    Kept.evaluatePipeline(
      Kept.pipe(
        rows,
        Kept.map(Row, each => each),
      ),
      entries,
    ),
  )
  expectTypeOf(whole).toEqualTypeOf<typeof Row.Type>()
  expect(whole).toStrictEqual(row)
  const part = first(
    Kept.evaluatePipeline(
      Kept.pipe(
        rows,
        Kept.map(Row, each => each.child),
      ),
      entries,
    ),
  )
  expectTypeOf(part).toEqualTypeOf<typeof Child.Type>()
  expect(part).toStrictEqual(row.child)
})

it('a computed term gives a row typed as it is read', () => {
  const Built = Schema.Struct({ n: Schema.Int })
  const built = first(
    Kept.evaluatePipeline(
      Kept.pipe(
        rows,
        Kept.map(Row, each => Rec.make(Built, { n: each.id })),
      ),
      entries,
    ),
  )
  expectTypeOf(built).toEqualTypeOf<{ readonly n: number }>()
  expect(built).toStrictEqual({ n: 1 })
})

it('a path with no Schema gives the row as it is read', () => {
  const free = first(
    Kept.evaluatePipeline(
      Kept.pipe(
        rows,
        Kept.map(Row, () => Path.of<typeof Row.Type>().child),
      ),
      entries,
    ),
  )
  expect(free).toStrictEqual({ v: 2 })
})
