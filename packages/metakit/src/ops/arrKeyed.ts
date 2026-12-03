/**
 * Keyed lists of records: `Arr.uniqueBy` declares a list Schema whose elements
 * carry a unique key field (selected by a typed field selector, never a magic
 * string), and `Arr.byKey` looks up an element by its declared key using
 * `Arr.find` + `Eq.is` with no new core operator.
 */
import { Equal, Function, Option, Schema, SchemaAST } from 'effect'
import { declaredFieldOf } from '../fieldSelector.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import {
  toNode,
  wrap,
  type EnvOfInput,
  type ExprInput,
  type ValueOfInput,
} from './core.js'
import { isOp } from './eq.js'
import { findFold } from './folds.js'
import { structAstOf, structFromAst, withRecordSchema } from './recSchema.js'
import type { ElementOf, NullableItems } from './arr.js'

/** Annotation key and representation identity for `Arr.uniqueBy`. */
export const UNIQUE_BY_ANNOTATION_KEY = 'metakit/uniqueBy' as const

/** Phantom symbol carrying the declared key field name on a keyed list's type. */
export declare const KeyedBy: unique symbol

/**
 * A readonly array of `E` declared unique by field `K` via `Arr.uniqueBy`.
 *
 * The brand property is optional so plain array literals remain assignable to
 * a keyed list's runtime value while expressions and paths preserve `K`.
 */
export type KeyedArray<E, K extends string = string> = ReadonlyArray<E> & {
  readonly [KeyedBy]?: K
}

/** A Schema for a list of `S` elements uniquely keyed by field `K`. */
export type KeyedArraySchema<
  S extends Schema.Top,
  K extends keyof S['Type'] & string,
> = Schema.Codec<
  KeyedArray<S['Type'], K>,
  ReadonlyArray<S['Encoded']>,
  S['DecodingServices'],
  S['EncodingServices']
>

/** The declared key field name of a keyed list expression, or `never` if none was declared. */
export type KeyNameOf<L> =
  NonNullable<ValueOfInput<L>> extends { readonly [KeyedBy]?: infer K }
    ? Exclude<K, undefined> extends infer Key extends string
      ? string extends Key
        ? never
        : Key
      : never
    : never

/** The value type accepted by `Arr.byKey` for list `L`: the declared key field's readable type (or null), or `never` for an unkeyed list. */
type KeyValueFor<L> = [KeyNameOf<L>] extends [never]
  ? never
  : Path.Read<ElementOf<L>[KeyNameOf<L> & keyof ElementOf<L>]> | null

const findUniqueByCheck = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): Option.Option<string> => {
  if (checks === undefined) return Option.none()
  for (let i = checks.length - 1; i >= 0; i--) {
    const check = checks[i]!
    const ann = check.annotations as Readonly<Record<string, unknown>> | undefined
    if (ann !== undefined && UNIQUE_BY_ANNOTATION_KEY in ann) {
      const meta = ann[UNIQUE_BY_ANNOTATION_KEY] as { readonly field?: unknown } | undefined
      if (typeof meta?.field === 'string') return Option.some(meta.field)
    }
    const repr = ann?.['representation'] as
      | { readonly id?: unknown; readonly payload?: { readonly field?: unknown } }
      | undefined
    if (repr?.id === UNIQUE_BY_ANNOTATION_KEY && typeof repr.payload?.field === 'string') {
      return Option.some(repr.payload.field)
    }
    if (check._tag === 'FilterGroup') {
      const nested = findUniqueByCheck(check.checks)
      if (Option.isSome(nested)) return nested
    }
  }
  return Option.none()
}

/** Read the key field declared by `Arr.uniqueBy` on a `SchemaAST.AST`, unwrapping `Option` and nullish unions. */
export const declaredKeyOfAst = (ast: SchemaAST.AST): Option.Option<string> => {
  const inner = Path.optionInner(ast)
  if (Option.isSome(inner)) return declaredKeyOfAst(inner.value)
  if (SchemaAST.isUnion(ast)) {
    const present = ast.types.filter(
      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
    )
    return present.length === 1 ? declaredKeyOfAst(present[0]!) : Option.none()
  }
  return findUniqueByCheck(ast.checks)
}

/** Read the key field declared by `Arr.uniqueBy` on a `Schema`, if present. */
export const declaredKeyOf = (schema: Schema.Top): Option.Option<string> =>
  declaredKeyOfAst(schema.ast)

/** Read the key field declared by `Arr.uniqueBy` on a `Node.Node` (via its Path AST), if present. */
export const declaredKeyOfNode = (node: Node.Node): Option.Option<string> =>
  Node.$is('Path')(node) && Option.isSome(node.ast)
    ? declaredKeyOfAst(node.ast.value)
    : Option.none()

/** Extract the element AST from a list Path node (mirrors `arr.ts`'s `elementAst` without a value import cycle). */
const listElementAst = (list: Node.Node): Option.Option<SchemaAST.AST> => {
  if (!Node.$is('Path')(list) || Option.isNone(list.ast)) return Option.none()
  const arrays = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Arrays> => {
    const inner = Path.optionInner(ast)
    if (Option.isSome(inner)) return arrays(inner.value)
    if (SchemaAST.isUnion(ast)) return ast.types.flatMap(arrays)
    return SchemaAST.isArrays(ast) ? [ast] : []
  }
  const found = arrays(list.ast.value)
  return found.length === 1 && found[0]!.elements.length === 0 && found[0]!.rest.length === 1
    ? Option.some(found[0]!.rest[0]!)
    : Option.none()
}

/** Reject opaque terms inside `Arr.byKey`'s key expression, matching `Arr.find`. */
const rejectOpaque = (node: Node.Node): void =>
  Node.$match(node, {
    Lit: () => {},
    Path: () => {},
    Call: ({ args }) => args.forEach(rejectOpaque),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(rejectOpaque),
    Match: ({ on, cases, otherwise }) =>
      [on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].forEach(rejectOpaque),
    Opaque: ({ name }) => {
      throw new Error(
        `[metakit] Arr.byKey: a body holds no opaque term ("${name}"), which no reader could see`,
      )
    },
    Rows: rows => {
      rejectOpaque(Node.rowsSource(rows.over))
      for (const part of Node.rowsBody(rows)) rejectOpaque(part)
    },
  })

/**
 * Declare a keyed list `Schema` whose elements of `elementSchema` have unique
 * values on the field selected by `keySelector` (e.g. `Arr.uniqueBy(Todo, each => each.id)`).
 *
 * Enforces key uniqueness at `Schema.is` / `Schema.decodeUnknownSync` and
 * records the declared key on the Schema AST so `Arr.byKey` and keyed writes
 * read it without repeating the selector.
 */
export const uniqueBy = <
  S extends Schema.Top,
  K extends keyof S['Type'] & string,
>(
  elementSchema: S,
  keySelector: Path.Selector<S['Type'], K>,
): KeyedArraySchema<S, K> => {
  const element = Option.some(elementSchema.ast)
  if (Option.isNone(Path.declaredFields(element))) {
    throw new Error('[metakit] Arr.uniqueBy: element schema must be a struct')
  }
  const key = declaredFieldOf(element, keySelector as (each: never) => unknown, 'Arr.uniqueBy')
  const filter = Schema.makeFilter<ReadonlyArray<S['Type']>>(
    items => {
      const seenPrimitives = new Set<unknown>()
      const seenObjects: Array<unknown> = []
      for (const item of items) {
        const raw =
          item !== null && typeof item === 'object' && Object.hasOwn(item, key)
            ? (item as Record<string, unknown>)[key]
            : undefined
        const readable = Path.readable(raw)
        const normalized = Node.textIdentity(readable === undefined ? null : readable)
        const refused = Node.refusedForEquality('arr.uniqueBy', normalized)
        if (refused !== undefined) return refused.detail
        if (normalized === null || typeof normalized !== 'object') {
          if (seenPrimitives.has(normalized)) {
            return `duplicate key ${String(normalized)} on field "${key}"`
          }
          seenPrimitives.add(normalized)
        } else {
          if (seenObjects.some(prev => Equal.equals(prev, normalized))) {
            return `duplicate key on field "${key}"`
          }
          seenObjects.push(normalized)
        }
      }
      return undefined
    },
    {
      [UNIQUE_BY_ANNOTATION_KEY]: { field: key },
      representation: { id: UNIQUE_BY_ANNOTATION_KEY, payload: { field: key } },
      expected: `array of records with unique "${key}"`,
      toJsonSchema: () => [{}, true],
    } as Schema.Annotations.Filter,
  )
  // cast: phantom `[KeyedBy]` brand exists only in the type; `Schema.Array.check` returns unbranded `Schema.$Array`
  return Schema.Array(elementSchema).check(filter) as unknown as KeyedArraySchema<S, K>
}

/**
 * Look up the element of a keyed list (`Arr.uniqueBy`) whose declared key
 * equals `keyValue`: returns `null` when no element matches or when `list` is
 * `null`. Lowers directly to `Arr.find` + `Eq.is` with no new core operator.
 */
export const byKey: {
  <V extends ExprInput<never, unknown>>(
    keyValue: V,
  ): <L extends NullableItems>(
    list: L & (V extends ExprInput<never, NoInfer<KeyValueFor<L>>> ? unknown : never),
  ) => Expr<EnvOfInput<L> & EnvOfInput<V>, ElementOf<L> | null>
  <L extends NullableItems, V extends ExprInput<never, NoInfer<KeyValueFor<L>>>>(
    list: L,
    keyValue: V,
  ): Expr<EnvOfInput<L> & EnvOfInput<V>, ElementOf<L> | null>
} = Function.dual(
  2,
  (list: NullableItems, keyValue: ExprInput<never, unknown>): Expr<unknown, unknown> => {
    const source = toNode(list)
    const declared = declaredKeyOfNode(source)
    if (Option.isNone(declared)) {
      throw new Error('[metakit] Arr.byKey: the list has no key declared with Arr.uniqueBy')
    }
    const key = declared.value
    const element = listElementAst(source)
    const binder = Node.binder()
    let open = true
    let keyPathNode: Node.Node
    try {
      const each = Path.accessor([], element, {
        binder,
        open: () => open,
        name: 'Arr.byKey',
      })
      keyPathNode = (Reflect.get(each, key) as Path.AnyPath).node
    } finally {
      open = false
    }
    const valueNode = toNode(keyValue)
    rejectOpaque(valueNode)
    const where = Node.Call({ op: isOp, args: [keyPathNode, valueNode] })
    const expr = wrap(
      Node.Rows({
        fold: findFold,
        over: Node.RowsOver.List({ list: source }),
        where: Option.some(where),
        value: Option.none(),
        set: [],
        binder,
      }),
    )
    const structAst = Option.flatMap(element, structAstOf)
    return Option.isSome(structAst) ? withRecordSchema(expr, structFromAst(structAst.value)) : expr
  },
)
