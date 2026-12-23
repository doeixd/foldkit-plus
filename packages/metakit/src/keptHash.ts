/**
 * Reader-side content identity for a kept collection pipeline or join
 * (`metakit/kept@1`). Normalizes `RowTerm.binder` onto a synthetic enclosing
 * binder for alpha-equivalence, excludes runtime closures (`implementations`,
 * `rewritePolicy`), and fails `Unhashable('opaque')` on `FallbackOp`.
 */
import { Effect, Result, Match, Option } from 'effect'
import { descriptorFingerprint, rootHashes, signatureDigest } from './artifactCalls.js'
import { takeArtifactRequest } from './artifactRequest.js'
import type { EncodeOptions } from './artifactEncode.js'
import type { EncodeError } from './artifactSchema.js'
import { claimsPayload, operationContract } from './definitionHash.js'
import { domains, Unhashable, type Digest, type Hashable } from './hash.js'
import type { CollectionOpTop, JoinOpTop } from './keptMake.js'
import type { PipelineTop } from './keptMakePipeline.js'
import type { FoldSpecTop, RowTerm } from './keptMakeFolds.js'
import * as Node from './node.js'
import { theFold } from './ops/folds.js'
import { isTypedRelation, relationFingerprint } from './relationHash.js'
import { interfaceOfAst } from './schemaInterface.js'
import { hashed, type Hashed } from './transitionHash.js'

/** Any kept collection pipeline or join accepted by `keptExecutable` / `keptFingerprint`. */
export type KeptDefinition = PipelineTop | JoinOpTop

type Failure = Unhashable | EncodeError

/**
 * Normalize a `RowTerm` for hashing or manifest emission: a term extracted by
 * `Kept.fromExpr` carries `binder` referring to the enclosing `Rows` element,
 * so wrapping it in a canonical synthetic `Rows` node binds those paths at
 * De Bruijn distance 0 (guaranteeing alpha-equivalence and avoiding
 * unbound-binder failures).
 */
export const normalizeRowTerm = (term: RowTerm<never, unknown>): Node.Node =>
  term.binder === undefined
    ? term.node
    : Node.Rows({
        fold: theFold,
        over: Node.RowsOver.List({ list: Node.Lit({ value: [] }) }),
        binder: term.binder,
        where: Option.none(),
        value: Option.some(term.node),
        set: [],
      })

const hashTerm = (
  term: RowTerm<never, unknown>,
  options?: EncodeOptions,
): Effect.Effect<Hashable, Failure> =>
  Effect.map(rootHashes([normalizeRowTerm(term)], options), hashes => ({
    bound: term.binder !== undefined,
    expr: hashes[0]!,
  }))

const hashOptionalTerm = (
  term: RowTerm<never, unknown> | undefined,
  options?: EncodeOptions,
): Effect.Effect<Hashable, Failure> =>
  term === undefined ? Effect.succeed(null) : hashTerm(term, options)

const isDerived = (
  op: Node.ForeignOp,
): op is Node.ForeignOp & { readonly definition: Node.ForeignDefinition } =>
  op.definition !== undefined

const hashOpRef = (op: Node.ForeignOp): Effect.Effect<Hashable, Failure> =>
  Effect.gen(function* () {
    const opId = Node.foreignName(op)
    if (isDerived(op)) {
      const executable = yield* descriptorFingerprint(op)
      const contract = yield* operationContract(op, executable)
      return { kind: 'derived', opId, contract: contract.hash }
    }
    const signature = op.args === undefined ? null : yield* signatureDigest(op, op.args)
    const result =
      op.args === undefined && op.result !== undefined
        ? yield* interfaceOfAst(op.result.ast, `${opId}.result`)
        : null
    return {
      kind: 'primitive',
      opId,
      nulls: op.nulls,
      returns: op.returns,
      signature,
      ...(op.args === undefined ? { result } : {}),
      claims: claimsPayload(op.claims),
    }
  })

const hashFold = (fold: FoldSpecTop, options?: EncodeOptions): Effect.Effect<Hashable, Failure> =>
  Match.valueTags(fold, {
    Sum: f =>
      Effect.all({
        value: hashTerm(f.value, options),
        where: hashOptionalTerm(f.where, options),
      }).pipe(
        Effect.map(({ value, where }) => ({
          _tag: 'Sum',
          value,
          where,
          integerOnly: f.integerOnly,
        })),
      ),
    Count: f =>
      Effect.map(hashOptionalTerm(f.where, options), where => ({
        _tag: 'Count',
        where,
      })),
    CountDistinct: f =>
      Effect.all({
        value: hashTerm(f.value, options),
        where: hashOptionalTerm(f.where, options),
      }).pipe(Effect.map(({ value, where }) => ({ _tag: 'CountDistinct', value, where }))),
    Min: f =>
      Effect.all({
        value: hashTerm(f.value, options),
        where: hashOptionalTerm(f.where, options),
      }).pipe(
        Effect.map(({ value, where }) => ({
          _tag: 'Min',
          value,
          where,
          nullable: f.nullable === true,
        })),
      ),
    Max: f =>
      Effect.all({
        value: hashTerm(f.value, options),
        where: hashOptionalTerm(f.where, options),
      }).pipe(
        Effect.map(({ value, where }) => ({
          _tag: 'Max',
          value,
          where,
          nullable: f.nullable === true,
        })),
      ),
    Every: f => Effect.map(hashTerm(f.where, options), where => ({ _tag: 'Every', where })),
    Any: f => Effect.map(hashTerm(f.where, options), where => ({ _tag: 'Any', where })),
    The: f =>
      Effect.all({
        value: hashTerm(f.value, options),
        where: hashOptionalTerm(f.where, options),
      }).pipe(Effect.map(({ value, where }) => ({ _tag: 'The', value, where }))),
    Reduce: f =>
      Effect.all({
        op: hashOpRef(f.op),
        value: hashTerm(f.value, options),
        where: hashOptionalTerm(f.where, options),
      }).pipe(Effect.map(({ op, value, where }) => ({ _tag: 'Reduce', op, value, where }))),
  })

const hashOperator = (
  op: CollectionOpTop,
  options?: EncodeOptions,
): Effect.Effect<Hashable, Failure> =>
  Match.valueTags(op, {
    Filter: f =>
      Effect.map(hashTerm(f.predicate, options), predicate => ({
        _tag: 'Filter',
        predicate,
      })),
    Map: m =>
      Effect.map(hashTerm(m.transform, options), transform => ({
        _tag: 'Map',
        transform,
      })),
    Sort: s =>
      Effect.forEach(s.orderBy, clause =>
        Effect.map(hashTerm(clause.term, options), term => ({
          term,
          direction: clause.direction,
          nulls: clause.nulls,
        })),
      ).pipe(
        Effect.map(orderBy => ({
          _tag: 'Sort',
          complete: s.complete,
          limit: s.limit ?? null,
          orderBy,
        })),
      ),
    Group: g =>
      Effect.all({
        key: hashTerm(g.key, options),
        fold: g.fold === undefined ? Effect.succeed(null) : hashFold(g.fold, options),
      }).pipe(Effect.map(({ key, fold }) => ({ _tag: 'Group', key, fold }))),
    Distinct: d =>
      Effect.map(hashTerm(d.project, options), project => ({
        _tag: 'Distinct',
        project,
      })),
    Fallback: fb =>
      Effect.fail(
        new Unhashable({
          reason: 'opaque',
          detail: `fallback operator "${fb.name}": ${fb.reason}`,
        }),
      ),
  })

const hashJoinRelation = (relation: JoinOpTop['relation']): Effect.Effect<Hashable, Failure> => {
  const candidate: unknown = relation
  if (isTypedRelation(candidate)) return relationFingerprint(candidate)
  return Effect.map(interfaceOfAst(relation.row.ast, `${relation.name}.row`), row => ({
    name: relation.name,
    row,
  }))
}

/**
 * The canonical payload and hash of a kept pipeline or join (`metakit/kept@1`).
 *
 * This is a portable definition identity covering structure, schemas, and
 * operation contracts. It intentionally omits runtime closures
 * (`implementations` and `rewritePolicy`) and must not be used alone as a
 * cache key for materialized results or executable evidence without an
 * execution-environment identity.
 */
export const keptExecutable = (
  kept: KeptDefinition,
  options?: EncodeOptions,
): Effect.Effect<Hashed<'kept'>, Failure> => {
  const request = takeArtifactRequest(options)
  if (Result.isFailure(request)) return Effect.fail(request.failure)
  const encodeOptions = request.success
  return Match.valueTags(kept, {
    CollectionPipeline: pipeline => {
      const sourceAst = pipeline.source.ast
      const ops = Array.from(pipeline.operators)
      return Effect.gen(function* () {
        const source = yield* interfaceOfAst(sourceAst, 'kept.source')
        const operators = yield* Effect.forEach(ops, op => hashOperator(op, encodeOptions))
        return yield* hashed(domains.kept, {
          variant: 'pipeline',
          source,
          operators,
          fold: null,
        })
      })
    },
    FoldPipeline: pipeline => {
      const sourceAst = pipeline.source.ast
      const ops = Array.from(pipeline.operators)
      const foldSpec = pipeline.fold
      return Effect.gen(function* () {
        const source = yield* interfaceOfAst(sourceAst, 'kept.source')
        const operators = yield* Effect.forEach(ops, op => hashOperator(op, encodeOptions))
        const fold = yield* hashFold(foldSpec, encodeOptions)
        return yield* hashed(domains.kept, {
          variant: 'pipeline',
          source,
          operators,
          fold,
        })
      })
    },
    Join: join => {
      const rel = join.relation
      const parentKeyFields = Array.from(join.parentKeyFields)
      const foreignKeyFields = Array.from(join.foreignKeyFields)
      const foldSpec = join.fold
      return Effect.gen(function* () {
        const relation = yield* hashJoinRelation(rel)
        const fold = foldSpec === undefined ? null : yield* hashFold(foldSpec, encodeOptions)
        return yield* hashed(domains.kept, {
          variant: 'join',
          relation,
          parentKeyFields,
          foreignKeyFields,
          fold,
        })
      })
    },
  })
}

/**
 * Portable content hash (`metakit/kept@1`) of a kept collection pipeline or join.
 * Identifies the definition, not runtime `implementations` or `rewritePolicy`.
 */
export const keptFingerprint = (
  kept: KeptDefinition,
  options?: EncodeOptions,
): Effect.Effect<Digest<'kept'>, Failure> =>
  Effect.map(keptExecutable(kept, options), ({ hash }) => hash)
