/**
 * The page's held value shape (`Held<S>`: keyed lists as `KeyedTable` and Effect
 * `Option` values as plain `{ _tag: 'None' } | { _tag: 'Some', value }`) and
 * literal normalization for lowering.
 */
import { Option } from 'effect'
import * as J from './compileJs.js'
import type { KeyedArray, KeyedBy } from './keyedArray.js'
import type { Keyed } from './keyedList.js'
import type { KeyedTable } from './keyedTable.js'
import { readLiteral } from './loadableWrite.js'
import { effectOption } from './loweredOption.js'
import { put } from './platform.js'

/**
 * The plain tagged shape `Schema.toCodecJson(Schema.Option(A))` encodes an
 * `Option<A>` to on the wire and on a page without Effect. An Effect
 * `Option<A>` is assignable to it as well: a function `Compile` made runs in
 * host mode, reading both Effect and plain `Option`s and constructing Effect
 * `Option`s (matching `Transition.step`). The module `Compile.source` prints
 * constructs plain `Option`s and requires them in copied transition state.
 * Expression reads accept both representations in either runtime.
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
      : S extends KeyedArray<infer Row, infer K, infer Q, infer H>
        ? typeof KeyedBy extends keyof S
          ? KeyedArray<Held<Row>, K, Q, H>
          : { [P in keyof S]: Held<S[P]> }
        : S extends object
          ? { [P in keyof S]: Held<S[P]> }
          : S

const REASONS = {
  cyclic: 'a cyclic literal',
  accessor: 'an accessor-backed literal',
  unreadable: 'a literal whose reading throws',
}

type Refuse = (reason: string) => never

const isNull = (code: J.Js): boolean => code._tag === 'Value' && (code.value ?? null) === null

const refusedPart =
  (onRefuse: Refuse) =>
  (fault: keyof typeof REASONS | 'formless' | 'set', _: unknown, part: unknown): never =>
    onRefuse(
      fault === 'formless' || fault === 'set'
        ? `a literal value with no plain JavaScript form (${typeof part})`
        : REASONS[fault],
    )

/**
 * The code that builds a literal holding an Effect `Option`: `option` writes each, given what it
 * holds or null, as the code's host holds one. For a term that only passes the literal on.
 */
export const literalOfOptions = (
  value: unknown,
  option: (held: J.Js) => J.Js,
  onRefuse: Refuse,
): J.Js =>
  readLiteral<J.Js>(value, {
    scalar: J.value,
    list: (length, items) =>
      items.size === length
        ? J.list([...items.values()])
        : onRefuse('a list with holes that holds an Effect Option'),
    record: J.record,
    option: {
      read: effectOption,
      make: Option.match({
        onNone: () => option(J.value(null)),
        onSome: held =>
          isNull(held) ? onRefuse('a literal Option that holds null') : option(held),
      }),
    },
    refuse: refusedPart(onRefuse),
  })

/**
 * A literal's snapshot at lowering ingress (`readLiteral`): plain data of its
 * own, holes kept. A value that has no such form goes to `onRefuse`. One that
 * holds an Effect `Option` is `literalOfOptions`'s.
 */
export const plainLiteral = (value: unknown, onRefuse: Refuse): unknown =>
  readLiteral<unknown>(value, {
    scalar: scalar => scalar,
    list: (length, items) => {
      const out = new Array<unknown>(length)
      for (const [index, item] of items) put(out, index, item)
      return out
    },
    record: fields => {
      const out: Record<string, unknown> = {}
      for (const [name, field] of fields) put(out, name, field)
      return out
    },
    option: undefined,
    refuse: refusedPart(onRefuse),
  })
