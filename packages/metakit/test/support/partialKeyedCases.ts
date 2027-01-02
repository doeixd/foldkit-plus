/**
 * Draws of a keyed list known in part under an `Option`
 * (`shapes.partialKeyedUnderOption`), for the readers that take part of an
 * environment: the known rows, and whole lists that hold them. A reader's
 * answer over the part must be the answer over every one of those lists.
 */
import { Option, Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, type Path } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import type { randomOf } from './generateTransitions.js'

const Row = Schema.Struct({ id: Schema.Int, n: Schema.Int })
const Rows = Arr.keyed(Row, row => row.id)
/** A list under an Option, beside a scalar. */
export const Held = Schema.Struct({ k: Schema.Int, b: Schema.Option(Rows) })
export type Held = typeof Held.Type

/** A list known in part, and whole lists that hold its rows; each beside the same `k`. */
export interface PartlyKnown {
  readonly part: Held
  readonly wholes: ReadonlyArray<Held>
}

export const partlyKnown = ({ pick, random }: ReturnType<typeof randomOf>): PartlyKnown => {
  const k = pick([0, 1, 2])
  const row = (id: number) => ({ id, n: pick([0, 1, 2]) })
  const known = [1, 2, 3].filter(() => random() < 0.4).map(row)
  const held = (rows: ReadonlyArray<typeof Row.Type>) => ({
    k,
    b: Option.some(Keyed.make(Rows, rows)),
  })
  return {
    part: { k, b: Option.some(Keyed.partial(Rows, known)) },
    wholes: [
      held(known),
      ...[0, 1, 2].map(n => held([...known, { id: 9, n }])),
      held([{ id: 8, n: 0 }, ...known, { id: 9, n: 2 }]),
    ],
  }
}

/** A predicate that reads the list, over `held`'s paths and the scalar `against`. */
export const readsList = <Env>(
  { pick }: ReturnType<typeof randomOf>,
  { k, b }: Path.PathAccessor<Env, Held>,
  against: Expr.Expr<Env, number>,
): Expr.Expr<Env, boolean | null> => {
  const at = pick([0, 1, 2])
  const atom = pick<() => Expr.Expr<Env, boolean | null>>([
    () => Arr.any(b, row => Eq.is(row.n, at)),
    () => Arr.every(b, row => Eq.is(row.n, at)),
    () => Arr.any(b, row => Eq.equals(row.n, against)),
    () => Ord.gt(Arr.count(b), at),
    () => Ord.lte(Arr.count(b), at),
    () => Arr.isEmpty(b),
    () => Opt.isNone(b),
    () =>
      Ord.gt(
        Arr.sum(b, row => row.n),
        at,
      ),
  ])()
  return pick<() => Expr.Expr<Env, boolean | null>>([
    () => atom,
    () => Bool.not(atom),
    () => Bool.or(Eq.is(k, at), atom),
    () => Bool.and(Ord.gt(Num.add(against, 0), at), atom),
  ])()
}
