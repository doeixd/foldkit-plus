/**
 * The page's held value shape (`Held<S>`: keyed lists as `KeyedTable` and Effect
 * `Option` values as plain `{ _tag: 'None' } | { _tag: 'Some', value }`) and
 * literal normalization for lowering.
 */
import { Option } from 'effect'
import type { Keyed } from './keyedList.js'
import type { KeyedTable } from './keyedTable.js'
import { UnprintableLiteralError } from './loadableWrite.js'

/**
 * The plain tagged shape `Schema.toCodecJson(Schema.Option(A))` encodes an
 * `Option<A>` to on the wire and on a page without Effect. An Effect
 * `Option<A>` is assignable to it as well: a function `Compile` made runs in
 * host mode, reading both Effect and plain `Option`s and constructing Effect
 * `Option`s (matching `Transition.step`). The module `Compile.source` prints
 * runs in page mode without Effect, reading and constructing plain `Option`s
 * only and refusing an Effect `Option`.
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

/**
 * Validates and snapshots a literal once at lowering ingress: converts Effect
 * `Option`s to their plain tagged shape, preserves sparse array holes, copies
 * arrays and plain objects through own data descriptors without re-reading
 * caller properties, and refuses cycles, accessors, and unprintable values
 * through `onRefuse` (defaulting to `UnprintableLiteralError`).
 */
export const plainLiteral = (
  value: unknown,
  onRefuse?: (reason: string) => never,
  active: Set<object> = new Set(),
): unknown => {
  const fail = (reason: string): never => {
    if (onRefuse !== undefined) onRefuse(reason)
    throw new UnprintableLiteralError(reason)
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string' ||
    typeof value === 'bigint'
  ) {
    return value
  }
  if (typeof value !== 'object') {
    return fail(`a literal value with no plain JavaScript form (${typeof value})`)
  }
  if (active.has(value)) return fail('a cyclic literal')
  let isOpt: boolean
  let isArr: boolean
  let isPlain: boolean
  try {
    isOpt = Option.isOption(value)
    isArr = !isOpt && Array.isArray(value)
    isPlain = !isOpt && !isArr && isPlainObject(value)
  } catch {
    return fail('a literal whose reading throws')
  }
  if (isOpt) {
    active.add(value)
    try {
      const tagDesc = Object.getOwnPropertyDescriptor(value, '_tag')
      if (tagDesc !== undefined && !Object.hasOwn(tagDesc, 'value')) {
        return fail('an accessor-backed literal')
      }
      if (Option.isNone(value as Option.Option<unknown>)) return { _tag: 'None' }
      const valDesc = Object.getOwnPropertyDescriptor(value, 'value')
      if (valDesc === undefined || !Object.hasOwn(valDesc, 'value')) {
        return fail('an accessor-backed literal')
      }
      return { _tag: 'Some', value: plainLiteral(valDesc.value, onRefuse, active) }
    } finally {
      active.delete(value)
    }
  }
  if (isArr) {
    active.add(value)
    try {
      const arr = value as ReadonlyArray<unknown>
      const length = arr.length
      const out = new Array<unknown>(length)
      for (let i = 0; i < length; i++) {
        let desc: PropertyDescriptor | undefined
        try {
          desc = Object.getOwnPropertyDescriptor(arr, i)
        } catch {
          return fail('a literal whose reading throws')
        }
        if (desc === undefined) continue
        if (!Object.hasOwn(desc, 'value')) return fail('an accessor-backed literal')
        const next = plainLiteral(desc.value, onRefuse, active)
        Object.defineProperty(out, i, {
          value: next,
          writable: true,
          enumerable: true,
          configurable: true,
        })
      }
      return out
    } finally {
      active.delete(value)
    }
  }
  if (isPlain) {
    active.add(value)
    try {
      let keys: ReadonlyArray<string>
      try {
        keys = Object.getOwnPropertyNames(value)
      } catch {
        return fail('a literal whose reading throws')
      }
      const out: Record<string, unknown> = {}
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!
        let desc: PropertyDescriptor | undefined
        try {
          desc = Object.getOwnPropertyDescriptor(value, key)
        } catch {
          return fail('a literal whose reading throws')
        }
        if (desc === undefined || desc.enumerable !== true) continue
        if (!Object.hasOwn(desc, 'value')) return fail('an accessor-backed literal')
        const next = plainLiteral(desc.value, onRefuse, active)
        Object.defineProperty(out, key, {
          value: next,
          writable: true,
          enumerable: true,
          configurable: true,
        })
      }
      return out
    } finally {
      active.delete(value)
    }
  }
  return fail(`a literal value with no plain JavaScript form (${typeof value})`)
}
