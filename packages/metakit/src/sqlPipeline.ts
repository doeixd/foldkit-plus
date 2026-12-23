/**
 * The SQL target's pipelines: an expression through the shared front and the
 * SQL lowering to a parameterized fragment; a transition's step for one input
 * to a guarded `UPDATE`; a Schema's rules to a `CHECK`. `Sql.toWhere`,
 * `toValue`, `toUpdate` and `toCheckPartial` run them, and a stored statement is
 * keyed by their identity (`sqlStoredCompile.ts`).
 */
import { checkReaderOptions } from './optionReads.js'
import { atNode } from './sqlSource.js'
import { Option, Result, SchemaAST, type Schema } from 'effect'
import type * as Node from './node.js'
import type { ForeignLowerings } from './operationSql.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Front from './passes/front.js'
import { thenOver } from './passes/frontOver.js'
import * as Pass from './passes/pass.js'
import * as Pipeline from './passes/pipeline.js'
import * as Target from './passes/target.js'
import type * as Path from './path.js'
import { astOperandKind, ofValue } from './passes/shapeKind.js'
import { membersDroppingChecks } from './absenceShape.js'
import { normalizeNegativeZero } from './sqlBuilders.js'
import { exactMatch, exactValue, sqliteCollation } from './sqlExact.js'
import { termDepthRefusal } from './sqlDepth.js'
import { specializeUnder } from './sqlParameters.js'
import { singleAstAt } from './sqlCheckExact.js'
import { defaultRowPrefix, literal, lowerNode, lowerPredicate, type Sql } from './sqlLowering.js'
import { sameKind } from './sqlOperandKinds.js'
import {
  castPostgresArrayValue,
  columnPiece,
  q,
  sqlLowerPass,
  sqlTargetId,
  unsupportedError,
  type SqlDialect,
} from './sqlPieces.js'
import { quoteIdentFor } from './sqlRender.js'
import {
  askClaims,
  claimUnder,
  lowerCheckPartial,
  lowerUpdate,
  namingTransition,
  totalUnder,
  updateGuard,
  type ClaimOptions,
  type PartialCheck,
} from './sqlStatements.js'
import {
  defaultColumn,
  renderer,
  type ColumnName,
  type RelationTables,
  type SqlFragment,
} from './sqlText.js'
import { lowerUpdateTemplate, type SqlTemplate, type StepTemplateRequest } from './sqlTemplate.js'
import type { Refused, Transition } from './transition.js'

export interface SqlOptions<D extends SqlDialect = SqlDialect> extends ClaimOptions {
  /** Default `postgres`; it also types what the statement binds (`SqlParam`). */
  readonly dialect?: D
  /**
   * The slice of the environment that is the row: a path under it is a
   * column, any other must be given in `env`. Default `row`; `Path.root()`
   * reads every path as a column.
   */
  readonly rowPrefix?: Path.AnyPath
  readonly column?: ColumnName
  readonly env?: Readonly<Record<string, unknown>>
  /**
   * The SQL of each foreign operation called, from `lowerings(...)` in
   * `@doeixd/metakit/operation/sql`; a call it has no lowering of for the
   * dialect is refused by its `id@version`.
   */
  readonly foreign?: ForeignLowerings
  /** The table of the row the predicate is asked of, which a subquery over its related rows names. */
  readonly table?: string
  readonly relations?: RelationTables
  /**
   * The rewrites the term goes through before it is lowered, after it is
   * specialized under `env` (`Front` from `@doeixd/metakit/kit`); default
   * `Front.standard`. A stored statement's key names each of its passes.
   */
  readonly front?: Front.Front
}

/** An expression to lower: its term, the options, and whether it is a `WHERE` (`truth`) or a value. */
interface ExprRequest {
  readonly node: Node.Node
  readonly options: SqlOptions | undefined
  readonly observe: 'truth' | 'value'
}

/** A transition's step for one input, as a guarded `UPDATE` of `table`. */
interface StepRequest {
  readonly table: string
  // any: a transition is invariant in its types, and lowering reads its parts whatever they are
  readonly transition: Transition<any, any, any, any, any>
  readonly input: unknown
  /** The values the transition is supplied, unchecked (`stepAdmits` checks them); absent, none. */
  readonly supplied?: unknown
  /** The column of the key field and the value it must hold, from `whereId`. */
  readonly key: Option.Option<{ readonly field: string; readonly value: unknown }>
  readonly options:
    | ({
        readonly dialect?: SqlDialect
        readonly column?: ColumnName
        readonly foreign?: ForeignLowerings
        readonly front?: Front.Front
      } & ClaimOptions)
    | undefined
}

/** A Schema's rules, as a `CHECK`. */
interface CheckRequest {
  readonly schema: Schema.Top
  readonly dialect: SqlDialect
  readonly column: ColumnName
}

type Rewritten = ExprRequest & {
  readonly original?: Node.Node
  /** Why the term is not specialized: an `env` value no `Lit` holds, which the lowering refuses. */
  readonly refused?: string
}
const withNode = (request: Rewritten, node: Node.Node): Rewritten =>
  node === request.node ? request : { ...request, node, original: request.original ?? request.node }

/**
 * Specialize the term under `env` where it is given, before the front's own
 * rewrites (`specializeUnder`). A symbol among the values the term reads is
 * refused by name when lowered, before the front keys the `Lit` holding it.
 */
const specializeExprPass = Pass.rewrite<ExprRequest>({
  id: 'metakit.sql.specialize',
  version: 2,
  rewrite: (request: Rewritten) => {
    const env = request.options?.env
    if (env === undefined) return request
    const asked = checkReaderOptions(request.options, 'implementations')
    return Result.match(
      asked.ok ? specializeUnder(env, request.node, asked) : Result.fail(asked.refusal.message),
      {
        onSuccess: node => withNode(request, node),
        onFailure: refused => ({ ...request, refused }),
      },
    )
  },
})

const lowerExprPass = Pass.sync<ExprRequest, SqlFragment, LowerUnsupportedError>({
  ...sqlLowerPass,
  kind: 'lower',
  run: ({ node, original = node, options, observe, refused }: Rewritten) => {
    if (refused !== undefined) return Result.fail(unsupportedError(refused, original))
    const asked = askClaims(options)
    if (Result.isFailure(asked)) return Result.fail(asked.failure)
    const dialect = options?.dialect ?? 'postgres'
    const { params, render } = renderer({
      dialect,
      column: options?.column ?? defaultColumn,
      inline: false,
      foreign: options?.foreign,
      table: options?.table,
      relations: options?.relations,
    })
    const total = totalUnder(asked.success)
    const claim = claimUnder(asked.success)
    const at = { dialect, rowPrefix: options?.rowPrefix ?? defaultRowPrefix, total, claim }
    const lowered =
      observe === 'truth'
        ? lowerPredicate(node, at, 'toWhere')
        : lowerNode(node, { ...at, observe })
    const finalized = Result.flatMap(lowered, sql => {
      if (observe !== 'value') return Result.succeed(sql)
      if (dialect === 'postgres') {
        const arrayCast = castPostgresArrayValue(sql)
        if (Option.isSome(arrayCast)) return arrayCast.value
      }
      // A column may keep `-0.0`; normalize a number that may be `-0` and refuse unknown kinds.
      return normalizeNegativeZero(dialect, node, sql, { context: 'Sql.toValue', leaving: true })
    })
    const rendered = Result.flatMap(finalized, sql => render(sql))
    return Result.isFailure(rendered)
      ? Result.fail(atNode(rendered.failure, original, node))
      : Result.succeed({ text: rendered.success, params })
  },
})

/**
 * The step's `UPDATE`. It checks the input and the supplied values against
 * the transition's Schemas first (`Refused`), then runs the front
 * specializing under them, since the front needs the values the checks admit.
 */
const lowerStepPass = Pass.sync<StepRequest, SqlFragment, LowerUnsupportedError | Refused>({
  ...sqlLowerPass,
  kind: 'lower',
  run: ({ table, transition, input, supplied, key, options }) => {
    const asked = askClaims(options)
    if (Result.isFailure(asked)) return namingTransition(transition, Result.fail(asked.failure))
    const dialect = options?.dialect ?? 'postgres'
    const quotedTable = quoteIdentFor(table, dialect, 'table name')
    if (Result.isFailure(quotedTable))
      return namingTransition(transition, Result.fail(quotedTable.failure))
    const { params, column, render } = renderer({
      dialect,
      column: options?.column ?? defaultColumn,
      inline: false,
      foreign: options?.foreign,
    })
    const total = totalUnder(asked.success)
    const front = options?.front ?? Front.standard
    const updated = lowerUpdate(transition, input, supplied, dialect, total, front, asked.success)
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
      // whereId is a selector and a runtime key, with no expression node.
      const stateAst = Option.map(transition.stateSchema, schema => schema.ast)
      const where: Result.Result<Sql, LowerUnsupportedError> = Option.match(key, {
        onNone: () => Result.succeed(when),
        // A key that holds null is the row's key as evaluation compares it, where null equals null.
        onSome: ({ field, value }) => {
          const fieldAst = singleAstAt(stateAst, [field])
          if (Option.isNone(fieldAst)) {
            return Result.fail(
              unsupportedError(
                `whereId: "${field}" has no single declared scalar column in the state Schema`,
              ),
            )
          }
          if (
            membersDroppingChecks(fieldAst.value).some(
              member => SchemaAST.isObjects(member) || SchemaAST.isArrays(member),
            )
          ) {
            return Result.fail(
              unsupportedError(
                `whereId: "${field}" holds a struct or list, which has no single scalar column`,
              ),
            )
          }
          const checked = sameKind('whereId', [
            [field, astOperandKind(fieldAst.value)],
            [String(value), ofValue(value)],
          ])
          if (Result.isFailure(checked)) return Result.fail(checked.failure)
          const key = columnPiece([field])
          return Result.map(
            value === null || value === undefined
              ? Result.succeed(q`${key} IS NULL`)
              : Result.map(literal(value), bound => {
                  const test = (each: Sql) =>
                    q`${key}${sqliteCollation(dialect, typeof value === 'string')} = ${each}`
                  return exactMatch(test(bound), test(exactValue(dialect, bound)))
                }),
            test => q`${test} AND (${when})`,
          )
        },
      })
      if (Result.isFailure(where)) return Result.fail(where.failure)
      return Result.map(render(where.success), predicate => ({
        text: `UPDATE ${quotedTable.success} SET ${assignments.join(', ')} WHERE ${predicate}`,
        params,
      }))
    })
    return namingTransition(transition, lowered)
  },
})

/** A transition's step lowered to an instance-free, statically typed `SqlTemplate`. */
const lowerStepTemplatePass = Pass.sync<StepTemplateRequest, SqlTemplate, LowerUnsupportedError>({
  ...sqlLowerPass,
  kind: 'lower',
  run: request => lowerUpdateTemplate(request),
})

/** The ending that emits SQL text (a `SqlTemplate` or rendered SQL string). */
const renderSqlTextPass = Pass.sync<SqlTemplate, SqlTemplate>({
  id: 'metakit.sql.text',
  version: 2,
  kind: 'emit',
  run: template => Result.succeed(template),
})

/** A Schema's rules as one `CHECK (...)` clause, and every check it could not write. */
const lowerCheckPass = Pass.sync<CheckRequest, PartialCheck<string>, LowerUnsupportedError>({
  ...sqlLowerPass,
  kind: 'lower',
  run: ({ schema, dialect, column }) => {
    const { render } = renderer({ dialect, column, inline: true })
    return Result.flatMap(lowerCheckPartial(schema, dialect), ({ sql, omitted }) =>
      Result.map(render(sql), clause => ({ sql: `CHECK (${clause})`, omitted })),
    )
  },
})

/**
 * A term deeper than SQL lowers is refused before any pass recurses into it
 * (`termDepthRefusal`): the front, the specialization and the lowering each
 * recurse once per level.
 */
const depthPass = <R>(terms: (request: R) => ReadonlyArray<Node.Node>) =>
  Pass.sync<R, R, LowerUnsupportedError>({
    id: 'metakit.sql.depth',
    version: 2,
    kind: 'rewrite',
    run: request => {
      for (const term of terms(request)) {
        const deep = termDepthRefusal(term)
        if (Option.isSome(deep)) return Result.fail(deep.value)
      }
      return Result.succeed(request)
    },
  })

const exprDepthPass = depthPass((request: ExprRequest) => [request.node])
const stepDepthPass = depthPass((request: StepRequest) => Front.transitionTerms(request.transition))
const stepTemplateDepthPass = depthPass((request: StepTemplateRequest) =>
  Front.transitionTerms(request.transition),
)

const pipelinesFor = (front: Front.Front) => ({
  expr: Pipeline.start(exprDepthPass).pipe(
    Pipeline.andThen(specializeExprPass),
    thenOver(
      front,
      (alone, request: ExprRequest) => withNode(request, Front.run(alone, request.node)),
      request => [request.node],
    ),
    Pipeline.andThen(lowerExprPass),
  ),
  step: Pipeline.start(stepDepthPass).pipe(
    thenOver(
      front,
      (alone, request: StepRequest) => {
        const transition = Front.transition(alone, request.transition)
        return transition === request.transition ? request : { ...request, transition }
      },
      request => Front.transitionTerms(request.transition),
    ),
    Pipeline.andThen(lowerStepPass),
  ),
  stepTemplate: Pipeline.start(stepTemplateDepthPass).pipe(
    thenOver(
      front,
      (alone, request: StepTemplateRequest) => {
        const transition = Front.transition(alone, request.transition)
        return transition === request.transition ? request : { ...request, transition }
      },
      request => Front.transitionTerms(request.transition),
    ),
    Pipeline.andThen(lowerStepTemplatePass),
  ),
})

const built = new WeakMap<Front.Front, ReturnType<typeof pipelinesFor>>() // state: each front's pipelines, built on its first use

/**
 * The expression and step pipelines for `front`: the term specialized under
 * the parameters it is given (an expression) and then run through each of
 * `front`'s passes, which a stored statement's key names, then lowered.
 */
export const sqlPipelines = (front: Front.Front): ReturnType<typeof pipelinesFor> => {
  const found = built.get(front)
  if (found !== undefined) return found
  const pipelines = pipelinesFor(front)
  built.set(front, pipelines)
  return pipelines
}

export const sqlCheckPipeline = Pipeline.start(lowerCheckPass)

/**
 * The SQL target: an expression as a `WHERE` predicate or a value, a step as a
 * guarded `UPDATE`, a Schema as a `CHECK`, each as SQL text with its
 * parameters. Its output imports nothing; the database runs it.
 */
export const sqlTarget = Target.make({
  id: sqlTargetId,
  capabilities: {
    lowerExpr: (front: Front.Front = Front.standard) => sqlPipelines(front).expr,
    lowerStep: (front: Front.Front = Front.standard) => sqlPipelines(front).step,
    lowerStepTemplate: (front: Front.Front = Front.standard) => sqlPipelines(front).stepTemplate,
    checkSchema: sqlCheckPipeline,
  },
  endings: { text: renderSqlTextPass },
  runtime: [],
})
