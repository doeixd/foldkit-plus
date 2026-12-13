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
  Schema,
  SchemaAST,
  SchemaGetter,
  SchemaIssue,
  SchemaParser,
} from 'effect'
import { declaredFieldOf } from '../fieldSelector.js'
import { flatChecks } from '../flatChecks.js'
import {
  keyedDeclarations,
  type KeySelector,
  type SelectableFields,
  type Selection,
  type SelectorShape,
  type StructuredKey,
} from '../keySelection.js'
import type { KeyTypeCheck } from '../keyTypes.js'
import type { SelectedKey } from '../keySelection.js'
import { madeByKeyBy } from '../loweredTable.js'
import {
  isKeyed,
  keyedFromRows,
  rowKey,
  rowsSince,
  type Keyed,
  type KeyedBy,
} from '../keyedList.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { KEYED_ANNOTATION_KEY, schemaOf } from '../pathSchema.js'
import { toNode, wrap, type EnvOfInput, type ExprInput, type ValueOfInput } from './core.js'
import { isOp } from './eq.js'
import { findFold } from './folds.js'
import { structAstOf, structFromAst, withRecordSchema } from './recSchema.js'
import { holdPlanOf, holdsOf } from '../writeHoldsOf.js'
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
  : UseKeyBy

type UseKeyBy = { readonly 'Arr.keyed: use Key.by for a structured key': never }

/** A Schema for a list of `S` rows uniquely keyed by field `K`, held as a `Keyed` and encoded as the array. */
export type KeyedSchema<S extends Schema.Top, K extends string, Q = unknown> = Schema.Codec<
  Keyed<S['Type'], K, Q>,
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
type KeyValueFor<L> =
  NonNullable<ValueOfInput<L>> extends { readonly [KeyedBy]?: infer Q }
    ? Q extends Selection
      ? SelectedKey<Q> | null
      : [KeyNameOf<L>] extends [never]
        ? never
        : Path.Read<ElementOf<L>[KeyNameOf<L> & keyof ElementOf<L>]> | null
    : never

interface KeyDeclaration {
  readonly field: string
  readonly structured: StructuredKey | undefined
}

const declarationOf = (annotations: object | undefined): KeyDeclaration | undefined =>
  // cast: Arr.keyed attaches the declaration to the codec and to its uniqueness check.
  (annotations as { readonly [KEYED_ANNOTATION_KEY]?: KeyDeclaration } | undefined)?.[
    KEYED_ANNOTATION_KEY
  ]

/**
 * Read the key field declared by `Arr.keyed` on a `SchemaAST.AST`: the
 * Schema's own (a keyed declaration) or the list a path reads of it,
 * unwrapping `Option` and nullish unions.
 */
export const keyDeclarationOfAst = (ast: SchemaAST.AST): KeyDeclaration | undefined => {
  const inner = Path.optionInner(ast)
  if (Option.isSome(inner)) return keyDeclarationOfAst(inner.value)
  if (SchemaAST.isUnion(ast)) {
    const present = ast.types.filter(
      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
    )
    return present.length === 1 ? keyDeclarationOfAst(present[0]!) : undefined
  }
  if (SchemaAST.isDeclaration(ast)) return declarationOf(ast.annotations)
  return flatChecks(ast.checks)
    .map(check => declarationOf(check.annotations))
    .reverse()
    .find(Boolean)
}

export const declaredKeyOfAst = (ast: SchemaAST.AST): Option.Option<string> =>
  Option.fromUndefinedOr(keyDeclarationOfAst(ast)?.field)

/** Read the key field declared by `Arr.keyed` on a `Schema`, if present. */
export const declaredKeyOf = (schema: Schema.Top): Option.Option<string> =>
  declaredKeyOfAst(schema.ast)

/** Read the key field declared by `Arr.keyed` on a `Node.Node` (via its Path AST), if present. */
export const declaredKeyOfNode = (node: Node.Node): Option.Option<string> =>
  Option.fromUndefinedOr(keyDeclarationOfNode(node)?.field)

const isKeyedPreservingOp = (id: Node.CoreOpId): boolean =>
  id === 'arr.append' || id === 'arr.move' || id === 'arr.with'

const unwrapKeyedSource = (node: Node.Node): Node.Node => {
  if (Node.$is('Rows')(node)) {
    return (node.fold.id === 'keep' || node.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(node.over)
      ? unwrapKeyedSource(node.over.list)
      : node
  }
  if (
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    isKeyedPreservingOp(node.op.id) &&
    node.args.length > 0
  ) {
    return unwrapKeyedSource(node.args[0]!)
  }
  return node
}

/** The key declaration carried by the list a path or list-preserving expression reads. */
export const keyDeclarationOfNode = (node: Node.Node): KeyDeclaration | undefined => {
  const source = unwrapKeyedSource(node)
  if (Node.$is('If')(source)) {
    const left = keyDeclarationOfNode(source.then)
    const right = keyDeclarationOfNode(source.otherwise)
    if (left !== undefined && right !== undefined) {
      return left.field === right.field && left.structured === right.structured ? left : undefined
    }
    return left ?? right
  }
  return Node.$is('Path')(source) && Option.isSome(source.ast)
    ? keyDeclarationOfAst(source.ast.value)
    : undefined
}

/** Extract the element AST from a list Path or list-preserving node (mirrors `arr.ts`'s `elementAst` without a value import cycle). */
const listElementAst = (list: Node.Node): Option.Option<SchemaAST.AST> => {
  const source = unwrapKeyedSource(list)
  if (Node.$is('If')(source)) {
    const left = listElementAst(source.then)
    const right = listElementAst(source.otherwise)
    if (Option.isSome(left) && Option.isSome(right)) {
      return left.value === right.value ? left : Option.none()
    }
    return Option.isSome(left) ? left : right
  }
  if (!Node.$is('Path')(source) || Option.isNone(source.ast)) return Option.none()
  const arrays = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Arrays> => {
    const inner = Path.optionInner(ast)
    if (Option.isSome(inner)) return arrays(inner.value)
    if (SchemaAST.isUnion(ast)) return ast.types.flatMap(arrays)
    return SchemaAST.isArrays(ast) ? [ast] : []
  }
  const found = arrays(source.ast.value)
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

/** The list of rows a keyed list encodes to and a reader of a path reads, with the key on its uniqueness check. */
const listOf = <S extends Schema.Top>(
  row: S,
  keyDeclaration: KeyDeclaration,
  payload: { readonly field: string; readonly selector: SelectorShape },
) => {
  const { field: key, structured } = keyDeclaration
  const keyOf = (each: unknown) => rowKey(each, key, structured)
  return Schema.Array(row).check(
    Schema.makeFilter<ReadonlyArray<S['Type']>>(
      rows => {
        const seen = new Set<unknown>()
        for (const each of rows) {
          const held = keyOf(each)
          if (Node.isRefusal(held)) return held.detail
          if (seen.has(held)) return `duplicate key ${String(held)} on field "${key}"`
          seen.add(held)
        }
        return undefined
      },
      {
        representation: { id: KEYED_ANNOTATION_KEY, payload },
        [KEYED_ANNOTATION_KEY]: keyDeclaration,
        expected: `an array of records with unique "${key}"`,
        toJsonSchema: () => [{}, true],
        arbitraryConstraint: { uniqueBy: keyOf },
      },
    ),
  )
}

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
export function keyed<S extends Schema.Top, const Q extends Selection>(
  row: S,
  keySelector: KeySelector<SelectableFields<S['Type']>, Q>,
  ...check: unknown extends KeyTypeCheck<SelectedKey<Q>> ? [] : [KeyTypeCheck<SelectedKey<Q>>]
): KeyedSchema<S, string, Q>
export function keyed<S extends Schema.Top, K extends keyof S['Type'] & string>(
  row: S,
  keySelector: (
    each: Path.Fields<S['Type']>,
  ) => (Path.Field<S['Type'], K> & ScalarKeyCheck<NoInfer<S['Type']>, NoInfer<K>>) | UseKeyBy,
): KeyedSchema<S, K>
export function keyed<S extends Schema.Top>(
  row: S,
  keySelector: ((each: never) => unknown) | KeySelector<never, Selection>,
): KeyedSchema<S, string> {
  const element = Option.some(row.ast)
  if (Option.isNone(Path.declaredFields(element))) {
    throw new Error('[metakit] Arr.keyed: the row Schema must be a struct')
  }
  const selected =
    typeof keySelector === 'function'
      ? declaredFieldOf(element, keySelector, 'Arr.keyed (use Key.by)')
      : keySelector['Key.by'](row.ast)
  const structured = typeof selected === 'string' ? undefined : selected
  const key = typeof selected === 'string' ? selected : selected.id
  if (
    structured === undefined &&
    !Option.exists(schemaOf(row.ast).field(key), read => scalarKey(read.ast))
  ) {
    throw new Error(
      `[metakit] Arr.keyed: the key field "${key}" must read as text, a number, a boolean or null; use Key.by`,
    )
  }
  const payload = { field: key, selector: structured?.shape ?? { field: key } }
  const keyDeclaration = { field: key, structured }
  const list = listOf(row, keyDeclaration, payload)
  const rowType = Schema.toType(row)
  const fromRows = (
    rows: ReadonlyArray<S['Type']>,
  ): Effect.Effect<Keyed<S['Type']>, SchemaIssue.Issue> => {
    const made = keyedFromRows(key, rows, structured)
    return Node.isRefusal(made)
      ? Effect.fail(new SchemaIssue.InvalidValue({ message: made.detail }, rows))
      : Effect.succeed(made)
  }
  const declaration = Schema.declareConstructor<Keyed<S['Type']>>()(
    [rowType],
    ([rowCodec]) => {
      const rows = Schema.Array(rowCodec)
      return (input, ast, options) => {
        if (
          !isKeyed(input) ||
          !input.whole ||
          input.keyField !== key ||
          !input.structured !== !structured
        ) {
          return Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input), options))
        }
        const held = input.toArray()
        return Effect.flatMap(
          SchemaParser.decodeUnknownEffect(rows)(held, options),
          // cast: the declaration's rows are `S['Type']`, which the decoded values have checked
          decoded =>
            decoded.every((each, index) => each === held[index])
              ? Effect.succeed(input as Keyed<S['Type']>)
              : fromRows(decoded),
        )
      }
    },
    {
      representation: { id: KEYED_ANNOTATION_KEY, payload },
      // What a reader of a path to the list reads (`pathSchema.ts`); how rows are held by their
      // key; and the reading of a state Schema that tells a step where a written value holds a
      // keyed list (`holdsOf`), which a transition calls through the list it finds in its state,
      // so a page with no keyed list keeps neither this module nor that reading: what is known
      // about a keyed list travels with its declaration.
      [KEYED_ANNOTATION_KEY]: {
        field: key,
        structured,
        list: list.ast,
        rows: (rows: ReadonlyArray<unknown>) => keyedFromRows(key, rows, structured),
        holdsOf,
        holdPlanOf,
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
        Schema.link<Keyed<S['Type']>>()(listOf(value, keyDeclaration, payload), {
          decode: SchemaGetter.transformEffect(fromRows),
          encode: SchemaGetter.transform(held => held.toArray()),
        }),
    },
  )
  // A hand-built structured key may read fields other than those it names: its list is checked whole.
  if (structured === undefined || madeByKeyBy.has(structured)) {
    keyedDeclarations.set(declaration.ast.run, { field: key, structured, rowsSince })
  }
  // cast: `decodeTo` keeps the declaration's `Keyed` type and the array's encoded side; the codec's type names them so
  return list.pipe(
    Schema.decodeTo(declaration, {
      decode: SchemaGetter.transformEffect(fromRows),
      encode: SchemaGetter.transform(held => held.toArray()),
    }),
  ) as unknown as KeyedSchema<S, string>
}

/**
 * Look up the element of a keyed list (`Arr.keyed`) whose declared key
 * equals `keyValue`: returns `null` when no element matches or when `list` is
 * `null`. Lowers directly to `Arr.find` + `Eq.is` with no new core operator.
 */
export const byKey: {
  <const V extends ExprInput<never, unknown>>(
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
    const declared = keyDeclarationOfNode(source)
    if (declared === undefined) {
      throw new Error('[metakit] Arr.byKey: the list has no key declared with Arr.keyed')
    }
    const { field, structured } = declared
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
      const read = (name: string): Node.Node => (Reflect.get(each, name) as Path.AnyPath).node
      keyPathNode = structured === undefined ? read(field) : structured.term(read)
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
