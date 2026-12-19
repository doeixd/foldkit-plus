/**
 * `docs/semantics.md`, "Reading what was written": a write beneath an absent
 * ancestor refuses; it never builds the ancestor. Each ancestor is a record
 * of one field, so a write that built it would leave a state its Schema
 * admits, and only the refusal tells the two apart. Where the plan still
 * builds or stores, the case is a known break keyed by its issue, asserted
 * still broken so the fix turns it into an agreement.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import { stillBroken } from './support/holdLaw.js'

const Row = Schema.Struct({ x: Schema.Int })
const NullOr = Schema.Struct({ r: Schema.NullOr(Row) })
const InOption = Schema.Struct({ r: Schema.Option(Row) })
const OptionalKey = Schema.Struct({ r: Schema.optionalKey(Row) })
const UndefinedOr = Schema.Struct({ r: Schema.UndefinedOr(Row) })

/** Whether `write` refuses by name; a write that returns built or stored past the ancestor. */
const refuses = (write: () => unknown): boolean => {
  try {
    write()
    return false
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('[metakit')) return true
    throw error
  }
}

const cases: ReadonlyArray<{
  readonly form: string
  readonly refused: () => boolean
  /** The issue reporting the write that does not refuse yet. */
  readonly broken?: number
}> = [
  // #815 reports the null parent; the key left out and `undefined` are the same build beneath absence.
  {
    form: 'null',
    refused: () => refuses(() => Path.set(Path.from(NullOr).r.x, { r: null }, 5)),
    broken: 815,
  },
  {
    form: 'Option.none()',
    refused: () => refuses(() => Path.set(Path.from(InOption).r.x, { r: Option.none() }, 5)),
  },
  {
    form: 'a key left out',
    refused: () => refuses(() => Path.set(Path.from(OptionalKey).r.x, {}, 5)),
    broken: 815,
  },
  {
    form: 'undefined',
    refused: () => refuses(() => Path.set(Path.from(UndefinedOr).r.x, { r: undefined }, 5)),
    broken: 815,
  },
]

describe('a write beneath an absent ancestor', () => {
  it.each(cases)('refuses beneath an ancestor held as $form, and builds nothing', c => {
    if (c.broken === undefined) expect(c.refused()).toBe(true)
    else stillBroken(c.broken, `a write beneath ${c.form} refuses`, c.refused())
  })
})
