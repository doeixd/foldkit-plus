/** A structured keyed list held as one SQL table, with an indexed equality per key column. */
import { atNode } from './sqlSource.js'
import { Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf, admission } from './build.js'
import { kindOfAst } from './artifactKinds.js'
import { domainOfAst } from './domain/annotation.js'
import type { SelectedKey, Selection, StructuredKey } from './keySelection.js'
import type { Keyed } from './keyed.js'
import { pinOf } from './keyedPin.js'
import { isKeyedCheckId, keyedListOf } from './pathSchema.js'
import * as Node from './node.js'
import { keyDeclarationOfAst } from './keyDeclaration.js'
import { keyDeclarationOfNode } from './ops/arrKeyed.js'
import { run as runFront, standard, type Front } from './passes/front.js'
import { specializingFront } from './passes/specialize.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Path from './path.js'
import { membersDroppingChecks } from './absenceShape.js'
import { isInteger } from './schemaAdmits.js'
import { defaultRowPrefix, lowerKept, lowerNode, lowerPredicate } from './sqlLowering.js'
import { holdsSymbol, joined, q, unsupported, type Sql, type SqlDialect } from './sqlPieces.js'
import { foldRefusal } from './sqlRelatedRows.js'
import { columnKey } from './sqlIdent.js'
import { quoteIdentFor } from './sqlRender.js'
import { suppliedOf, updateGuard, type SuppliedOptionsArgs } from './sqlStatements.js'
import { defaultColumn, renderer, type SqlFragment } from './sqlText.js'
import type { NoSupplied, Refused, Transition } from './transition.js'
import { owedBeyond, owedReason } from './transitionOwed.js'
import { ownTransition } from './transitionMade.js'

type Outcome<A> = Result.Result<A, LowerUnsupportedError>

interface Column {
  readonly path: ReadonlyArray<string>
  readonly ast: SchemaAST.AST
  readonly kind: 'text' | 'number' | 'boolean'
  readonly id: IdColumns | undefined
}

interface IdColumns {
  readonly path: ReadonlyArray<string>
  readonly ast: SchemaAST.AST
  readonly entity: string
}

// Keyed DDL checks the table declaration and its Schemas, which have no expression nodes.
const columnsOf = (
  ast: SchemaAST.AST,
  path: ReadonlyArray<string>,
  parentId?: IdColumns,
): Outcome<ReadonlyArray<Column>> => {
  const refused = () =>
    unsupported(`the field "${Path.format(path)}" has no required scalar column in a keyed table`)
  if (absenceOf(ast).declaresAbsence || ast.encoding !== undefined || SchemaAST.isDeclaration(ast))
    return refused()
  const domain = Option.getOrUndefined(domainOfAst(ast))
  const id =
    parentId ??
    (path.length > 0 && domain?.kind === 'id' ? { ast, path, entity: domain.entity } : undefined)
  if (SchemaAST.isObjects(ast) && ast.indexSignatures.length === 0) {
    return Result.map(
      Result.all(
        ast.propertySignatures.map(({ name, type }) =>
          typeof name === 'string' ? columnsOf(type, [...path, name], id) : refused(),
        ),
      ),
      fields => fields.flat(),
    )
  }
  if (SchemaAST.isArrays(ast) && ast.rest.length === 0) {
    return Result.map(
      Result.all(
        ast.elements.map((element, index) => columnsOf(element, [...path, String(index)], id)),
      ),
      fields => fields.flat(),
    )
  }
  const kind = kindOfAst(ast)
  if (kind !== 'text' && kind !== 'number' && kind !== 'boolean') return refused()
  const members = membersDroppingChecks(ast)
  if (SchemaAST.isUnion(ast) && members.length !== ast.types.length) return refused()
  if (
    kind === 'number' &&
    !members.every(
      part => isInteger(part) || (SchemaAST.isLiteral(part) && Number.isSafeInteger(part.literal)),
    )
  ) {
    return refused()
  }
  return Result.succeed([{ path, ast, kind, id }])
}

const plan: unique symbol = Symbol('keyed SQL table')
declare const keyType: unique symbol

/** The DDL and ordered scan of a structured key. Pass it to `toKeyWhere` or `toKeyedUpdate`. */
export interface KeyedSqlTable<Q extends Selection, D extends SqlDialect> {
  readonly create: string
  readonly orderBy: string
  readonly [keyType]?: Q
  readonly [plan]: {
    readonly table: string
    readonly quotedTable: string
    readonly dialect: D
    readonly key: StructuredKey
    readonly columns: ReadonlyMap<string, Column>
    readonly keyColumns: ReadonlyArray<readonly [keyPath: ReadonlyArray<string>, column: string]>
  }
}

/** Lower an `Arr.keyed` declaration to a table with its key columns in selector order. */
export const toKeyedTable = <Row, Q extends Selection, D extends SqlDialect>(
  table: string,
  schema: Schema.Schema<Keyed<Row, string, Q>>,
  options: {
    readonly dialect: D
    readonly collation?: Readonly<Partial<Record<keyof Row & string, string>>>
    readonly references?: ReadonlyArray<
      readonly [id: Schema.Top, target: { readonly table: string; readonly column?: string }]
    >
  },
): Outcome<KeyedSqlTable<Q, D>> => {
  const list = Option.getOrUndefined(Path.keyedListOf(schema.ast))
  const key = keyDeclarationOfAst(schema.ast)?.structured
  if (list === undefined || key === undefined)
    return unsupported('a SQL keyed table needs an Arr.keyed declaration with Key.by')
  const row = list.list.rest[0]!
  const all = columnsOf(row, [])
  if (Result.isFailure(all)) return Result.fail(all.failure)
  const { dialect, collation, references = [] } = options
  const quotedTable = quoteIdentFor(table, dialect, 'table name')
  if (Result.isFailure(quotedTable)) return Result.fail(quotedTable.failure)
  const exact = dialect === 'postgres' ? 'C' : 'BINARY'
  const { shape } = key
  const selected: ReadonlyArray<readonly [segments: ReadonlyArray<string>, field: string]> =
    'field' in shape
      ? [[[], shape.field]]
      : 'tuple' in shape
        ? shape.tuple.map((field, index) => [[String(index)], field])
        : shape.struct.map(([name, field]) => [[name], field])
  const byField = new Map<string, Column[]>()
  for (const column of all.success) {
    const field = column.path[0]!
    const columns = byField.get(field)
    if (columns === undefined) byField.set(field, [column])
    else columns.push(column)
  }
  const keyColumns = selected.flatMap(([path, field]) =>
    (byField.get(field) ?? []).map(
      column => [[...path, ...column.path.slice(1)], defaultColumn(column.path)] as const,
    ),
  )
  const primary = new Set(keyColumns.map(([, name]) => name))
  if (keyColumns.length === 0 || primary.size !== keyColumns.length) {
    return unsupported('the structured key must declare distinct primary key columns')
  }
  const columns = new Map<string, Column>()
  const seenColumnKeys = new Set<string>()
  const declarations: string[] = []
  for (const column of all.success) {
    const quotedCol = quoteIdentFor(column.path.join('_'), dialect, 'column name')
    if (Result.isFailure(quotedCol)) return Result.fail(quotedCol.failure)
    const name = quotedCol.success
    const colKey = columnKey(name, dialect)
    if (seenColumnKeys.has(colKey))
      return unsupported(`more than one row field maps to the column ${name}`)
    seenColumnKeys.add(colKey)
    columns.set(name, column)
    const keyPart = primary.has(name)
    const field = column.path[0]!
    const given: unknown =
      collation !== undefined && Object.hasOwn(collation, field)
        ? Reflect.get(collation, field)
        : undefined
    if (keyPart && column.kind === 'text' && given !== undefined && given !== exact) {
      return unsupported(
        `the key column ${name} has collation ${String(given)}; ${dialect} needs ${exact} for code-point order`,
      )
    }
    const type = column.kind === 'text' ? 'TEXT' : column.kind === 'boolean' ? 'BOOLEAN' : 'BIGINT'
    const order = keyPart && column.kind === 'text' ? ` COLLATE "${exact}"` : ''
    declarations.push(`${name} ${type}${order} NOT NULL`)
  }
  const foreign: string[] = []
  const ids = new Map<IdColumns, Column[]>()
  for (const [, name] of keyColumns) {
    const column = columns.get(name)!
    if (column.id === undefined) continue
    const parts = ids.get(column.id)
    if (parts === undefined) ids.set(column.id, [column])
    else parts.push(column)
  }
  for (const [id, parts] of ids) {
    const columns = parts.map(part => defaultColumn(part.path))
    const target = references.find(([schema]) => schema.ast === id.ast)?.[1]
    if (target === undefined)
      return unsupported(
        `the key columns ${columns.join(', ')} need the SQL table of their ${id.entity} Id`,
      )
    const composite = parts[0]!.path.length > id.path.length
    if (composite && target.column !== undefined)
      return unsupported(`the ${id.entity} Id references more than one column`)
    const quotedRefTable = quoteIdentFor(target.table, dialect, 'referenced table name')
    if (Result.isFailure(quotedRefTable)) return Result.fail(quotedRefTable.failure)
    const referencedRes: Result.Result<ReadonlyArray<string>, LowerUnsupportedError> = composite
      ? Result.all(
          parts.map(part =>
            quoteIdentFor(
              part.path.slice(id.path.length).join('_'),
              dialect,
              'referenced column name',
            ),
          ),
        )
      : Result.map(quoteIdentFor(target.column ?? 'id', dialect, 'referenced column name'), col => [
          col,
        ])
    if (Result.isFailure(referencedRes)) return Result.fail(referencedRes.failure)
    foreign.push(
      `FOREIGN KEY (${columns.join(', ')}) REFERENCES ${quotedRefTable.success} (${referencedRes.success.join(', ')})`,
    )
  }
  const names = [...primary].join(', ')
  const definition = [...declarations, `PRIMARY KEY (${names})`, ...foreign]
  return Result.succeed({
    create: `CREATE TABLE ${quotedTable.success} (${definition.join(', ')})`,
    orderBy: `ORDER BY ${names}`,
    [plan]: { table, quotedTable: quotedTable.success, dialect, key, columns, keyColumns },
  })
}

// A direct lookup takes a runtime key. Only a pinned update has a source term for it.
const predicate = <Q extends Selection, D extends SqlDialect>(
  table: KeyedSqlTable<Q, D>,
  given: unknown,
  front: Front = standard,
): Outcome<Sql> => {
  const declared = table[plan]
  // The columns are bound from the text the key was admitted as, never from the caller's key read again.
  const key = declared.key.decode(declared.key.encode(given))
  if (key === undefined) return unsupported('the pin has no value admitted by the structured key')
  const tests: Sql[] = []
  for (const [path, column] of declared.keyColumns) {
    const part = Node.Lit({ value: Option.getOrNull(Path.get(Path.make(path), key)) })
    const term = lowerNode(runFront(front, part), {
      dialect: declared.dialect,
      rowPrefix: defaultRowPrefix,
      observe: 'value',
    })
    if (Result.isFailure(term)) return term
    tests.push(q`${column} = ${term.success}`)
  }
  return Result.succeed(joined(tests, ' AND '))
}

/** Equality on each primary key column, running the front on each scalar key part. */
export const toKeyWhere = <Q extends Selection, D extends SqlDialect>(
  table: KeyedSqlTable<Q, D>,
  key: NoInfer<SelectedKey<Q>>,
  options?: { readonly front?: Front },
): Outcome<SqlFragment<D>> => {
  const { render, params } = renderer({
    dialect: table[plan].dialect,
    column: defaultColumn,
    // `toKeyedTable` holds each column to one field, and the statement names them by its table.
    rows: [],
    inline: false,
  })
  return Result.map(Result.flatMap(predicate(table, key, options?.front), render), text => ({
    text,
    params,
  }))
}

/**
 * Whether the state Schema checks more of the keyed list at `field` than each
 * row's columns do: a check of the state, of the list (beyond its keys, which
 * the table holds distinct) or of a row. The step checks the whole state it
 * leaves, and a keyed update states only each column's own
 * Schema, so it declines such a Schema.
 */
const checkedAboveColumns = (state: SchemaAST.AST, field: string): boolean => {
  const root = SchemaAST.toType(state)
  if (!SchemaAST.isObjects(root) || root.checks !== undefined) return true
  const list = root.propertySignatures.find(property => property.name === field)
  if (list === undefined) return true
  const keyed = keyedListOf(SchemaAST.toType(list.type))
  if (Option.isNone(keyed)) return true
  const { elements, rest, checks } = keyed.value.list
  // A group is not read into: it counts as a check of its own.
  if ((checks ?? []).some(check => !isKeyedCheckId(check.annotations?.representation?.id))) {
    return true
  }
  return [...elements, ...rest].some(row => {
    const type = SchemaAST.toType(row)
    return !SchemaAST.isObjects(type) || type.checks !== undefined
  })
}

/**
 * Lower a transition's one pinned patch of this list to an indexed `UPDATE`.
 * A transition that declares supplied values takes them as `options.supplied`,
 * typed by it; an input or supplied value its Schema refuses is `Refused`.
 */
export const toKeyedUpdate = <
  State,
  Input,
  Emit,
  Q extends Selection,
  D extends SqlDialect = 'postgres',
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  table: KeyedSqlTable<Q, D>,
  given: Transition<State, Input, Emit, Supplied, InputServices>,
  input: NoInfer<Input>,
  ...[options]: SuppliedOptionsArgs<Supplied, { readonly front?: Front }>
): Result.Result<SqlFragment<D>, LowerUnsupportedError | Refused> => {
  const transition = ownTransition(given)
  const admittedInput = admission(transition, 'Input', input)
  if (Result.isFailure(admittedInput)) return Result.fail(admittedInput.failure)
  if (holdsSymbol(admittedInput.success)) {
    return unsupported('the input holds a symbol, which is not a value a column holds')
  }
  // Write count and emissions are properties of the step as a whole.
  if (transition.emits.length > 0 || transition.writes.length !== 1) {
    return unsupported('a SQL keyed update needs one write with no emitted records')
  }
  const supplied = suppliedOf(options)
  if (Result.isFailure(supplied)) return Result.fail(supplied.failure)
  const admittedSupplied = admission(transition, 'Supplied', supplied.success ?? {})
  if (Result.isFailure(admittedSupplied)) return Result.fail(admittedSupplied.failure)
  if (holdsSymbol(admittedSupplied.success)) {
    return unsupported('a supplied value holds a symbol, which is not a value a column holds')
  }
  const { value, target } = transition.writes[0]!
  const node = value.node
  if (
    !Node.$is('Rows')(node) ||
    node.fold.id !== 'patch' ||
    !Node.RowsOver.$is('List')(node.over)
  ) {
    return unsupported('a SQL keyed update needs a patch pinned by the structured key', node)
  }
  const refused = foldRefusal(node)
  if (Option.isSome(refused)) return unsupported(refused.value, node)
  const source = node.over.list
  const declared = table[plan]
  if (
    !Node.$is('Path')(source) ||
    source.bound !== undefined ||
    !Option.exists(source.ast, SchemaAST.isArrays) ||
    !Path.isPrefix(['state', ...target], source.segments) ||
    source.segments.length !== target.length + 1 ||
    keyDeclarationOfNode(source)?.structured !== declared.key
  ) {
    return unsupported('a SQL keyed update must patch the table’s declared list in place', source)
  }
  if (target.length !== 1)
    return unsupported('a SQL keyed update needs a list directly in the state', source)
  if (
    Option.exists(transition.stateSchema, schema => checkedAboveColumns(schema.ast, target[0]!))
  ) {
    return unsupported(
      'a SQL keyed update under a state Schema that checks more than each column (the state, the list or a row): SQL does not state that check',
      source,
    )
  }
  // A carried Schema (a lifted child's) is checked too; this update states only the columns'.
  const owed = owedBeyond(transition, ['state', 'input', 'supplied'])
  if (Option.isSome(owed)) return unsupported(owedReason(owed.value), source)
  if (transition.carried.length > 0) {
    return unsupported(
      'a SQL keyed update of a step that keeps a Schema at a place (a lifted child’s): SQL does not state its check',
      source,
    )
  }
  const pin = pinOf(node, declared.key)
  if (Option.isNone(pin) || !pin.value.exact || pin.value.negated) {
    return unsupported(
      'a SQL keyed update needs equality on every part of the structured key',
      node,
    )
  }
  const front = specializingFront(
    { partial: { input: admittedInput.success, supplied: admittedSupplied.success } },
    options?.front,
  )
  const held = runFront(front, pin.value.value)
  if (!Node.$is('Lit')(held) || Node.isRefusal(held.value)) {
    return unsupported('a SQL keyed update needs a key computable from the input', pin.value.value)
  }
  const match = predicate(table, held.value)
  if (Result.isFailure(match)) return Result.fail(atNode(match.failure, pin.value.value, held))
  const at = { dialect: declared.dialect, rowPrefix: defaultRowPrefix }
  const when = runFront(front, transition.when.node)
  const guard = lowerPredicate(when, at, 'transition.when')
  if (Result.isFailure(guard)) return Result.fail(atNode(guard.failure, transition.when.node, when))
  const { render, params } = renderer({
    dialect: declared.dialect,
    column: defaultColumn,
    // `toKeyedTable` holds each column to one field, and the statement names them by its table.
    rows: [],
    inline: false,
  })
  const assignments: string[] = []
  const refusal: Sql[] = []
  for (const [field, body] of node.set) {
    // The step reads a key part's write as a removal and an insertion, leaving the rows whose key
    // refers to the old one as they were; an UPDATE of the column is refused by their foreign key,
    // which has no ON UPDATE action, so the lowering refuses where the database would throw.
    if (declared.key.fields.includes(field)) {
      return unsupported(
        `the keyed write of "${field}" writes a part of the key, which SQL cannot move as the step does`,
        body,
      )
    }
    const column = defaultColumn([field])
    const destination = declared.columns.get(column)
    if (destination === undefined)
      return unsupported(`the patch field "${field}" has no scalar SQL column`, body)
    const term = Node.mapPaths(runFront(front, body), path =>
      path.bound === node.binder
        ? Node.Path({
            segments: ['row', ...path.segments],
            ast: path.ast,
            // `row` carries no Schema; the element's positions keep their forms.
            ...Node.placedRead(Node.SLICE_FORMS, path),
          })
        : path,
    )
    if (Node.$is('Lit')(term)) {
      if (!Schema.is(Schema.make(destination.ast))(term.value)) {
        return unsupported(`the keyed write of ${column} does not fit its SQL column`, body)
      }
    } else if (
      !Node.$is('Path')(term) ||
      term.segments[0] !== 'row' ||
      declared.columns.get(defaultColumn(term.segments.slice(1)))?.ast !== destination.ast
    ) {
      return unsupported(
        `the keyed write of ${column} must be known from the input or copied from a column of the same Schema`,
        body,
      )
    }
    const kept = lowerKept(term, at, `the keyed write of ${column}`)
    if (Result.isFailure(kept)) return Result.fail(atNode(kept.failure, body, term))
    const value = render(kept.success.value)
    if (Result.isFailure(value)) return Result.fail(atNode(value.failure, body, term))
    assignments.push(`${column} = ${value.success}`)
    if (kept.success.refused.length > 0) refusal.push(kept.success.refused)
  }
  const where = updateGuard(
    {
      when: q`${match.success} AND (${guard.success})`,
      refused: joined(refusal, ' OR '),
      sets: [],
    },
    declared.dialect,
  )
  return Result.map(
    Result.mapError(render(where), error => atNode(error, transition.when.node, when)),
    text => ({
      text: `UPDATE ${declared.quotedTable} SET ${assignments.join(', ')} WHERE ${text}`,
      params,
    }),
  )
}
