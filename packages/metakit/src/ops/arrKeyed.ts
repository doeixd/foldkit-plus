/**
 * Keyed lists of records: `Arr.keyed` declares a list Schema whose rows carry
 * a unique key field (selected by a typed field selector, never a magic
 * string) and are held as a `Keyed` value, and `Arr.byKey` looks up a row by
 * its declared key using `Arr.find` + `Eq.is` with no new core operator.
 */
import {
  Effect,
  Function,
  Option,
  Predicate,
  Schema,
  SchemaAST,
  SchemaGetter,
  SchemaIssue,
  SchemaParser,
} from 'effect'
import { declaredFieldOf } from '../fieldSelector.js'
import { isKeyed, keyedFromRows, type Keyed, type KeyedBy } from '../keyedList.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { isKeyedCheckId, KEYED_ANNOTATION_KEY, schemaOf } from '../pathSchema.js'
import { toNode, wrap, type EnvOfInput, type ExprInput, type ValueOfInput } from './core.js'
import { isOp } from './eq.js'
import { findFold } from './folds.js'
import { structAstOf, structFromAst, withRecordSchema } from './recSchema.js'
import { holdsOf } from '../writeHoldsOf.js'
import type { ElementOf, NullableItems } from './arr.js'

export { KEYED_ANNOTATION_KEY }
export type { KeyedArray, KeyedBy } from '../keyedList.js'

/** The fields of `E` a keyed list may be keyed by: those a path reads as a scalar (text, a number, a boolean) or null. */
export type ScalarKeyOf<E> = {
  readonly [F in keyof E & string]: Path.Read<E[F]> extends string | number | boolean | null
    ? F
    : never
}[keyof E & string]

/** What a non-scalar key field is told at `Arr.keyed`: the brand states the rule in words. */
type ScalarKeyCheck<E, K extends keyof E & string> = [K] extends [ScalarKeyOf<E>]
  ? unknown
  : { readonly 'Arr.keyed: a key must be text, a number, a boolean or null': never }

/** A Schema for a list of `S` rows uniquely keyed by field `K`, held as a `Keyed` and encoded as the array. */
export type KeyedSchema<S extends Schema.Top, K extends keyof S['Type'] & string> = Schema.Codec<
  Keyed<S['Type'], K>,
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

/** The key field a `metakit/keyed` annotation or representation payload names. */
const fieldOf = (meta: unknown): Option.Option<string> =>
  Predicate.isObject(meta) && typeof meta['field'] === 'string'
    ? Option.some(meta['field'])
    : Option.none()

/** The key field a check of the list a path reads names (`Arr.keyed`'s uniqueness check). */
const keyOfChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): Option.Option<string> => {
  if (checks === undefined) return Option.none()
  for (let i = checks.length - 1; i >= 0; i--) {
    const check = checks[i]!
    const repr = check.annotations?.['representation']
    if (Predicate.isObject(repr) && isKeyedCheckId(repr['id'])) {
      const found = fieldOf(repr['payload'])
      if (Option.isSome(found)) return found
    }
    if (check._tag === 'FilterGroup') {
      const nested = keyOfChecks(check.checks)
      if (Option.isSome(nested)) return nested
    }
  }
  return Option.none()
}

/**
 * Read the key field declared by `Arr.keyed` on a `SchemaAST.AST`: the
 * Schema's own (a keyed declaration) or the list a path reads of it,
 * unwrapping `Option` and nullish unions.
 */
export const declaredKeyOfAst = (ast: SchemaAST.AST): Option.Option<string> => {
  const inner = Path.optionInner(ast)
  if (Option.isSome(inner)) return declaredKeyOfAst(inner.value)
  if (SchemaAST.isUnion(ast)) {
    const present = ast.types.filter(
      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
    )
    return present.length === 1 ? declaredKeyOfAst(present[0]!) : Option.none()
  }
  if (SchemaAST.isDeclaration(ast)) return fieldOf(ast.annotations?.[KEYED_ANNOTATION_KEY])
  return keyOfChecks(ast.checks)
}

/** Read the key field declared by `Arr.keyed` on a `Schema`, if present. */
export const declaredKeyOf = (schema: Schema.Top): Option.Option<string> =>
  declaredKeyOfAst(schema.ast)

/** Read the key field declared by `Arr.keyed` on a `Node.Node` (via its Path AST), if present. */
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

/** Whether a key field's Schema reads as a scalar or null: text, a number, a boolean, a literal, or a union or `Option` of them. */
const scalarKey = (ast: SchemaAST.AST): boolean => {
  const inner = Path.optionInner(ast)
  if (Option.isSome(inner)) return scalarKey(inner.value)
  if (SchemaAST.isUnion(ast)) return ast.types.every(scalarKey)
  return (
    SchemaAST.isString(ast) ||
    SchemaAST.isNumber(ast) ||
    SchemaAST.isBoolean(ast) ||
    SchemaAST.isTemplateLiteral(ast) ||
    SchemaAST.isEnum(ast) ||
    SchemaAST.isNull(ast) ||
    SchemaAST.isUndefined(ast) ||
    (SchemaAST.isLiteral(ast) && typeof ast.literal !== 'bigint')
  )
}

/** A row's key as `eq.is` compares it: an `Option` as its value or null, text well-formed, -0 as 0. */
const keyOfRow = (row: unknown, key: string): unknown => {
  const raw =
    row !== null && typeof row === 'object' && Object.hasOwn(row, key)
      ? (row as Readonly<Record<string, unknown>>)[key]
      : undefined
  const normalized = Node.textIdentity(Path.readable(raw) ?? null)
  return typeof normalized === 'number' ? normalized + 0 : normalized
}

/** The list of rows a keyed list encodes to and a reader of a path reads, with the key on its uniqueness check. */
const listOf = <S extends Schema.Top>(row: S, key: string) =>
  Schema.Array(row).check(
    Schema.makeFilter<ReadonlyArray<S['Type']>>(
      rows => {
        const seen = new Set<unknown>()
        for (const each of rows) {
          const held = keyOfRow(each, key)
          const refused = Node.refusedForEquality('arr.keyed', held)
          if (refused !== undefined) return refused.detail
          if (seen.has(held)) return `duplicate key ${String(held)} on field "${key}"`
          seen.add(held)
        }
        return undefined
      },
      {
        representation: { id: KEYED_ANNOTATION_KEY, payload: { field: key } },
        expected: `an array of records with unique "${key}"`,
        toJsonSchema: () => [{}, true],
        arbitraryConstraint: { uniqueBy: (each: S['Type']) => keyOfRow(each, key) },
      },
    ),
  )

/**
 * Declare a keyed list: rows of `row` whose field `keySelector` picks
 * (`Arr.keyed(Line, each => each.id)`) holds a value no other row holds.
 * The state holds it as a `Keyed`, so a write of one row by its key costs
 * O(log n); it encodes, as JSON or a stored row, to the array of its rows,
 * and decodes from one, refusing a key two rows hold. `Keyed.empty(Lines)`
 * and `Keyed.make(Lines, rows)` (`@doeixd/metakit/keyed`) build a value.
 * `Arr.byKey` and the keyed writes of `Transition` read the key from it.
 *
 * Throws where `row` is not a struct, or the key field does not read as text,
 * a number, a boolean or null.
 */
export const keyed = <S extends Schema.Top, K extends keyof S['Type'] & string>(
  row: S,
  keySelector: (
    each: Path.Fields<S['Type']>,
  ) => Path.Field<S['Type'], K> & ScalarKeyCheck<NoInfer<S['Type']>, NoInfer<K>>,
): KeyedSchema<S, K> => {
  const element = Option.some(row.ast)
  if (Option.isNone(Path.declaredFields(element))) {
    throw new Error('[metakit] Arr.keyed: the row Schema must be a struct')
  }
  // cast: the selector picks a field by name, which `declaredFieldOf` checks against the struct
  const key = declaredFieldOf(element, keySelector as (each: never) => unknown, 'Arr.keyed') as K
  if (!Option.exists(schemaOf(row.ast).field(key), read => scalarKey(read.ast))) {
    throw new Error(
      `[metakit] Arr.keyed: the key field "${key}" must read as text, a number, a boolean or null`,
    )
  }
  const list = listOf(row, key)
  const rowType = Schema.toType(row)
  const fromRows = (
    rows: ReadonlyArray<S['Type']>,
  ): Effect.Effect<Keyed<S['Type'], K>, SchemaIssue.Issue> => {
    const made = keyedFromRows(key, rows)
    return Node.isRefusal(made)
      ? Effect.fail(new SchemaIssue.InvalidValue({ message: made.detail }, rows))
      : Effect.succeed(made)
  }
  const declaration = Schema.declareConstructor<Keyed<S['Type'], K>>()(
    [rowType],
    ([rowCodec]) => {
      const rows = Schema.Array(rowCodec)
      return (input, ast, options) => {
        if (!isKeyed(input) || input.keyField !== key) {
          return Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input), options))
        }
        const held = input.toArray()
        return Effect.flatMap(
          SchemaParser.decodeUnknownEffect(rows)(held, options),
          // cast: the declaration's rows are `S['Type']`, which a keyed list of key `K` holds
          decoded =>
            decoded.every((each, index) => each === held[index])
              ? Effect.succeed(input as Keyed<S['Type'], K>)
              : fromRows(decoded),
        )
      }
    },
    {
      representation: { id: KEYED_ANNOTATION_KEY, payload: { field: key } },
      // What a reader of a path to the list reads (`pathSchema.ts`); how rows are held by their
      // key; and the reading of a state Schema that tells a step where a written value holds a
      // keyed list (`holdsOf`), which a transition calls through the list it finds in its state,
      // so a page with no keyed list keeps neither this module nor that reading: what is known
      // about a keyed list travels with its declaration.
      [KEYED_ANNOTATION_KEY]: {
        field: key,
        list: list.ast,
        rows: (rows: ReadonlyArray<unknown>) => keyedFromRows(key, rows),
        holdsOf,
      },
      expected: `a keyed list by "${key}"`,
      toEquivalence:
        ([value]) =>
        (a, b) => {
          const left = a.toArray()
          const right = b.toArray()
          return left.length === right.length && left.every((each, i) => value(each, right[i]))
        },
      // A list of rows with unique keys, drawn by the uniqueness check's `uniqueBy`, held as a `Keyed`.
      toCodecArbitrary: ({ typeParameters: [value] }) =>
        Schema.link<Keyed<S['Type'], K>>()(listOf(value, key), {
          decode: SchemaGetter.transformEffect(fromRows),
          encode: SchemaGetter.transform(held => held.toArray()),
        }),
    },
  )
  // cast: `decodeTo` keeps the declaration's `Keyed` type and the array's encoded side; the codec's type names them so
  return list.pipe(
    Schema.decodeTo(declaration, {
      decode: SchemaGetter.transformEffect(fromRows),
      encode: SchemaGetter.transform(held => held.toArray()),
    }),
  ) as unknown as KeyedSchema<S, K>
}

/**
 * Look up the element of a keyed list (`Arr.keyed`) whose declared key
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
} = /* @__PURE__ */ Function.dual(
  2,
  (list: NullableItems, keyValue: ExprInput<never, unknown>): Expr<unknown, unknown> => {
    const source = toNode(list)
    const declared = declaredKeyOfNode(source)
    if (Option.isNone(declared)) {
      throw new Error('[metakit] Arr.byKey: the list has no key declared with Arr.keyed')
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
