/**
 * `docs/semantics.md`, "Reading what was written": a write beneath an absent
 * ancestor refuses; it never builds the ancestor. Each ancestor is a record
 * of one field, so a write that built it would leave a state its Schema
 * admits, and only the refusal tells the two apart. Writing back the `null`
 * the child reads there stores nothing and keeps the state itself.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'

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
  /** The write of `value` beneath the absent ancestor, and the state it was written to. */
  readonly write: (value: number | null) => { readonly state: unknown; readonly next: unknown }
}> = [
  {
    form: 'null',
    write: value => {
      const state = { r: null }
      return { state, next: Path.set(Path.from(NullOr).r.x, state, value) }
    },
  },
  {
    form: 'a key left out',
    write: value => {
      const state = {}
      return { state, next: Path.set(Path.from(OptionalKey).r.x, state, value) }
    },
  },
  {
    form: 'undefined',
    write: value => {
      const state = { r: undefined }
      return { state, next: Path.set(Path.from(UndefinedOr).r.x, state, value) }
    },
  },
]

describe('a write beneath an absent ancestor', () => {
  it.each(cases)('refuses beneath an ancestor held as $form, and builds nothing', c => {
    expect(refuses(() => c.write(5))).toBe(true)
  })

  it.each(cases)('stores nothing for the null read beneath $form', c => {
    const { state, next } = c.write(null)
    expect(next).toBe(state)
  })

  it('refuses beneath an ancestor held as Option.none()', () => {
    expect(refuses(() => Path.set(Path.from(InOption).r.x, { r: Option.none() }, 5))).toBe(true)
  })
})
