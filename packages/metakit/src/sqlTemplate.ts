/**
 * Instance-free SQL template lowering (`lowerUpdateTemplate`,
 * `lowerExprTemplate`) for `@doeixd/metakit/sql/stored`.
 *
 * A template depends only on the definition, dialect, and static target
 * options — never on `input`, `whereId.value`, or `env` values — so one
 * `EvidenceKey` serves every call of the same transition or expression.
 */
import { Option, Result, type SchemaAST } from 'effect'
import type * as Node from './node.js'
import type { ForeignLowerings } from './operationSql.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Front from './passes/front.js'
import * as Path from './path.js'
import { normalizeNegativeZero } from './sqlBuilders.js'
import { singleAstAt } from './sqlCheckExact.js'
import {
  defaultRowPrefix,
  lowerNode,
  lowerPredicate,
  type Sql,
  type SqlDialect,
} from './sqlLowering.js'
import {
  castPostgresArrayValue,
  columnPiece,
  isSqlPiece,
  onlyPiece,
  q,
  rawValuePiece,
  unsupported,
  type Lowered,
} from './sqlPieces.js'
import { exactMatch, exactText, sqliteCollation } from './sqlExact.js'
import { bound, listParameter, PARAMETER_LIMIT, parameterCast, quoteIdentFor } from './sqlRender.js'
import { atNode } from './sqlSource.js'
import { lowerStep, namingTransition, updateGuard } from './sqlStatements.js'
import {
  checkNoValueSpecialization,
  isArrayKind,
  isSlotValue,
  renderSlotPlaceholder,
  resolveInputAst,
  slotKindOfAst,
  slotPiece,
  type SqlParamSlot,
  type SqlTemplate,
} from './sqlTemplateSlots.js'
import {
  asParam,
  defaultColumn,
  renderer,
  type ColumnName,
  type RelationTables,
} from './sqlText.js'
import type { Transition } from './transition.js'

export {
  bindSlots,
  collectEnvSlotPaths,
  slotKindOfAst,
  SqlTemplateSchema,
  type SqlParamSlot,
  type SqlScalarSlotKind,
  type SqlSlotKind,
  type SqlTemplate,
} from './sqlTemplateSlots.js'

const templateRenderer = <D extends SqlDialect>(options: {
  readonly dialect: D
  readonly column: ColumnName
  readonly foreign?: ForeignLowerings | undefined
  readonly table?: string | undefined
  readonly relations?: RelationTables | undefined
}) => {
  const slots: Array<SqlParamSlot> = []
  const { column, render } = renderer({
    dialect: options.dialect,
    column: options.column,
    inline: false,
    foreign: options.foreign,
    table: options.table,
    relations: options.relations,
    onValue: (value, cast, dialect) => {
      const limit = PARAMETER_LIMIT[dialect]
      if (isSlotValue(value)) {
        slots.push(value.slot)
        if (slots.length > limit) {
          return Option.some(
            unsupported(
              `${dialect} binds at most ${limit} parameters in one statement, and this one binds more`,
            ),
          )
        }
        return Option.some(
          Result.succeed(renderSlotPlaceholder(value.slot.kind, cast, dialect, slots.length)),
        )
      }
      slots.push({ _tag: 'Literal', value: asParam(bound(value, dialect)) })
      if (slots.length > limit) {
        return Option.some(
          unsupported(
            `${dialect} binds at most ${limit} parameters in one statement, and this one binds more`,
          ),
        )
      }
      if (listParameter(value, dialect)) return Option.some(Result.succeed('json(?)'))
      const [before, after] = parameterCast(value, cast, dialect)
      const placeholder = dialect === 'postgres' ? `$${slots.length}` : '?'
      return Option.some(Result.succeed(`${before}${placeholder}${after}`))
    },
  })
  return { slots, column, render }
}

const stateRow = Path.of<{ readonly state: object }>().state

/** Where a path of the step's parameters binds from, and the Schema that types it. */
interface ParameterRoot {
  readonly slot: 'Input' | 'Supplied'
  readonly schema: Option.Option<{ readonly ast: SchemaAST.AST }>
}

/** Request accepted by `sqlTarget.capabilities.lowerStepTemplate`. */
export interface StepTemplateRequest {
  readonly table: string
  // any: a transition is invariant in its types, and lowering reads its parts whatever they are
  readonly transition: Transition<any, any, any, any, any>
  readonly whereIdField: Option.Option<string>
  readonly options:
    | {
        readonly dialect?: SqlDialect | undefined
        readonly column?: ColumnName | undefined
        readonly foreign?: ForeignLowerings | undefined
        readonly front?: Front.Front | undefined
      }
    | undefined
}

/** Lower `transition` to a statically typed, instance-free `SqlTemplate<D>`. */
export const lowerUpdateTemplate = <D extends SqlDialect = SqlDialect>(
  request: StepTemplateRequest & {
    readonly options?: { readonly dialect?: D | undefined } | undefined
  },
): Result.Result<SqlTemplate<D>, LowerUnsupportedError> => {
  const { table, transition, whereIdField, options } = request
  // cast: default dialect is `'postgres'` when absent, matching `Sql.toUpdate`.
  const dialect = (options?.dialect ?? 'postgres') as D
  const quotedTable = quoteIdentFor(table, dialect, 'table name')
  if (Result.isFailure(quotedTable)) {
    return namingTransition(transition, Result.fail(quotedTable.failure))
  }
  const front = options?.front ?? Front.standard
  // The input and the supplied values are bound per call; the state is the row.
  const parameterSchema = (read: Node.PathNode): Option.Option<ParameterRoot> => {
    if (read.segments.length < 2) return Option.none()
    switch (read.segments[0]) {
      case 'input':
        return Option.some({ slot: 'Input', schema: transition.inputSchema })
      case 'supplied':
        return Option.some({ slot: 'Supplied', schema: transition.suppliedSchema })
      default:
        return Option.none()
    }
  }
  const isParameterPath = (read: Node.PathNode): boolean => Option.isSome(parameterSchema(read))

  const allNodes: ReadonlyArray<Node.Node> = [
    transition.when.node,
    ...transition.writes.map(write => write.value.node),
    ...transition.emits.flatMap(entry => [
      ...entry.fields.map(([, field]) => field),
      ...Option.toArray(entry.when),
    ]),
  ]
  for (const node of allNodes) {
    const checked = checkNoValueSpecialization(node, isParameterPath)
    if (Result.isFailure(checked)) return namingTransition(transition, Result.fail(checked.failure))
  }

  const resolveParam = (read: Node.PathNode): Option.Option<Lowered> =>
    Option.map(parameterSchema(read), ({ slot, schema }) => {
      const path = read.segments.slice(1)
      const label = Path.format(read.segments)
      const astResult: Result.Result<SchemaAST.AST, LowerUnsupportedError> = Option.match(schema, {
        onSome: each => resolveInputAst(each.ast, path, label),
        onNone: () =>
          Option.match(read.ast, {
            onSome: ast => Result.succeed(ast),
            onNone: () =>
              unsupported(
                `${label}: untyped ${read.segments[0]} path cannot be parameterized in SQL`,
              ),
          }),
      })
      return Result.flatMap(astResult, ast =>
        Result.map(slotKindOfAst(ast, label), kind => slotPiece({ _tag: slot, path, kind })),
      )
    })

  const { slots, column, render } = templateRenderer({
    dialect,
    column: options?.column ?? defaultColumn,
    foreign: options?.foreign,
  })
  const updated = lowerStep(transition, front, {
    dialect,
    rowPrefix: stateRow,
    resolveParam,
  })
  const lowered = Result.flatMap(updated, update => {
    const when = updateGuard(update, dialect)
    const assignments: Array<string> = []
    for (const [target, value, source] of update.sets) {
      const name = column(target)
      if (Result.isFailure(name)) return Result.fail(atNode(name.failure, source))
      const rhs = render(value)
      if (Result.isFailure(rhs)) return Result.fail(rhs.failure)
      assignments.push(`${name.success} = ${rhs.success}`)
    }
    const stateAst = Option.map(transition.stateSchema, schema => schema.ast)
    const where: Result.Result<Sql, LowerUnsupportedError> = Option.match(whereIdField, {
      onNone: () => Result.succeed(when),
      onSome: field => {
        const fieldAst = singleAstAt(stateAst, [field])
        if (Option.isNone(fieldAst)) {
          return unsupported(
            `whereId: "${field}" has no single declared scalar column in the state Schema`,
          )
        }
        return Result.flatMap(slotKindOfAst(fieldAst.value, `whereId "${field}"`), kind => {
          if (isArrayKind(kind)) {
            return unsupported(
              `whereId: "${field}" holds a list, which has no single scalar column`,
            )
          }
          const slot = slotPiece({ _tag: 'WhereId', field, kind })
          const test = (each: Sql) =>
            q`${columnPiece([field])}${sqliteCollation(dialect, kind === 'text')} = ${each}`
          const pinned = exactText(dialect, slot, dialect === 'postgres' && kind === 'text')
          return Result.succeed(q`${exactMatch(test(slot), test(pinned))} AND (${when})`)
        })
      },
    })
    if (Result.isFailure(where)) return Result.fail(where.failure)
    return Result.map(render(where.success), predicate => ({
      dialect,
      text: `UPDATE ${quotedTable.success} SET ${assignments.join(', ')} WHERE ${predicate}`,
      slots,
    }))
  })
  return namingTransition(transition, lowered)
}

/** Lower an expression `node` to a statically typed, instance-free `SqlTemplate<D>`. */
export const lowerExprTemplate = <D extends SqlDialect = SqlDialect>(
  node: Node.Node,
  options: {
    readonly dialect: D
    readonly observe: 'truth' | 'value'
    readonly rowPrefix?: Path.AnyPath | undefined
    readonly column?: ColumnName | undefined
    readonly foreign?: ForeignLowerings | undefined
    readonly table?: string | undefined
    readonly relations?: RelationTables | undefined
    readonly front?: Front.Front | undefined
    readonly hasEnv: boolean
  },
): Result.Result<SqlTemplate<D>, LowerUnsupportedError> => {
  const rowPrefix = options.rowPrefix ?? defaultRowPrefix
  const front = options.front ?? Front.standard
  const isEnvPath = (read: Node.PathNode): boolean =>
    options.hasEnv && !Path.isPrefix(rowPrefix.segments, read.segments) && read.segments.length > 0

  const specChecked = checkNoValueSpecialization(node, isEnvPath)
  if (Result.isFailure(specChecked)) return Result.fail(specChecked.failure)

  const prepared = Front.run(front, node)
  const resolveParam = options.hasEnv
    ? (read: Node.PathNode): Option.Option<Lowered> => {
        if (!isEnvPath(read)) return Option.none()
        const label = Path.format(read.segments)
        return Option.some(
          Option.match(read.ast, {
            onNone: () => unsupported(`${label}: untyped env path cannot be parameterized in SQL`),
            onSome: ast =>
              Result.map(slotKindOfAst(ast, label), kind =>
                slotPiece({ _tag: 'Env', path: read.segments, kind }),
              ),
          }),
        )
      }
    : undefined

  const { slots, render } = templateRenderer({
    dialect: options.dialect,
    column: options.column ?? defaultColumn,
    foreign: options.foreign,
    table: options.table,
    relations: options.relations,
  })
  const at = {
    dialect: options.dialect,
    rowPrefix,
    ...(resolveParam === undefined ? {} : { resolveParam }),
  }
  const lowered =
    options.observe === 'truth'
      ? lowerPredicate(prepared, at, 'toWhere')
      : lowerNode(prepared, { ...at, observe: 'value' })
  const finalized = Result.flatMap(lowered, sql => {
    if (options.observe !== 'value') return Result.succeed(sql)
    if (options.dialect === 'postgres') {
      const only = onlyPiece(sql)
      if (Option.isSome(only) && isSqlPiece('Value')(only.value)) {
        const piece = only.value
        const slotVal = piece.value
        if (isSlotValue(slotVal) && isArrayKind(slotVal.slot.kind) && piece.cast === undefined) {
          return Result.succeed(rawValuePiece(slotVal, 'operand'))
        }
      }
      const arrayCast = castPostgresArrayValue(sql)
      if (Option.isSome(arrayCast)) return arrayCast.value
    }
    return normalizeNegativeZero(options.dialect, prepared, sql, {
      context: 'Sql.toValue',
      leaving: true,
    })
  })
  const rendered = Result.flatMap(finalized, sql => render(sql))
  return Result.isFailure(rendered)
    ? Result.fail(atNode(rendered.failure, node, prepared))
    : Result.succeed({ dialect: options.dialect, text: rendered.success, slots })
}
