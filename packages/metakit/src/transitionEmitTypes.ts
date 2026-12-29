/** Declared emit admission. The emit keeps each field as given until its destination is known. */
import type { Schema, SchemaAST } from 'effect'
import type { PlainLiteral } from './exprTerms.js'
import type { KeyedArray } from './keyedArray.js'
import type { KeyedSchema } from './ops/arrKeyed.js'
import type * as Path from './path.js'
import type { Emitted, TransitionEnv, TransitionPaths } from './transitionShape.js'

/** A Schema whose decoded value is a tagged record `{ readonly _tag: string }`. */
export type TaggedEmitSchema = Schema.Top & {
  readonly Type: { readonly _tag: string }
}

// The Type alone cannot distinguish a structural row from an opaque declaration.
// Reading a structural row fills an omitted key with null. A destination can omit it.
type Side = 'source' | 'destination'

type IndexFields<Records extends Schema.StructWithRest.Records> = Records extends readonly [
  infer Head extends Schema.StructWithRest.Records[number],
  ...infer Rest extends Schema.StructWithRest.Records,
]
  ? { readonly [K in keyof Head['Type']]: Head['value'] } & IndexFields<Rest>
  : {}

type FieldsOf<S> = S extends { readonly fields: infer F extends Schema.Struct.Fields }
  ? F
  : S extends {
        readonly schema: infer Base
        readonly records: infer Records extends Schema.StructWithRest.Records
      }
    ? FieldsOf<Base> & IndexFields<Records>
    : S extends Schema.suspend<infer Inner>
      ? FieldsOf<Inner>
      : S extends { readonly to: infer To }
        ? FieldsOf<To>
        : S extends Schema.toType<infer Base>
          ? FieldsOf<Base>
          : {}

type RowValues<A, F extends Schema.Struct.Fields, M extends Side> = M extends 'source'
  ? { readonly [K in keyof F]-?: ReadSchema<F[K], M> }
  : { readonly [K in keyof A]: K extends keyof F ? ReadSchema<F[K], M> : never }

type TupleValues<
  A extends ReadonlyArray<unknown>,
  Elements extends Schema.Tuple.Elements,
  M extends Side,
> = {
  readonly [K in keyof A]: K extends keyof Elements
    ? Elements[K] extends Schema.optionalKey<infer Inner>
      ? ReadSchema<Inner, M>
      : ReadSchema<Elements[K], M>
    : never
}

type ReadArray<S extends Schema.Constraint, M extends Side> = S extends {
  readonly elements: infer E extends Schema.Tuple.Elements
  readonly Type: infer A extends ReadonlyArray<unknown>
}
  ? TupleValues<A, E, M>
  : S extends { readonly value: infer Elem }
    ? ReadonlyArray<ReadSchema<Elem, M>>
    : S extends { readonly schema: infer Base; readonly rest: readonly [infer Elem, ...infer Tail] }
      ? ReadSchema<Base, M> extends infer Prefix extends ReadonlyArray<unknown>
        ? readonly [
            ...Prefix,
            ...ReadSchema<Elem, M>[],
            ...{ [K in keyof Tail]: ReadSchema<Tail[K], M> },
          ]
        : never
      : Path.Read<S['Type']>

type ReadShape<S extends Schema.Constraint, M extends Side> = S extends {
  readonly ast: SchemaAST.Union
  readonly members: infer Members extends readonly Schema.Constraint[]
}
  ? ReadSchema<Members[number], M>
  : S extends
        | { readonly ast: SchemaAST.Objects; readonly fields: Schema.Struct.Fields }
        | { readonly records: Schema.StructWithRest.Records }
    ? RowValues<S['Type'], FieldsOf<S>, M>
    : S extends { readonly ast: SchemaAST.Objects; readonly value: infer Value }
      ? { readonly [K in keyof S['Type']]: ReadSchema<Value, M> }
      : S extends { readonly ast: SchemaAST.Arrays }
        ? ReadArray<S, M>
        : S extends { readonly ast: SchemaAST.Declaration }
          ? S['Type']
          : Path.Read<S['Type']>

// Keyed lists expose their row via the decodeTo wrapper. Following its target
// first would turn the collection into an opaque declaration.
type ReadSchema<S, M extends Side = 'source'> =
  S extends Schema.optionalKey<infer Inner>
    ? ReadSchema<Inner, M> | null
    : S extends KeyedSchema<infer Row, infer K, infer Q>
      ? KeyedArray<ReadSchema<Row, M>, K, Q, S['Type']>
      : S extends {
            readonly to: infer To extends Schema.Constraint
            readonly from: Schema.Constraint
          }
        ? ReadSchema<To, M>
        : S extends Schema.toType<infer Base>
          ? ReadSchema<Base, M>
          : S extends Schema.suspend<infer Inner>
            ? ReadSchema<Inner, M>
            : S extends Schema.$ReadonlySet<infer Member>
              ? ReadonlyArray<ReadSchema<Member, M>>
              : S extends Schema.Option<infer Inner>
                ? ReadSchema<Inner, M> | null
                : S extends Schema.Constraint
                  ? ReadShape<S, M>
                  : never

/** Original Schemas of the three roots behind an implementation's paths. */
export type ContractRoots = readonly [state: Schema.Top, input: Schema.Top, supplied: Schema.Top]

export type EmitPaths<S, I, U, R, E = TransitionEnv<S, I, U>> = R extends ContractRoots
  ? {
      readonly state: Path.Accessor<E, ReadSchema<R[0]>, true, S>
      readonly input: Path.Accessor<E, ReadSchema<R[1]>, false, I>
      readonly supplied: Path.Accessor<E, ReadSchema<R[2]>, false, U>
    }
  : TransitionPaths<S, I, U>

type Literal<A> = PlainLiteral & (A extends object ? A & { readonly [Path.ExprTypeId]?: never } : A)

// A path may supply its held value. Require the matching read as well because
// scalar paths have no stored marker. A literal must pass the term constructor.
type Accept<E, V, Stored> =
  | Path.Expr<E, V>
  | (Path.Path<E, Path.Read<Stored>> & Path.StoredAt<Stored>)
  | Literal<V>

type SuppliedFields<A, F extends Schema.Struct.Fields, E> = {
  readonly [K in keyof A as K extends '_tag' ? never : K]: K extends keyof F
    ? Accept<E, ReadSchema<F[K], 'destination'>, F[K]['Type']>
    : Accept<E, Path.Read<A[K]>, Required<A>[K]>
}

export type AdmittedEmit<E, Emit, Dest> = Dest extends TaggedEmitSchema
  ? Emitted<E, Pick<Dest['Type'], '_tag'>, SuppliedFields<Dest['Type'], FieldsOf<Dest>, E>>
  : Emitted<E, Emit>

// Object.entries gives a numeric field name its string spelling.
type FieldNames<T> = `${keyof T & (string | number)}`

// Structural assignability accepts extra fields, even ones belonging to a different tag.
type ExtraFields<Entry, Emit> =
  Entry extends Emitted<never, infer Event, infer Fields>
    ? Event extends { readonly _tag: infer Tag }
      ? Exclude<
          FieldNames<Fields> | FieldNames<Event>,
          FieldNames<Extract<Emit, { readonly _tag: Tag }>>
        >
      : never
    : never

export type CheckedEmits<
  Entries extends ReadonlyArray<unknown>,
  Emit,
  Declared extends boolean,
> = Entries &
  (Declared extends true
    ? {
        readonly [I in keyof Entries]: {
          readonly [
            K in ExtraFields<Entries[I], Emit> as `Transition.emit: undeclared field "${K}"`
          ]: never
        }
      }
    : unknown)
