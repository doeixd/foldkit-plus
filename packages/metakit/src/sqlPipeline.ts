/**
 * The SQL pipelines, for any form of SQL: an expression through the shared
 * front and the SQL lowering, and a transition's step for one input as a
 * guarded `UPDATE`. `pipelinesOf` builds them for a form, which says how the
 * pieces are written: as text (`sqlTextPipeline.ts`), or as a library's
 * values (`sqlWriter.ts`). It imports neither form, so a page of one holds
 * none of the other.
 */
import { checkReaderOptions } from './optionReads.js'
import { atNode } from './sqlSource.js'
import { Option, Result, SchemaAST } from 'effect'
import type * as Node from './node.js'
import type { ForeignLowerings } from './operationSql.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Front from './passes/front.js'
import * as DefinitionFront from './passes/frontDefinition.js'
import { thenOver } from './passes/frontOver.js'
import * as Pass from './passes/pass.js'
import * as Pipeline from './passes/pipeline.js'
import * as Path from './path.js'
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
  unsupportedError,
  type SqlDialect,
} from './sqlPieces.js'
import { isNull } from './sqlNull.js'
import {
  askClaims,
  claimUnder,
  lowerUpdate,
  namingTransition,
  totalUnder,
  updateGuard,
  type ClaimOptions,
} from './sqlStatements.js'
import type { ParameterOptions } from './sqlBinding.js'
import { rowsOfSchema, rowsOfTerm, type RowSchema } from './sqlPresence.js'
import type { ColumnName, RelationTables } from './sqlText.js'
import type { Refused, Transition } from './transition.js'
import { ownTransition } from './transitionMade.js'

export interface SqlOptions<D extends SqlDialect = SqlDialect>
  extends ClaimOptions, ParameterOptions {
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

/** The options every form reads. */
export type SharedOptions = Pick<
  SqlOptions,
  | 'dialect'
  | 'rowPrefix'
  | 'env'
  | 'foreign'
  | 'front'
  | 'parameterLimit'
  | 'rewritePolicy'
  | 'implementations'
>

/** An expression to lower: its term, the options, and whether it is a `WHERE` (`truth`) or a value. */
export interface ExprRequest<Options extends SharedOptions | undefined = SqlOptions | undefined> {
  readonly node: Node.Node
  readonly options: Options
  readonly observe: 'truth' | 'value'
}

/** A transition's step for one input, as a guarded `UPDATE` of `table`. */
export interface StepRequest<
  Table = string,
  Options extends SharedOptions | undefined = StepOptions | undefined,
> {
  readonly table: Table
  // any: a transition is invariant in its types, and lowering reads its parts whatever they are
  readonly transition: Transition<any, any, any, any, any>
  readonly input: unknown
  /** The values the transition is supplied, unchecked (`stepAdmits` checks them); absent, none. */
  readonly supplied?: unknown
  /** The column of the key field and the value it must hold, from `whereId`. */
  readonly key: Option.Option<{ readonly field: string; readonly value: unknown }>
  readonly options: Options
}
export type StepOptions = Pick<
  SqlOptions,
  | 'dialect'
  | 'column'
  | 'foreign'
  | 'front'
  | 'parameterLimit'
  | 'rewritePolicy'
  | 'implementations'
>

/** One statement being written: how its pieces and columns are, and what it comes to. */
interface Writing<Column, Out> {
  readonly column: (segments: ReadonlyArray<string>) => Result.Result<Column, LowerUnsupportedError>
  readonly render: (sql: Sql) => Result.Result<Out, LowerUnsupportedError>
}

/** A form of SQL: how it opens a statement, and what it makes of the parts written. */
export interface SqlForm<
  Table,
  Options extends SharedOptions | undefined,
  StepOptions extends SharedOptions | undefined,
  Column,
  Out,
  Fragment,
  Update,
> {
  /** `rows` are the Schemas of the rows it reads (`rowsOfTerm`, `rowsOfSchema`). */
  readonly expr: (
    options: Options,
    dialect: SqlDialect,
    rows: ReadonlyArray<RowSchema>,
  ) => Writing<Column, Out> & { readonly finish: (written: Out) => Fragment }
  readonly step: (
    table: Table,
    options: StepOptions,
    dialect: SqlDialect,
    rows: ReadonlyArray<RowSchema>,
  ) => Result.Result<
    Writing<Column, Out> & {
      readonly finish: (sets: ReadonlyArray<readonly [Column, Out]>, where: Out) => Update
    },
    LowerUnsupportedError
  >
}

type Rewritten<Options extends SharedOptions | undefined> = ExprRequest<Options> & {
  readonly original?: Node.Node
  /** Why the term is not specialized: an `env` value no `Lit` holds, which the lowering refuses. */
  readonly refused?: string
}
const withNode = <Options extends SharedOptions | undefined>(
  request: Rewritten<Options>,
  node: Node.Node,
): Rewritten<Options> =>
  node === request.node ? request : { ...request, node, original: request.original ?? request.node }

/**
 * Specialize the term under `env` where it is given, before the front's own
 * rewrites (`specializeUnder`). A symbol among the values the term reads is
 * refused by name when lowered, before the front keys the `Lit` holding it.
 */
const specializeExprPass = <Options extends SharedOptions | undefined>() =>
  Pass.rewrite<ExprRequest<Options>>({
    id: 'metakit.sql.specialize',
    version: 2,
    rewrite: (request: Rewritten<Options>) => {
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

const lowerExprPass = <
  Table,
  Options extends SharedOptions | undefined,
  Steps extends SharedOptions | undefined,
  Column,
  Out,
  Fragment,
  Update,
>(
  form: SqlForm<Table, Options, Steps, Column, Out, Fragment, Update>,
) =>
  Pass.sync<ExprRequest<Options>, Fragment, LowerUnsupportedError>({
    ...sqlLowerPass,
    kind: 'lower',
    run: ({ node, original = node, options, observe, refused }: Rewritten<Options>) => {
      if (refused !== undefined) return Result.fail(unsupportedError(refused, original))
      const asked = askClaims(options)
      if (Result.isFailure(asked)) return Result.fail(asked.failure)
      const dialect = options?.dialect ?? 'postgres'
      const rowPrefix = options?.rowPrefix ?? defaultRowPrefix
      const { render, finish } = form.expr(
        options,
        dialect,
        rowsOfTerm(node, Path.segmentsOf(rowPrefix)),
      )
      const total = totalUnder(asked.success)
      const claim = claimUnder(asked.success)
      const at = { dialect, rowPrefix, total, claim }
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
        : Result.succeed(finish(rendered.success))
    },
  })

/**
 * The step's `UPDATE`. It checks the input and the supplied values against
 * the transition's Schemas first (`Refused`), then runs the front
 * specializing under them, since the front needs the values the checks admit.
 */
const lowerStepPass = <
  Table,
  Options extends SharedOptions | undefined,
  Steps extends SharedOptions | undefined,
  Column,
  Out,
  Fragment,
  Update,
>(
  form: SqlForm<Table, Options, Steps, Column, Out, Fragment, Update>,
) =>
  Pass.sync<StepRequest<Table, Steps>, Update, LowerUnsupportedError | Refused>({
    ...sqlLowerPass,
    kind: 'lower',
    run: ({ table, transition: given, input, supplied, key, options }) => {
      const transition = ownTransition(given)
      const asked = askClaims(options)
      if (Result.isFailure(asked)) return namingTransition(transition, Result.fail(asked.failure))
      const dialect = options?.dialect ?? 'postgres'
      const opened = form.step(table, options, dialect, rowsOfSchema(transition.stateSchema))
      if (Result.isFailure(opened)) return namingTransition(transition, Result.fail(opened.failure))
      const { column, render, finish } = opened.success
      const total = totalUnder(asked.success)
      const front = options?.front ?? Front.standard
      const updated = lowerUpdate(transition, input, supplied, dialect, total, front, asked.success)
      const lowered = Result.flatMap(updated, update => {
        const when = updateGuard(update, dialect)
        const sets: Array<readonly [Column, Out]> = []
        for (const [target, value, source] of update.sets) {
          const name = column(target)
          if (Result.isFailure(name)) return Result.fail(atNode(name.failure, source))
          const rhs = render(value)
          if (Result.isFailure(rhs)) return Result.fail(rhs.failure)
          sets.push([name.success, rhs.success])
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
                ? Result.succeed(isNull(key))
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
        return Result.map(render(where.success), predicate => finish(sets, predicate))
      })
      return namingTransition(transition, lowered)
    },
  })

/**
 * A term deeper than SQL lowers is refused before any pass recurses into it
 * (`termDepthRefusal`): the front, the specialization and the lowering each
 * recurse once per level.
 */
export const depthPass = <R>(
  terms: (request: R) => ReadonlyArray<Node.Node>,
  placed: (
    request: R,
    refused: Result.Result<never, LowerUnsupportedError>,
  ) => Result.Result<never, LowerUnsupportedError> = (_, refused) => refused,
) =>
  Pass.sync<R, R, LowerUnsupportedError>({
    id: 'metakit.sql.depth',
    version: 2,
    kind: 'rewrite',
    run: request => {
      for (const term of terms(request)) {
        const deep = termDepthRefusal(term)
        if (Option.isSome(deep)) return placed(request, Result.fail(deep.value))
      }
      return Result.succeed(request)
    },
  })

export const byFront = <P>(make: (front: Front.Front) => P): ((front: Front.Front) => P) => {
  const built = new WeakMap<Front.Front, P>() // state: each front's pipelines, built on its first use
  return front => {
    const found = built.get(front)
    if (found !== undefined) return found
    const pipelines = make(front)
    built.set(front, pipelines)
    return pipelines
  }
}

/**
 * The expression and step pipelines of `form` for a front: the term
 * specialized under the parameters it is given (an expression) and then run
 * through each of the front's passes, then lowered and written.
 */
export const pipelinesOf = <
  Table,
  Options extends SharedOptions | undefined,
  Steps extends SharedOptions | undefined,
  Column,
  Out,
  Fragment,
  Update,
>(
  form: SqlForm<Table, Options, Steps, Column, Out, Fragment, Update>,
) =>
  byFront((front: Front.Front) => ({
    expr: Pipeline.start(depthPass((request: ExprRequest<Options>) => [request.node])).pipe(
      Pipeline.andThen(specializeExprPass<Options>()),
      thenOver(
        front,
        (alone, request: ExprRequest<Options>) => withNode(request, Front.run(alone, request.node)),
        request => [request.node],
      ),
      Pipeline.andThen(lowerExprPass(form)),
    ),
    step: Pipeline.start(
      depthPass(
        (request: StepRequest<Table, Steps>) => DefinitionFront.transitionTerms(request.transition),
        ({ transition }, refused) => namingTransition(transition, refused),
      ),
    ).pipe(
      thenOver(
        front,
        (alone, request: StepRequest<Table, Steps>) => {
          const transition = DefinitionFront.transition(alone, request.transition)
          return transition === request.transition ? request : { ...request, transition }
        },
        request => DefinitionFront.transitionTerms(request.transition),
      ),
      Pipeline.andThen(lowerStepPass(form)),
    ),
  }))
