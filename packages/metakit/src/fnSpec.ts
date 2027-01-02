/**
 * Declaring a function for `@doeixd/metakit/fn`: `params(...)` starts a signature-first
 * `FnSpec`, `make(...)` defines a `Fn` from parameter Schemas and a body.
 */
import { Option, Pipeable, Schema } from 'effect'
import { buildFn } from './fnBuild.js'
import { assertReturnSchemaUnset, ensuresPathsOf, paramPathsOf } from './fnSubstitute.js'
import type {
  EnsuresEnv,
  Fn,
  FnSpec,
  ParamPaths,
  ParamSchemas,
  ParamValues,
  ReturnCarrier,
  ReturnsDeclared,
} from './fnTypes.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import type { Expr as ExprType, SchemaOf } from './path.js'

const buildSpec = <P extends ParamSchemas, R>(parts: {
  readonly params: P
  readonly paramsSchema: Schema.Struct<P>
  readonly whereClauses: ReadonlyArray<ExprType<ParamValues<P>, boolean | null>>
  readonly returnSchema: Option.Option<Schema.Codec<R, unknown, unknown, unknown>>
  readonly ensuresClauses: ReadonlyArray<ExprType<EnsuresEnv<P, R>, boolean | null>>
}): FnSpec<P, R> => ({
  _tag: 'FnSpec',
  params: parts.params,
  paramsSchema: parts.paramsSchema,
  whereClauses: parts.whereClauses,
  returnSchema: parts.returnSchema,
  ensuresClauses: parts.ensuresClauses,
  where: buildWhere =>
    buildSpec({
      ...parts,
      whereClauses: [
        ...parts.whereClauses,
        wrap<ParamValues<P>, boolean | null>(toNode(buildWhere(paramPathsOf(parts.params)))),
      ],
    }),
  returns: <S extends SchemaOf>(schema: S) => {
    assertReturnSchemaUnset(parts.returnSchema)
    // cast: `ReturnsDeclared` closes `returns` in the type; the specification's `returns` throws from here on (`assertReturnSchemaUnset`)
    return buildSpec<P, S['Type']>({
      params: parts.params,
      paramsSchema: parts.paramsSchema,
      whereClauses: parts.whereClauses,
      returnSchema: Option.some(schema),
      ensuresClauses: parts.ensuresClauses as ReadonlyArray<
        ExprType<EnsuresEnv<P, S['Type']>, boolean | null>
      >,
    }) as FnSpec<P, S['Type']> & ReturnsDeclared
  },
  ensures: buildEnsures =>
    buildSpec({
      ...parts,
      ensuresClauses: [
        ...parts.ensuresClauses,
        wrap<EnsuresEnv<P, R>, boolean | null>(
          toNode(buildEnsures(ensuresPathsOf(parts.paramsSchema, parts.returnSchema))),
        ),
      ],
    }),
  body: <Out extends (unknown extends R ? unknown : ReturnCarrier<R>)>(
    buildBody: (args: ParamPaths<P>) => ExprInput<ParamValues<P>, Out>,
  ) =>
    buildFn<P, unknown extends R ? Out : R>({
      params: parts.params,
      paramsSchema: parts.paramsSchema,
      body: wrap<ParamValues<P>, unknown extends R ? Out : R>(
        toNode(buildBody(paramPathsOf(parts.params))),
      ),
      whereClauses: parts.whereClauses,
      returnSchema: parts.returnSchema as Option.Option<
        Schema.Codec<unknown extends R ? Out : R, unknown, unknown, unknown>
      >,
      ensuresClauses: parts.ensuresClauses as ReadonlyArray<
        ExprType<EnsuresEnv<P, unknown extends R ? Out : R>, boolean | null>
      >,
      obligations: [],
    }),
  pipe() {
    // eslint-disable-next-line prefer-rest-params
    return Pipeable.pipeArguments(this, arguments)
  },
})

/** Start a signature-first function specification from named parameter Schemas. */
export const params = <P extends ParamSchemas>(paramSchemas: P): FnSpec<P, unknown> =>
  buildSpec({
    params: paramSchemas,
    paramsSchema: Schema.Struct(paramSchemas),
    whereClauses: [],
    returnSchema: Option.none(),
    ensuresClauses: [],
  })

/** Define a callable MetaKit function from named parameter Schemas and a body expression. */
export const make = <P extends ParamSchemas, R>(
  paramSchemas: P,
  buildBody: (args: ParamPaths<P>) => ExprInput<ParamValues<P>, R>,
): Fn<P, R> => {
  const paramsSchema = Schema.Struct(paramSchemas)
  const paths = paramPathsOf(paramSchemas)
  const bodyExpr = wrap<ParamValues<P>, R>(toNode(buildBody(paths)))
  return buildFn({
    params: paramSchemas,
    paramsSchema,
    body: bodyExpr,
    whereClauses: [],
    returnSchema: Option.none(),
    ensuresClauses: [],
    obligations: [],
  })
}
