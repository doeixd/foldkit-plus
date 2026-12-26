/**
 * The page's held value shape (`Held<S>`: keyed lists as `KeyedTable` and Effect
 * `Option` values as plain `{ _tag: 'None' } | { _tag: 'Some', value }`) and
 * literal normalization for lowering.
 */
import { Option } from 'effect'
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
      : S extends object
        ? { [P in keyof S]: Held<S[P]> }
        : S

const REASONS = {
  cyclic: 'a cyclic literal',
  accessor: 'an accessor-backed literal',
  unreadable: 'a literal whose reading throws',
}

/**
 * A literal's snapshot at lowering ingress (`readLiteral`): plain data of its
 * own, holes kept, each Effect `Option` in its plain tagged shape. A value
 * that has none goes to `onRefuse`.
 */
export const plainLiteral = (value: unknown, onRefuse: (reason: string) => never): unknown =>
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
    option: {
      read: effectOption,
      make: Option.match({
        onNone: () => ({ _tag: 'None' }),
        onSome: held => ({ _tag: 'Some', value: held }),
      }),
    },
    refuse: (fault, _, part) =>
      onRefuse(
        fault === 'formless' || fault === 'set'
          ? `a literal value with no plain JavaScript form (${typeof part})`
          : REASONS[fault],
      ),
  })
