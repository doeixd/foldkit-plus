/**
 * Bundles: an expression or a transition written for a reader outside this
 * repository, in one profile (`Language.safeIntK3`). A bundle holds its terms
 * as a table that states each distinct subterm once, the slots a host supplies
 * (each path read, with its kind, nullability and literals), and its
 * definition hash. The format is in `docs/bundles.md`.
 */
import { Effect, Match, Option, Result, Schema, SchemaAST } from 'effect'
import { fingerprint } from './artifactCanonical.js'
import { encodeForHash } from './artifactEncode.js'
import { kindOfAst, resolveAstSegments } from './artifactKinds.js'
import {
  ArtifactDecodeError,
  ArtifactLimitError,
  CODEC_VERSION,
  PortableLiteral,
  UnknownOperationError,
  type EncodeError,
  type PortableNode,
} from './artifactSchema.js'
import { checkArity, checkCaseLabels } from './artifactWire.js'
import { coreOps, declaresNoNul, isCoreOpId } from './build.js'
import { canonical, digest, domains, type Hashable, Unhashable } from './hash.js'
import { inadmissibleText, readiness, type ReadinessProfile } from './languageReadiness.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { format as formatPath, optionInner, type EnvOf, type Expr } from './path.js'
import { interfaceOfRead } from './schemaInterface.js'
import { isIntCheck } from './intCheck.js'
import {
  transitionFingerprint,
  transitionParts,
  wayOfTerm,
  type TransitionPart,
  type TransitionTerms,
} from './transitionHash.js'
import type { Transition } from './transitionShape.js'
import { taggedUnion, variantChecks, type VariantWrite } from './variantWrite.js'

// ---------------------------------------------------------------------------
// The format
// ---------------------------------------------------------------------------

const Index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const SlotKind = Schema.Literals(['int', 'bool', 'text'])
const Segments = Schema.Array(Schema.String)

/** One path a bundle reads: the host supplies one value of it per call. */
export const PortableSlot = Schema.Struct({
  path: Segments,
  kind: SlotKind,
  nullable: Schema.Boolean,
  /** For text: the only values the slot holds, in code-unit order. */
  literals: Schema.optionalKey(Schema.Array(Schema.String)),
})
export type PortableSlot = typeof PortableSlot.Type

/**
 * One entry of a bundle's node table. A child is the index of an earlier
 * entry. A `Path` holds the interface of the Schema it was built with
 * (`schemaInterface`), which the definition hash covers.
 */
export const BundleNode = Schema.Union([
  Schema.TaggedStruct('Lit', { value: PortableLiteral }),
  Schema.TaggedStruct('Path', { segments: Segments, read: PortableLiteral }),
  Schema.TaggedStruct('Call', { op: Schema.String, args: Schema.Array(Index) }),
  Schema.TaggedStruct('If', { cond: Index, then: Index, otherwise: Index }),
  Schema.TaggedStruct('Match', {
    on: Index,
    cases: Schema.Array(Schema.Tuple([Schema.String, Index])),
    otherwise: Schema.optionalKey(Index),
  }),
])
export type BundleNode = typeof BundleNode.Type

const header = {
  codecVersion: Schema.Literal(CODEC_VERSION),
  profile: Schema.String,
  /** The definition hash: `Artifact.fingerprint` of the expression, or the transition's. */
  fingerprint: Schema.String,
  slots: Schema.Array(PortableSlot),
  nodes: Schema.Array(BundleNode),
}

/** An expression's bundle: `node` is its root in `nodes`. */
export const PortableExprBundleV1 = Schema.TaggedStruct('Expr', { ...header, node: Index })
export type PortableExprBundleV1 = typeof PortableExprBundleV1.Type

/**
 * What the state before a step must hold, read from one slot, for a write to
 * go; where one fails the step refuses as `Unwritable` (`docs/semantics.md`,
 * §6 step 5). `Present`: the slot holds a value, as it does wherever the
 * record above the target holds one. `Variant`: the slot, a union's tag,
 * holds one of `allowed`, the variants that declare the field written.
 * `KeepsTag`: the slot, the tag the write targets, holds the value written.
 */
export const WriteRequirement = Schema.Union([
  Schema.TaggedStruct('Present', { slot: Segments }),
  Schema.TaggedStruct('Variant', { slot: Segments, allowed: Schema.Array(Schema.String) }),
  Schema.TaggedStruct('KeepsTag', { slot: Segments }),
])
export type WriteRequirement = typeof WriteRequirement.Type

/** A transition's bundle: each expression is a root in `nodes`; `ensures` is carried for provers and run by no step. */
export const PortableTransitionBundleV1 = Schema.TaggedStruct('Transition', {
  ...header,
  when: Index,
  writes: Schema.Array(
    Schema.Struct({
      target: Segments,
      kind: SlotKind,
      nullable: Schema.Boolean,
      way: Schema.Literals(['set', 'add']),
      value: Index,
      /** Absent where no state makes the write unwritable. */
      requires: Schema.optionalKey(Schema.Array(WriteRequirement)),
    }),
  ),
  emits: Schema.Array(
    Schema.Struct({
      tag: Schema.String,
      when: Schema.optionalKey(Index),
      fields: Schema.Array(Schema.Tuple([Schema.String, Index])),
    }),
  ),
  ensures: Schema.optionalKey(Index),
})
export type PortableTransitionBundleV1 = typeof PortableTransitionBundleV1.Type

/** A bundle of either kind, as `decodeBundle` reads it. */
export const PortableBundleV1 = Schema.Union([PortableExprBundleV1, PortableTransitionBundleV1])
export type PortableBundleV1 = typeof PortableBundleV1.Type

/** Why a bundle refuses a definition; the first four are `readiness`'s kinds. */
const BundleRefusalReason = Schema.Literals([
  'opaque',
  'non-portable-literal',
  'missing-foreign',
  'unsupported-node',
  'slot',
  'write',
  'fingerprint',
])

/**
 * A definition is outside the profile, a path it reads cannot be a slot, a
 * write cannot be stated, or (decode only) the fingerprint is not the one its
 * content gives. Each refusal names where: `when:$.args[0]`, `input.msg`.
 * Encoding a definition and decoding its bundle refuse with the same list.
 */
export class BundleRefusedError extends Schema.TaggedError<BundleRefusedError>()(
  'BundleRefusedError',
  {
    profile: Schema.String,
    refusals: Schema.Array(
      Schema.Struct({ at: Schema.String, reason: BundleRefusalReason, detail: Schema.String }),
    ),
  },
) {}

type Refusal = BundleRefusedError['refusals'][number]

export type BundleError =
  | BundleRefusedError
  | Unhashable
  | EncodeError
  | ArtifactDecodeError
  | UnknownOperationError

// ---------------------------------------------------------------------------
// Slots: a path read against the root Schema
// ---------------------------------------------------------------------------

const isNullish = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)
const membersOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  SchemaAST.isUnion(ast) ? ast.types.flatMap(membersOf) : [ast]
const checksOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Check<unknown>> => ast.checks ?? []
const onlyChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
  admits: (check: SchemaAST.Check<unknown>) => boolean,
): boolean =>
  checks.every(check =>
    Match.valueTags(check, {
      FilterGroup: group => onlyChecks(group.checks, admits),
      Filter: admits,
    }),
  )
const isIntFilter = (check: SchemaAST.Check<unknown>): boolean =>
  check._tag === 'Filter' && isIntCheck(check)

const describeAst = (ast: SchemaAST.AST): string =>
  Option.isSome(optionInner(ast))
    ? 'an Option'
    : (
        {
          object: 'a struct read whole',
          array: 'a list',
          number: 'a number',
          boolean: 'a boolean',
          text: 'text',
          null: 'always null',
          mixed: 'a union of kinds',
          unknown: 'a value of no slot kind',
        } as const
      )[kindOfAst(ast)]

/**
 * The slot `segments` is against `root`, or why it cannot be one. Nullable
 * where the field or any field on the way to it can be null or left out
 * (`NullOr`, `optional`, `optionalKey`, a field only some union members have).
 */
const slotOf = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Result.Result<PortableSlot, string> => {
  const where = formatPath(segments)
  const refuse = (why: string) => Result.fail(`${where === '' ? 'the root' : where} is ${why}`)
  let nullable = false
  let ast: SchemaAST.AST = root
  for (let i = 1; i <= segments.length; i++) {
    const at = resolveAstSegments(root, segments.slice(0, i))
    if (Option.isNone(at)) return refuse(`not a field of the Schema`)
    if (i < segments.length && Option.isSome(optionInner(at.value))) {
      return refuse(`read through an Option at ${formatPath(segments.slice(0, i))}`)
    }
    ast = at.value
    if (SchemaAST.isOptional(ast) || membersOf(ast).some(isNullish)) nullable = true
  }
  const present = membersOf(ast).filter(member => !isNullish(member))
  const texts = present.flatMap(member =>
    SchemaAST.isLiteral(member) &&
    typeof member.literal === 'string' &&
    checksOf(member).length === 0
      ? [member.literal]
      : [],
  )
  if (present.length > 0 && texts.length === present.length) {
    const literals = [...new Set(texts)].sort(byCodeUnits)
    const bad = literals.map(inadmissibleText).find(problem => problem !== undefined)
    if (bad !== undefined) return refuse(`a literal set whose ${bad}`)
    return Result.succeed({ path: segments, kind: 'text', nullable, literals })
  }
  const [only] = present
  if (present.length !== 1 || only === undefined || Option.isSome(optionInner(only))) {
    return refuse(describeAst(ast))
  }
  if (SchemaAST.isLiteral(only)) return refuse('a literal that is not text')
  const checks = checksOf(only)
  if (SchemaAST.isNumber(only)) {
    if (!checks.some(isIntCheck)) return refuse('a number without the integer check')
    return onlyChecks(checks, isIntFilter)
      ? Result.succeed({ path: segments, kind: 'int', nullable })
      : refuse('an integer with a check a slot cannot carry')
  }
  if (SchemaAST.isBoolean(only) && checks.length === 0) {
    return Result.succeed({ path: segments, kind: 'bool', nullable })
  }
  if (SchemaAST.isString(only)) {
    return onlyChecks(checks, declaresNoNul)
      ? Result.succeed({ path: segments, kind: 'text', nullable })
      : refuse('text with a check a slot cannot carry')
  }
  return refuse(checks.length > 0 ? 'a value with a check a slot cannot carry' : describeAst(only))
}

/** An expression of a bundle, the label its refusals carry, and the Schema its paths are read against. */
interface Part extends TransitionPart {
  readonly root: SchemaAST.AST
}

const pathKey = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)
const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Each distinct path the parts read, with the root of the first part that reads it. */
const pathsOf = (
  parts: ReadonlyArray<Part>,
  extra: ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]>,
): ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]> => {
  const found = new Map<string, readonly [ReadonlyArray<string>, SchemaAST.AST]>(
    extra.map(entry => [pathKey(entry[0]), entry]),
  )
  const seen = new Set<Node.Node>()
  for (const { node, root } of parts) {
    const visit = (at: Node.Node): void => {
      if (seen.has(at)) return
      seen.add(at)
      Node.$match(at, {
        Lit: () => {},
        Path: ({ segments }) => {
          const key = pathKey(segments)
          if (!found.has(key)) found.set(key, [segments, root])
        },
        Call: ({ args }) => args.forEach(visit),
        If: ({ cond, then: t, otherwise }) => [cond, t, otherwise].forEach(visit),
        Match: ({ on, cases, otherwise }) => {
          visit(on)
          cases.forEach(([, branch]) => visit(branch))
          Option.map(otherwise, visit)
        },
        // Outside every profile, and refused by `readiness`: their reads are not slots.
        Opaque: () => {},
        Rows: () => {},
      })
    }
    seen.clear()
    visit(node)
  }
  return [...found.entries()].sort(([a], [b]) => byCodeUnits(a, b)).map(([, entry]) => entry)
}

const readinessRefusals = (
  parts: ReadonlyArray<Part>,
  profile: ReadinessProfile,
): ReadonlyArray<Refusal> =>
  parts.flatMap(({ label, node }) =>
    readiness(wrap<never, unknown>(node), profile).unsupportedNodes.map(
      ({ path, kind, detail }): Refusal => ({
        at: label === '' ? path : `${label}:${path}`,
        reason: kind,
        detail,
      }),
    ),
  )

interface Checked {
  readonly slots: ReadonlyArray<PortableSlot>
  readonly refusals: ReadonlyArray<Refusal>
}

/**
 * The build's checks on the parts: the profile, then each path as a slot,
 * with `extra`, the paths a write's requirements read. Encode and decode both run these.
 */
const checkParts = (
  parts: ReadonlyArray<Part>,
  profile: ReadinessProfile,
  extra: ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]> = [],
): Checked => {
  const refusals: Array<Refusal> = [...readinessRefusals(parts, profile)]
  const slots: Array<PortableSlot> = []
  for (const [segments, root] of pathsOf(parts, extra)) {
    Result.match(slotOf(root, segments), {
      onSuccess: slot => slots.push(slot),
      onFailure: detail => refusals.push({ at: formatPath(segments), reason: 'slot', detail }),
    })
  }
  return { slots, refusals }
}

interface WriteTerm {
  readonly target: ReadonlyArray<string>
  readonly value: { readonly node: Node.Node }
}

type BundleWrite = PortableTransitionBundleV1['writes'][number]

const mayHoldNoValue = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isOptional(ast) || membersOf(ast).some(isNullish)

/**
 * A path under the record at `at` that a slot reads and that holds a value
 * wherever the record does: a tagged union's tag, or a field of a struct that
 * is never null itself (searched in order, into records that are never null).
 */
const presenceOf = (
  root: SchemaAST.AST,
  at: ReadonlyArray<string>,
): Option.Option<ReadonlyArray<string>> =>
  Option.flatMap(resolveAstSegments(root, at), ast => {
    const present = membersOf(ast).filter(member => !isNullish(member))
    const tagged = taggedUnion(present)
    if (Option.isSome(tagged)) return Option.some([...at, tagged.value.tag])
    const [only] = present
    if (present.length !== 1 || only === undefined || !SchemaAST.isObjects(only)) {
      return Option.none()
    }
    for (const field of only.propertySignatures) {
      if (typeof field.name !== 'string' || mayHoldNoValue(field.type)) continue
      const path = [...at, field.name]
      if (Result.isSuccess(slotOf(root, path))) return Option.some(path)
      const inner = presenceOf(root, path)
      if (Option.isSome(inner)) return inner
    }
    return Option.none()
  })

/**
 * What the state before the step must hold for a write to `target` to go,
 * each read from a slot, as `Transition.run` checks it: each record above the
 * target holds a value, each union it passes through holds a variant that
 * declares the field written, and a union's tag written alone keeps the tag
 * held (`variantChecks`). Fails, with why, where a slot cannot tell.
 */
const requirementsOf = (
  root: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Result.Result<ReadonlyArray<WriteRequirement>, string> => {
  const walked = Option.match(resolveAstSegments(root, ['state']), {
    onNone: () => Result.succeed<VariantWrite>({ checks: [], tagWrite: Option.none() }),
    onSome: state => variantChecks(state, target),
  })
  if (Result.isFailure(walked)) return Result.fail(`"${formatPath(target)}" ${walked.failure}`)
  const { checks, tagWrite } = walked.success
  const required: Array<WriteRequirement> = []
  for (let i = 1; i < target.length; i++) {
    const at = target.slice(0, i)
    const parent = resolveAstSegments(root, ['state', ...at])
    if (!Option.exists(parent, mayHoldNoValue)) continue
    const slot = presenceOf(root, ['state', ...at])
    if (Option.isNone(slot)) {
      return Result.fail(
        `"${formatPath(at)}" may hold no value, which refuses the step, and no field under it that a slot reads holds a value wherever it does`,
      )
    }
    required.push({ _tag: 'Present', slot: slot.value })
  }
  for (const { at, tag, allowed } of checks) {
    // A tag that is not text is no slot's: `slotOf` refuses the requirement's slot.
    const tags = allowed.filter(each => typeof each === 'string')
    required.push({ _tag: 'Variant', slot: ['state', ...at, tag], allowed: tags })
  }
  for (const { at, tag } of Option.toArray(tagWrite)) {
    required.push({ _tag: 'KeepsTag', slot: ['state', ...at, tag] })
  }
  return Result.succeed(required)
}

/** A write as a bundle states it: its target's kind and nullability, its way and what it requires, or why it cannot be stated. */
const writeOf = (
  root: SchemaAST.AST,
  write: WriteTerm,
): Result.Result<Omit<BundleWrite, 'value'>, Refusal> => {
  const at = `write:${formatPath(write.target)}`
  const way = wayOfTerm(write)
  if (way !== 'set' && way !== 'add') {
    return Result.fail({
      at,
      reason: 'write',
      detail: `a write by way of "${way}" is outside the profile`,
    })
  }
  const refuse = (detail: string) => Result.fail<Refusal>({ at, reason: 'write', detail })
  return Result.match(slotOf(root, ['state', ...write.target]), {
    onFailure: refuse,
    onSuccess: ({ kind, nullable }) =>
      Result.match(requirementsOf(root, write.target), {
        onFailure: refuse,
        onSuccess: requires =>
          Result.succeed({
            target: write.target,
            kind,
            nullable,
            way,
            ...(requires.length === 0 ? {} : { requires }),
          }),
      }),
  })
}

// ---------------------------------------------------------------------------
// The node table
// ---------------------------------------------------------------------------

interface Table {
  readonly nodes: ReadonlyArray<BundleNode>
  /** The index of each root, in the order given. */
  readonly roots: ReadonlyArray<number>
}

// A read's interface as JSON: `canonical` drops keys holding undefined, which the wire cannot carry.
// cast: `JSON.parse` of canonical JSON gives finite numbers, strings, booleans, null, lists and records.
const jsonOf = (read: Hashable): Effect.Effect<PortableLiteral, Unhashable> =>
  Effect.map(Effect.fromResult(canonical(read)), text => JSON.parse(text) as PortableLiteral)

// An entry's identity: its canonical JSON, so key order inside a read does not split one entry in two.
const entryKey = (entry: BundleNode): string =>
  Result.getOrElse(canonical(entry), () => JSON.stringify(entry))

/**
 * The table of `roots`: entries in the order a left-to-right post-order walk
 * of the roots first finishes them, each distinct entry once (two subterms
 * written alike share an entry, however they were built).
 */
const tableOf = <N, E>(
  roots: ReadonlyArray<N>,
  describe: (node: N, child: (of: N) => Effect.Effect<number, E>) => Effect.Effect<BundleNode, E>,
): Effect.Effect<Table, E> =>
  Effect.gen(function* () {
    const nodes: Array<BundleNode> = []
    const byKey = new Map<string, number>()
    const done = new Map<N, number>()
    const child = (of: N): Effect.Effect<number, E> =>
      Effect.suspend(() => {
        const known = done.get(of)
        if (known !== undefined) return Effect.succeed(known)
        return describe(of, child).pipe(
          Effect.map(entry => {
            const key = entryKey(entry)
            let index = byKey.get(key)
            if (index === undefined) {
              index = nodes.length
              nodes.push(entry)
              byKey.set(key, index)
            }
            done.set(of, index)
            return index
          }),
        )
      })
    const indices = yield* Effect.forEach(roots, child)
    return { nodes, roots: indices }
  })

/** A live node as an entry; the kinds a profile admits only (`readiness` has refused the rest). */
const describeLive = (
  node: Node.Node,
  child: (of: Node.Node) => Effect.Effect<number, Unhashable | EncodeError>,
): Effect.Effect<BundleNode, Unhashable | EncodeError> =>
  Node.$match(node, {
    // cast: a Lit's value is untyped; `encodeForHash` refused every value that is not a PortableLiteral before the table is built.
    Lit: ({ value }) =>
      Effect.succeed<BundleNode>({ _tag: 'Lit', value: value as PortableLiteral }),
    Path: ({ segments, ast }) =>
      interfaceOfRead(ast, formatPath(segments)).pipe(
        Effect.flatMap(jsonOf),
        Effect.map((read): BundleNode => ({ _tag: 'Path', segments: [...segments], read })),
      ),
    Call: ({ op, args }) =>
      Effect.map(Effect.forEach(args, child), (indices): BundleNode => ({
        _tag: 'Call',
        op: op.id,
        args: indices,
      })),
    If: ({ cond, then: t, otherwise }) =>
      Effect.map(
        Effect.all([child(cond), child(t), child(otherwise)]),
        ([c, th, el]): BundleNode => ({ _tag: 'If', cond: c, then: th, otherwise: el }),
      ),
    Match: ({ on, cases, otherwise }) =>
      Effect.gen(function* () {
        const onIndex = yield* child(on)
        const caseIndices = yield* Effect.forEach(cases, ([label, branch]) =>
          Effect.map(child(branch), index => [label, index] as const),
        )
        const otherwiseIndex = Option.isSome(otherwise) ? yield* child(otherwise.value) : undefined
        const entry: BundleNode = {
          _tag: 'Match',
          on: onIndex,
          cases: caseIndices,
          ...(otherwiseIndex === undefined ? {} : { otherwise: otherwiseIndex }),
        }
        return entry
      }),
    Opaque: ({ name }) =>
      Effect.fail(new Unhashable({ reason: 'opaque', detail: `opaque node "${name}"` })),
    Rows: () => Effect.die('a bundle holds no fold: readiness refuses one first'),
  })

const childrenOf = (entry: BundleNode): ReadonlyArray<number> =>
  Match.valueTags(entry, {
    Lit: () => [],
    Path: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then: t, otherwise }) => [cond, t, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, index]) => index),
      ...(otherwise === undefined ? [] : [otherwise]),
    ],
  })

// ---------------------------------------------------------------------------
// Bounds, counted the same on encode and decode
// ---------------------------------------------------------------------------

/**
 * Every string and object key of the raw bundle within `maxStringLength`, its
 * nesting within `maxDepth` levels below the root; read before any Schema
 * decodes it, so a hostile value cannot run the decoder deep.
 */
const boundJson = (
  value: unknown,
  limits: ReadinessProfile['limits'],
): Effect.Effect<void, ArtifactLimitError> => {
  const visit = (at: unknown, depth: number): ArtifactLimitError | undefined => {
    if (typeof at === 'string') {
      return at.length > limits.maxStringLength
        ? new ArtifactLimitError({
            kind: 'string',
            limit: limits.maxStringLength,
            actual: at.length,
          })
        : undefined
    }
    if (at === null || typeof at !== 'object') return undefined
    if (depth > limits.maxDepth) {
      return new ArtifactLimitError({ kind: 'depth', limit: limits.maxDepth, actual: depth })
    }
    if (Array.isArray(at)) {
      for (const item of at) {
        const failed = visit(item, depth + 1)
        if (failed !== undefined) return failed
      }
      return undefined
    }
    for (const [key, field] of Object.entries(at)) {
      const failed = visit(key, depth) ?? visit(field, depth + 1)
      if (failed !== undefined) return failed
    }
    return undefined
  }
  const failed = visit(value, 0)
  return failed === undefined ? Effect.void : Effect.fail(failed)
}

const literalSize = (
  value: PortableLiteral,
): { readonly size: number; readonly height: number } => {
  if (value === null || typeof value !== 'object') return { size: 1, height: 0 }
  const items: ReadonlyArray<PortableLiteral> = Array.isArray(value)
    ? value
    : Object.values(value as Readonly<Record<string, PortableLiteral>>)
  let size = 1
  let height = 0
  for (const item of items) {
    const inner = literalSize(item)
    size += inner.size
    height = Math.max(height, inner.height + 1)
  }
  return { size, height }
}

/**
 * Each root's size as the artifact codec counts the tree it stands for (a node
 * each, a literal's values too, so a shared entry counts at every use) and its
 * depth, against the profile's limits; a path's segments against `maxDepth`.
 */
const measure = (
  table: Table,
  limits: ReadinessProfile['limits'],
): Effect.Effect<void, ArtifactLimitError> => {
  const cap = limits.maxNodes + 1
  const sizes: Array<number> = []
  const heights: Array<number> = []
  for (const entry of table.nodes) {
    if (entry._tag === 'Path' && entry.segments.length > limits.maxDepth) {
      return Effect.fail(
        new ArtifactLimitError({
          kind: 'depth',
          limit: limits.maxDepth,
          actual: entry.segments.length,
        }),
      )
    }
    if (entry._tag === 'Lit') {
      const { size, height } = literalSize(entry.value)
      sizes.push(1 + size)
      heights.push(height)
      continue
    }
    const kids = childrenOf(entry)
    sizes.push(
      Math.min(
        cap,
        kids.reduce((sum, kid) => sum + sizes[kid]!, 1),
      ),
    )
    heights.push(kids.reduce((most, kid) => Math.max(most, heights[kid]! + 1), 0))
  }
  for (const root of table.roots) {
    if (sizes[root]! > limits.maxNodes) {
      return Effect.fail(
        new ArtifactLimitError({ kind: 'nodes', limit: limits.maxNodes, actual: sizes[root]! }),
      )
    }
    if (heights[root]! > limits.maxDepth) {
      return Effect.fail(
        new ArtifactLimitError({ kind: 'depth', limit: limits.maxDepth, actual: heights[root]! }),
      )
    }
  }
  return Effect.void
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

interface Assembled {
  readonly table: Table
  readonly slots: ReadonlyArray<PortableSlot>
}

const assemble = (
  parts: ReadonlyArray<Part>,
  profile: ReadinessProfile,
  extra: ReadonlyArray<Refusal> = [],
  required: ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]> = [],
): Effect.Effect<Assembled, BundleError> =>
  Effect.gen(function* () {
    // The codec's own count first, tree by tree: it stops at the limit, so the walks after it are bounded.
    for (const { node } of parts) {
      yield* encodeForHash(wrap<never, unknown>(node), { limits: profile.limits })
    }
    const { slots, refusals } = checkParts(parts, profile, required)
    const all = [...refusals, ...extra]
    if (all.length > 0) return yield* new BundleRefusedError({ profile: profile.id, refusals: all })
    const table = yield* tableOf(
      parts.map(part => part.node),
      describeLive,
    )
    return { table, slots }
  })

/** Run the decoder's bounds on what the encoder wrote, so each accepts what the other does. */
const sealed = <B extends PortableBundleV1>(bundle: B, table: Table, profile: ReadinessProfile) =>
  Effect.as(
    Effect.andThen(boundJson(bundle, profile.limits), measure(table, profile.limits)),
    bundle,
  )

/**
 * Write `expr` as a bundle of `profile` (`Language.safeIntK3`), its paths
 * read against `env`, the Schema of each slice (`{ row: Account }`).
 *
 * Fails with `BundleRefusedError` listing every node outside the profile and
 * every path that cannot be a slot (a float, a list, a struct read whole, an
 * `Option`, a check a slot cannot carry); with `Hash.Unhashable` for an
 * `Opaque` node; and with `ArtifactLimitError` past the profile's limits.
 */
export const encodeExprBundle = <Shape extends Readonly<Record<string, Schema.Top>>>(
  expr: Expr<EnvOf<Shape>, unknown>,
  options: { readonly env: Shape; readonly profile: ReadinessProfile },
): Effect.Effect<PortableExprBundleV1, BundleError> =>
  Effect.gen(function* () {
    const { profile } = options
    const root = Schema.Struct(options.env).ast
    const { table, slots } = yield* assemble([{ label: '', node: expr.node, root }], profile)
    const hash = yield* fingerprint(wrap<never, unknown>(expr.node), { limits: profile.limits })
    const bundle: PortableExprBundleV1 = {
      _tag: 'Expr',
      codecVersion: CODEC_VERSION,
      profile: profile.id,
      fingerprint: hash,
      slots,
      nodes: table.nodes,
      node: table.roots[0]!,
    }
    return yield* sealed(bundle, table, profile)
  })

/** The roots a transition's paths are read against: `{ state, input, supplied }`, and `next` for `ensures`. */
const transitionRoots = (env: {
  readonly state: Schema.Top
  readonly input: Schema.Top
  readonly supplied: Schema.Top
}) => ({
  main: Schema.Struct(env).ast,
  ensures: Schema.Struct({ ...env, next: env.state }).ast,
})

const partsOfTransition = (
  terms: TransitionTerms,
  roots: ReturnType<typeof transitionRoots>,
): ReadonlyArray<Part> =>
  transitionParts(terms).map(part => ({
    ...part,
    root: part.label === 'ensures' ? roots.ensures : roots.main,
  }))

/** The bundle's writes and emits, given each part's index in the table (in `transitionParts` order). */
const transitionBody = (
  terms: TransitionTerms,
  writes: ReadonlyArray<Omit<BundleWrite, 'value'>>,
  roots: ReadonlyArray<number>,
) => {
  let next = 0
  const take = () => roots[next++]!
  const when = take()
  const bundleWrites = writes.map(write => ({ ...write, value: take() }))
  const emits = terms.emits.map(e => {
    const emitWhen = Option.isSome(e.when) ? take() : undefined
    return {
      tag: e.tag,
      ...(emitWhen === undefined ? {} : { when: emitWhen }),
      fields: e.fields.map(([field]) => [field, take()] as const),
    }
  })
  const ensures = Option.isSome(terms.ensures) ? take() : undefined
  return { when, writes: bundleWrites, emits, ...(ensures === undefined ? {} : { ensures }) }
}

/** The slot each write's requirements read, against the root they are read under. */
const requiredSlots = (
  writes: ReadonlyArray<Omit<BundleWrite, 'value'>>,
  root: SchemaAST.AST,
): ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]> =>
  writes.flatMap(({ requires }) => (requires ?? []).map(({ slot }) => [slot, root] as const))

const writesOf = (root: SchemaAST.AST, writes: ReadonlyArray<WriteTerm>) => {
  const stated: Array<Omit<BundleWrite, 'value'>> = []
  const refusals: Array<Refusal> = []
  for (const write of writes) {
    Result.match(writeOf(root, write), {
      onSuccess: ok => stated.push(ok),
      onFailure: refusal => refusals.push(refusal),
    })
  }
  return { stated, refusals }
}

/**
 * Write `transition` as a bundle of `profile`, its paths read against
 * `{ state, input, supplied }` built from its Schemas (and `next`, the state,
 * for `ensures`). A write is stated with its target's kind and nullability and
 * its way, `set` or `add`.
 *
 * Fails as `encodeExprBundle` does, and with `BundleRefusedError` for a
 * transition missing a Schema (`Transition.opaque`) or a write of another way.
 */
export const encodeTransitionBundle = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
  options: { readonly profile: ReadinessProfile },
): Effect.Effect<PortableTransitionBundleV1, BundleError> =>
  Effect.gen(function* () {
    const { profile } = options
    const schemas = Option.all({
      state: transition.stateSchema,
      input: transition.inputSchema,
      supplied: transition.suppliedSchema,
    })
    if (Option.isNone(schemas)) {
      return yield* new BundleRefusedError({
        profile: profile.id,
        refusals: [
          {
            at: '$',
            reason: 'slot',
            detail:
              'the transition has no state, input or supplied Schema to read its paths against',
          },
        ],
      })
    }
    const roots = transitionRoots(schemas.value)
    const writes = writesOf(roots.main, transition.writes)
    const { table, slots } = yield* assemble(
      partsOfTransition(transition, roots),
      profile,
      writes.refusals,
      requiredSlots(writes.stated, roots.main),
    )
    const hash = yield* transitionFingerprint(transition, { limits: profile.limits })
    const bundle: PortableTransitionBundleV1 = {
      _tag: 'Transition',
      codecVersion: CODEC_VERSION,
      profile: profile.id,
      fingerprint: hash,
      slots,
      nodes: table.nodes,
      ...transitionBody(transition, writes.stated, table.roots),
    }
    return yield* sealed(bundle, table, profile)
  })

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

const wireError = (detail: string) =>
  new ArtifactDecodeError({ phase: 'schema', path: '$', detail })

const decodeWire = Schema.decodeUnknownEffect(PortableBundleV1)

/** The bundle's roots in the order the encoder took them. */
const rootsOf = (bundle: PortableBundleV1): ReadonlyArray<number> =>
  Match.valueTags(bundle, {
    Expr: ({ node }) => [node],
    Transition: ({ when, writes, emits, ensures }) => [
      when,
      ...writes.map(w => w.value),
      ...emits.flatMap(e => [
        ...(e.when === undefined ? [] : [e.when]),
        ...e.fields.map(([, index]) => index),
      ]),
      ...(ensures === undefined ? [] : [ensures]),
    ],
  })

/** Refuse a table whose children do not come first, or which is not the one its roots give (an entry twice, unused, or out of order). */
const checkTable = (bundle: PortableBundleV1): Effect.Effect<Table, ArtifactDecodeError> =>
  Effect.gen(function* () {
    const roots = rootsOf(bundle)
    const nodes = bundle.nodes
    for (const [index, entry] of nodes.entries()) {
      if (childrenOf(entry).some(kid => kid >= index)) {
        return yield* Effect.fail(
          wireError(`node ${index} refers to a node that does not come before it`),
        )
      }
    }
    if (roots.some(root => root >= nodes.length)) {
      return yield* Effect.fail(wireError('a root refers to no node'))
    }
    const canonicalTable = yield* tableOf<number, never>(roots, (index, child) =>
      Match.valueTags(nodes[index]!, {
        Lit: entry => Effect.succeed<BundleNode>(entry),
        Path: entry => Effect.succeed<BundleNode>(entry),
        Call: entry =>
          Effect.map(Effect.forEach(entry.args, child), (args): BundleNode => ({ ...entry, args })),
        If: entry =>
          Effect.map(
            Effect.all([child(entry.cond), child(entry.then), child(entry.otherwise)]),
            ([cond, then, otherwise]): BundleNode => ({ ...entry, cond, then, otherwise }),
          ),
        Match: entry =>
          Effect.gen(function* () {
            const on = yield* child(entry.on)
            const cases = yield* Effect.forEach(entry.cases, ([label, i]) =>
              Effect.map(child(i), at => [label, at] as const),
            )
            const otherwise =
              entry.otherwise === undefined ? undefined : yield* child(entry.otherwise)
            const rewritten: BundleNode = {
              _tag: 'Match',
              on,
              cases,
              ...(otherwise === undefined ? {} : { otherwise }),
            }
            return rewritten
          }),
      }),
    )
    if (
      JSON.stringify(canonicalTable.nodes) !== JSON.stringify(nodes) ||
      JSON.stringify(canonicalTable.roots) !== JSON.stringify(roots)
    ) {
      return yield* Effect.fail(
        wireError(
          'nodes are not the table its roots give: an entry is repeated, unused or out of order',
        ),
      )
    }
    return canonicalTable
  })

/** Live nodes for the table, one per entry, each path's Schema resolved against `root`. */
const rebuild = (
  nodes: ReadonlyArray<BundleNode>,
  root: SchemaAST.AST,
): Effect.Effect<ReadonlyArray<Node.Node>, ArtifactDecodeError | UnknownOperationError> =>
  Effect.gen(function* () {
    const live: Array<Node.Node> = []
    const at = (index: number) => live[index]!
    for (const entry of nodes) {
      const node = yield* Match.valueTags(entry, {
        Lit: ({ value }) => Effect.succeed(Node.Lit({ value })),
        Path: ({ segments }) =>
          Effect.succeed(Node.Path({ segments, ast: resolveAstSegments(root, segments) })),
        Call: ({ op: id, args }) => {
          if (!isCoreOpId(id)) {
            return Effect.fail(
              new UnknownOperationError({
                op: id,
                kind: 'core',
                detail: `unknown core operator "${id}"`,
              }),
            )
          }
          const op = coreOps[id]
          return Effect.as(checkArity(op, args.length), Node.Call({ op, args: args.map(at) }))
        },
        If: ({ cond, then: t, otherwise }) =>
          Effect.succeed(Node.If({ cond: at(cond), then: at(t), otherwise: at(otherwise) })),
        Match: ({ on, cases, otherwise }) =>
          Effect.as(
            checkCaseLabels(
              at(on),
              cases.map(([label]) => label),
            ),
            Node.Match({
              on: at(on),
              cases: cases.map(([label, index]) => [label, at(index)] as const),
              otherwise: otherwise === undefined ? Option.none() : Option.some(at(otherwise)),
            }),
          ),
      })
      live.push(node)
    }
    return live
  })

/** The artifact the definition hash holds for one root: its tree, and its operators sorted. */
const artifactOf = (
  nodes: ReadonlyArray<BundleNode>,
  root: number,
  trees: ReadonlyArray<PortableNode>,
) => {
  const ops = new Set<string>()
  const seen = new Set<number>()
  const visit = (index: number): void => {
    if (seen.has(index)) return
    seen.add(index)
    const entry = nodes[index]!
    if (entry._tag === 'Call') ops.add(entry.op)
    childrenOf(entry).forEach(visit)
  }
  visit(root)
  return {
    codecVersion: CODEC_VERSION,
    node: trees[root]!,
    requiredOps: [...ops].sort(byCodeUnits).map(id => ({ _tag: 'Core' as const, id })),
  }
}

/**
 * The definition hash a bundle's content gives: each root written back as the
 * tree the artifact codec writes, and `reads` collected in the order the
 * payload's canonical text holds its paths (`docs/semantics.md`, "Content hashes").
 */
const fingerprintOf = (bundle: PortableBundleV1): Effect.Effect<string, Unhashable> => {
  const reads = new Map<object, PortableLiteral>()
  const trees: Array<PortableNode> = []
  const at = (index: number) => trees[index]!
  for (const entry of bundle.nodes) {
    trees.push(
      Match.valueTags(entry, {
        Lit: ({ value }): PortableNode => ({ _tag: 'Lit', value }),
        Path: ({ segments, read }): PortableNode => {
          const path = { _tag: 'Path' as const, segments }
          reads.set(path, read)
          return path
        },
        Call: ({ op, args }): PortableNode => ({
          _tag: 'Call',
          op: { _tag: 'Core', id: op },
          args: args.map(at),
        }),
        If: ({ cond, then: t, otherwise }): PortableNode => ({
          _tag: 'If',
          cond: at(cond),
          then: at(t),
          otherwise: at(otherwise),
        }),
        Match: ({ on, cases, otherwise }): PortableNode => ({
          _tag: 'Match',
          on: at(on),
          cases: cases.map(([label, index]) => [label, at(index)] as const),
          ...(otherwise === undefined ? {} : { otherwise: at(otherwise) }),
        }),
      }),
    )
  }
  const artifact = (root: number) => artifactOf(bundle.nodes, root, trees)
  const collect = (payload: object): ReadonlyArray<PortableLiteral> => {
    const inOrder: Array<PortableLiteral> = []
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(visit)
      if (value === null || typeof value !== 'object') return
      if (reads.has(value)) {
        inOrder.push(reads.get(value)!)
        return
      }
      const record = value as Readonly<Record<string, unknown>>
      for (const key of Object.keys(record).sort(byCodeUnits)) visit(record[key])
    }
    visit(payload)
    return inOrder
  }
  return Match.valueTags(bundle, {
    Expr: ({ node }) => {
      const payload = { artifact: artifact(node) }
      return digest(domains.expr, { ...payload, reads: collect(payload), calls: [] })
    },
    Transition: ({ when, writes, emits, ensures }) => {
      const payload = {
        when: artifact(when),
        writes: writes.map(w => ({ target: w.target, way: w.way, value: artifact(w.value) })),
        emits: emits.map(e => ({
          tag: e.tag,
          when: e.when === undefined ? null : artifact(e.when),
          fields: e.fields.map(([field, index]) => [field, artifact(index)] as const),
        })),
        ensures: ensures === undefined ? null : artifact(ensures),
      }
      return digest(domains.transition, { ...payload, reads: collect(payload), calls: [] })
    },
  })
}

type Env = Readonly<Record<string, Schema.Top>>
type DecodeFailure = ArtifactDecodeError | UnknownOperationError

const checkExprBundle = (
  bundle: PortableExprBundleV1,
  env: Env,
  profile: ReadinessProfile,
): Effect.Effect<Checked, DecodeFailure> =>
  Effect.gen(function* () {
    const root = Schema.Struct(env).ast
    const live = yield* rebuild(bundle.nodes, root)
    return checkParts([{ label: '', node: live[bundle.node]!, root }], profile)
  })

const describeWrite = ({ way, nullable, kind }: Omit<BundleWrite, 'value' | 'target'>): string =>
  `${way} of a ${nullable ? 'nullable ' : ''}${kind}`

const checkTransitionBundle = (
  bundle: PortableTransitionBundleV1,
  env: Env,
  profile: ReadinessProfile,
): Effect.Effect<Checked, DecodeFailure> =>
  Effect.gen(function* () {
    const { state, input, supplied } = env
    if (state === undefined || input === undefined || supplied === undefined) {
      return yield* Effect.fail(
        wireError('a transition bundle is read against { state, input, supplied }: env lacks one'),
      )
    }
    const roots = transitionRoots({ state, input, supplied })
    const live = yield* rebuild(bundle.nodes, roots.ensures)
    const at = (index: number) => live[index]!
    const terms = {
      when: { node: at(bundle.when) },
      writes: bundle.writes.map(w => ({ target: w.target, value: { node: at(w.value) } })),
      emits: bundle.emits.map(e => ({
        tag: e.tag,
        when: e.when === undefined ? Option.none() : Option.some(at(e.when)),
        fields: e.fields.map(([field, index]) => [field, at(index)] as const),
      })),
      ensures:
        bundle.ensures === undefined ? Option.none() : Option.some({ node: at(bundle.ensures) }),
    }
    const stated: Array<Omit<BundleWrite, 'value'>> = []
    const writeRefusals = bundle.writes.flatMap((given, i): ReadonlyArray<Refusal> =>
      Result.match(writeOf(roots.main, terms.writes[i]!), {
        onFailure: refusal => [refusal],
        onSuccess: write => {
          stated.push(write)
          const at = `write:${formatPath(given.target)}`
          if (
            write.kind !== given.kind ||
            write.nullable !== given.nullable ||
            write.way !== given.way
          ) {
            return [
              {
                at,
                reason: 'write',
                detail: `the bundle states ${describeWrite(given)}; its env and value give ${describeWrite(write)}`,
              },
            ]
          }
          const requires = JSON.stringify(write.requires ?? [])
          return requires === JSON.stringify(given.requires ?? [])
            ? []
            : [
                {
                  at,
                  reason: 'write',
                  detail: `the bundle's requires are not the ones its env gives: ${requires}`,
                },
              ]
        },
      }),
    )
    const checked = checkParts(
      partsOfTransition(terms, roots),
      profile,
      requiredSlots(stated, roots.main),
    )
    return { slots: checked.slots, refusals: [...checked.refusals, ...writeRefusals] }
  })

/**
 * Read a bundle written by `encodeExprBundle` or `encodeTransitionBundle`,
 * applying every check its encoder applies: the size bound counted the same
 * way, the profile, each `Match`'s labels as `Expr.match` checks them, each
 * slot and write against `env` (`{ state, input, supplied }` for a
 * transition), and the fingerprint against the one its content gives.
 *
 * Fails with `ArtifactDecodeError` for a malformed or non-canonical bundle or
 * one of another profile, `ArtifactLimitError` past the limits, and
 * `BundleRefusedError` with the refusals its encoder would give, or
 * `'fingerprint'` where the content does not give the hash it carries.
 */
export const decodeBundle = <Shape extends Readonly<Record<string, Schema.Top>>>(
  raw: unknown,
  options: { readonly env: Shape; readonly profile: ReadinessProfile },
): Effect.Effect<PortableBundleV1, BundleError> =>
  Effect.gen(function* () {
    const { profile, env } = options
    if (
      typeof raw === 'object' &&
      raw !== null &&
      'codecVersion' in raw &&
      raw.codecVersion !== CODEC_VERSION
    ) {
      return yield* Effect.fail(
        new ArtifactDecodeError({
          phase: 'version',
          path: '$.codecVersion',
          detail: `unsupported codecVersion ${String(raw.codecVersion)}; expected ${CODEC_VERSION}`,
        }),
      )
    }
    yield* boundJson(raw, profile.limits)
    const bundle = yield* decodeWire(raw, { onExcessProperty: 'error' }).pipe(
      Effect.mapError(error => wireError(String(error))),
    )
    if (bundle.profile !== profile.id) {
      return yield* Effect.fail(
        wireError(`the bundle is of profile ${bundle.profile}, expected ${profile.id}`),
      )
    }
    const table = yield* checkTable(bundle)
    yield* measure(table, profile.limits)

    const refused = (refusals: ReadonlyArray<Refusal>) =>
      new BundleRefusedError({ profile: profile.id, refusals })
    const checked = yield* Match.valueTags(bundle, {
      Expr: expr => checkExprBundle(expr, env, profile),
      Transition: transition => checkTransitionBundle(transition, env, profile),
    })
    if (checked.refusals.length > 0) return yield* refused(checked.refusals)
    if (JSON.stringify(checked.slots) !== JSON.stringify(bundle.slots)) {
      return yield* refused([
        {
          at: '$.slots',
          reason: 'slot',
          detail: `the bundle's slots are not the ones its paths read against env give: ${JSON.stringify(checked.slots)}`,
        },
      ])
    }
    const recomputed = yield* fingerprintOf(bundle)
    if (recomputed !== bundle.fingerprint) {
      return yield* refused([
        {
          at: '$.fingerprint',
          reason: 'fingerprint',
          detail: `the bundle carries ${bundle.fingerprint}; its content gives ${recomputed}`,
        },
      ])
    }
    return bundle
  })
