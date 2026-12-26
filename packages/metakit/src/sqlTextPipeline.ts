/**
 * The SQL target's pipelines, whose output is text with its parameters.
 * `Sql.toWhere`, `toValue`, `toUpdate` and `toCheckPartial` run them, and a
 * stored statement is keyed by their identity (`sqlStoredCompile.ts`).
 */
import { Option, Result, type Schema } from 'effect'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Front from './passes/front.js'
import * as DefinitionFront from './passes/frontDefinition.js'
import { thenOver } from './passes/frontOver.js'
import * as Pass from './passes/pass.js'
import * as Pipeline from './passes/pipeline.js'
import * as Target from './passes/target.js'
import {
  byFront,
  depthPass,
  pipelinesOf,
  type ExprRequest,
  type SqlForm,
  type SqlOptions,
  type StepOptions,
  type StepRequest,
} from './sqlPipeline.js'
import { sqlLowerPass, sqlTargetId, type SqlDialect } from './sqlPieces.js'
import { rowsOfSchema } from './sqlPresence.js'
import { quoteIdentFor } from './sqlRender.js'
import { lowerCheckPartial, type PartialCheck } from './sqlStatements.js'
import { defaultColumn, renderer, type ColumnName, type SqlFragment } from './sqlText.js'
import { lowerUpdateTemplate, type SqlTemplate, type StepTemplateRequest } from './sqlTemplate.js'
import type { Refused } from './transition.js'

/** A Schema's rules, as a `CHECK`. */
interface CheckRequest {
  readonly schema: Schema.Top
  readonly dialect: SqlDialect
  readonly column: ColumnName
}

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
    const { render } = renderer({
      dialect,
      column,
      rows: rowsOfSchema(Option.some(schema)),
      inline: true,
    })
    return Result.flatMap(lowerCheckPartial(schema, dialect), ({ sql, omitted }) =>
      Result.map(render(sql), clause => ({ sql: `CHECK (${clause})`, omitted })),
    )
  },
})

const stepTemplateDepthPass = depthPass((request: StepTemplateRequest) =>
  DefinitionFront.transitionTerms(request.transition),
)

const textForm: SqlForm<
  string,
  SqlOptions | undefined,
  StepOptions | undefined,
  string,
  string,
  SqlFragment,
  SqlFragment
> = {
  expr: (options, dialect, rows) => {
    const { params, column, render } = renderer({
      dialect,
      column: options?.column ?? defaultColumn,
      rows,
      inline: false,
      foreign: options?.foreign,
      table: options?.table,
      relations: options?.relations,
      parameterLimit: options?.parameterLimit,
    })
    return { column, render, finish: text => ({ text, params }) }
  },
  step: (table, options, dialect, rows) =>
    Result.map(quoteIdentFor(table, dialect, 'table name'), quoted => {
      const { params, column, render } = renderer({
        dialect,
        column: options?.column ?? defaultColumn,
        rows,
        inline: false,
        foreign: options?.foreign,
        parameterLimit: options?.parameterLimit,
      })
      return {
        column,
        render,
        finish: (sets, where) => ({
          text: `UPDATE ${quoted} SET ${sets.map(([name, value]) => `${name} = ${value}`).join(', ')} WHERE ${where}`,
          params,
        }),
      }
    }),
}
/** What lowers an expression and a step to SQL text, through one front. */
interface TextPipelines {
  readonly expr: Pipeline.SyncPipeline<ExprRequest, SqlFragment, LowerUnsupportedError>
  readonly step: Pipeline.SyncPipeline<StepRequest, SqlFragment, LowerUnsupportedError | Refused>
}
const textPipelines: (front: Front.Front) => TextPipelines = pipelinesOf(textForm)

/** `pipelinesOf` the text form, whose passes a stored statement's key names, and the template's. */
export const sqlPipelines = byFront((front: Front.Front) => ({
  ...textPipelines(front),
  stepTemplate: Pipeline.start(stepTemplateDepthPass).pipe(
    thenOver(
      front,
      (alone, request: StepTemplateRequest) => {
        const transition = DefinitionFront.transition(alone, request.transition)
        return transition === request.transition ? request : { ...request, transition }
      },
      request => DefinitionFront.transitionTerms(request.transition),
    ),
    Pipeline.andThen(lowerStepTemplatePass),
  ),
}))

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
