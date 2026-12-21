/**
 * The page's held value shape (`Held<S>`: keyed lists as `KeyedTable` and Effect
 * `Option` values as plain `{ _tag: 'None' } | { _tag: 'Some', value }`) and
 * literal normalization for lowering.
 */
import { Option } from 'effect'
import type { Keyed } from './keyedList.js'
import type { KeyedTable } from './keyedTable.js'

/**
 * The plain tagged shape `Schema.toCodecJson(Schema.Option(A))` encodes an
 * `Option<A>` to on the wire and on a page without Effect. An Effect
 * `Option<A>` is assignable to it as well: a function `Compile` made reads
 * one in this process, and a step keeps it as an Effect `Option`, as
 * `Transition.step` does. The module `Compile.source` prints runs without
 * Effect, reads the plain form only and refuses an Effect `Option`.
 */
export type PlainOption<A> =
  | { readonly _tag: 'None' }
  | { readonly _tag: 'Some'; readonly value: A }

/**
 * A value as a page holds it: each `Keyed` list as the keyed table it is held
 * in (`keyed('id', rows)` of `@doeixd/metakit/lowered` builds one), and each
 * Effect `Option` as its plain tagged shape (`{ _tag: 'None' } | { _tag: 'Some', value }`),
 * so a state that went through the wire and a state stepped by the emitted code
 * agree byte for byte.
 */
export type Held<S> =
  S extends Keyed<infer Row, infer K, infer Q>
    ? unknown extends Q
      ? KeyedTable<Held<Row>, K>
      : S
    : S extends Option.Option<infer A>
      ? PlainOption<Held<A>>
      : S extends object
        ? { [P in keyof S]: Held<S[P]> }
        : S

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Replaces any Effect `Option` inside a literal with its plain JSON-encoded shape. */
export const plainLiteral = (value: unknown, seen: Set<object> = new Set()): unknown => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' }),
      onSome: inner => ({ _tag: 'Some', value: plainLiteral(inner, seen) }),
    })
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  seen.add(value)
  if (Array.isArray(value)) {
    let out: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) continue
      const next = plainLiteral(value[i], seen)
      if (next !== value[i] && out === undefined) out = value.slice()
      if (out !== undefined) out[i] = next
    }
    seen.delete(value)
    return out ?? value
  }
  if (isPlainObject(value)) {
    let out: Record<string, unknown> | undefined
    for (const key of Object.keys(value)) {
      const next = plainLiteral(value[key], seen)
      if (next !== value[key]) {
        out ??= { ...value }
        Object.defineProperty(out, key, {
          value: next,
          writable: true,
          enumerable: true,
          configurable: true,
        })
      }
    }
    seen.delete(value)
    return out ?? value
  }
  seen.delete(value)
  return value
}
