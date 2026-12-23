/** Decoding and validation of wire artifacts (node tables) into typed `Expr`s. */
import { Effect, Match, Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import type { OptionBeside } from './absenceWrite.js'
import {
  checkCalls,
  checkForms,
  FROM_SLICES,
  FROM_VALUE,
  choosePathClaim,
  codecVersionError,
  narrowingProjector,
  pathCandidates,
  UNDESCRIBED,
  type Start,
} from './artifactClaims.js'
import { caseNarrowings, narrowedRead, readMayMiss, type Narrowing } from './caseNarrowing.js'
import {
  boundStrings,
  callsProblem,
  freeDistances,
  measureTable,
  tableProblem,
} from './artifactEntry.js'
import { coreOps, isCoreOpId } from './build.js'
import * as Node from './node.js'
import type { Top as OperationTop } from './operation.js'
import { wrap } from './ops/core.js'
import { folds } from './ops/folds.js'
import { format as formatPath, type EnvOf, type Expr } from './path.js'
import type {
  DecodeBaseOptions,
  DecodeEnvOptions,
  DecodeSchemaOptions,
} from './artifactDecodeOptions.js'
import {
  ArtifactClaimError,
  ArtifactDecodeError,
  ArtifactLimitError,
  CODEC_VERSION,
  PortableArtifact,
  UnknownOperationError,
  type ArtifactEntry,
  type ArtifactError,
} from './artifactSchema.js'
import { resolveLimits } from './artifactLimits.js'
import { emptyRegistry } from './artifactRegistry.js'
import { takeArtifact, checkArity, checkCaseLabels, copyLiteral } from './artifactWire.js'
import { openTaken } from './wireTake.js'
import {
  arrayElementAst,
  inferNodeKind,
  kindCompatible,
  kindOfAst,
  resolveRawSegments,
} from './artifactKinds.js'
import { elementAstOf, fitsResult, listAstOf, sameInterface } from './artifactResult.js'
import { canonical, type Hashable } from './hash.js'
import { optionInner } from './path.js'
import { keyedListOf, oneOfAsts, readOf, setListOf } from './pathSchema.js'
import { unwrapSuspend } from './schemaAdmits.js'
import { agreedHoldPlan, attachFieldHold, describeHoldPlan, type HoldPlan } from './writeHolds.js'
import {
  collectKeyedConstructors,
  collectOptionBesides,
  hydrateHoldPlan,
  type KeyedConstructor,
} from './writeHoldsCodec.js'
import { compileHoldPlan, writePlanOf } from './writeHoldsOf.js'

const toSet = <T>(
  input: ReadonlySet<T> | ReadonlyArray<T> | undefined,
): ReadonlySet<T> | undefined =>
  input === undefined ? undefined : input instanceof Set ? input : new Set(input)

const schemaError = (path: string, detail: string) =>
  new ArtifactDecodeError({ phase: 'schema', path, detail })

const decodeWire = Schema.decodeUnknownEffect(PortableArtifact)

// `takeArtifact`, `measureTable` and `boundStrings` have bounded the literal already.
const unbounded = { node: () => Effect.void, string: () => Effect.void }

interface Fold {
  readonly binder: Node.Binder
  readonly element: Option.Option<SchemaAST.AST>
}

/** Around a node: the folds (innermost last), each one's binder and element Schema, and the cases that narrow a union. */
interface Scope {
  readonly bound: ReadonlyArray<Fold>
  readonly narrowed: ReadonlyArray<Narrowing>
}

const decodeAgainstRoot = <Env, A>(
  raw: unknown,
  rootAst: SchemaAST.AST,
  resolveRootSegment: (segments: ReadonlyArray<string>) => Option.Option<SchemaAST.AST>,
  start: Start,
  options: DecodeBaseOptions<Schema.Top>,
): Effect.Effect<Expr<Env, A>, ArtifactError> =>
  Effect.gen(function* () {
    const versionFound = { present: false }
    const versionErr = codecVersionError(raw, versionFound)
    if (versionErr !== undefined) return yield* versionErr
    const limits = resolveLimits(options.limits)
    const taken = yield* takeArtifact(raw, limits, versionFound.present)
    const { nodes } = yield* decodeWire(openTaken(taken), { onExcessProperty: 'error' }).pipe(
      Effect.mapError(err => schemaError('$', String(err))),
    )
    if (nodes.length === 0)
      return yield* schemaError('$.nodes', 'an artifact holds at least one node')
    yield* boundStrings(nodes, limits.maxStringLength)
    const root = nodes.length - 1
    const problem = tableProblem(nodes, [root])
    if (problem !== undefined) return yield* schemaError('$.nodes', problem)
    for (const [index, entry] of nodes.entries()) {
      const wrong = callsProblem(entry)
      if (wrong !== undefined) return yield* schemaError(`$.nodes[${index}]`, wrong)
    }
    yield* measureTable(nodes, limits)

    const reg = options.registry ?? emptyRegistry
    const coreAllow = toSet(options.allowlist?.core)
    const foreignAllow =
      options.allowlist === undefined
        ? undefined
        : (toSet(options.allowlist.foreign) ?? new Set<string>())

    const resolveForeign = (
      id: string,
      version: number,
      calls: string | null | undefined,
    ): Effect.Effect<OperationTop, UnknownOperationError> => {
      const key = Node.foreignName({ id, version })
      if (!Node.isForeignAllowed(key, foreignAllow)) {
        return Effect.fail(
          new UnknownOperationError({
            op: key,
            kind: 'foreign',
            detail: `foreign operation ${key} is not permitted by allowlist`,
          }),
        )
      }
      return Option.match(reg.resolve(id, version, calls), {
        onNone: () =>
          Effect.fail(
            new UnknownOperationError({
              op: key,
              kind: 'foreign',
              detail: reg.operations.has(key)
                ? `no registered instantiation of ${key} has the signature ${String(calls ?? null)} the call holds`
                : `foreign operation ${key} is not registered`,
            }),
          ),
        onSome: Effect.succeed,
      })
    }

    const resolveCore = (id: string): Effect.Effect<Node.AnyOp, UnknownOperationError> => {
      if (!isCoreOpId(id)) {
        return Effect.fail(
          new UnknownOperationError({
            op: id,
            kind: 'core',
            detail: `unknown core operator "${id}"`,
          }),
        )
      }
      if (coreAllow !== undefined && !coreAllow.has(id)) {
        return Effect.fail(
          new UnknownOperationError({
            op: id,
            kind: 'core',
            detail: `core operator "${id}" is not permitted by allowlist`,
          }),
        )
      }
      return Effect.succeed(coreOps[id])
    }

    // A carried fact the receiver does not share refuses the artifact, after every
    // check of its shape, so an artifact the encoder could not have written is refused for that.
    const refusedClaims: Array<ArtifactClaimError> = []
    const claimLater = <A>(error: ArtifactClaimError, standIn: A) =>
      Effect.sync(() => {
        refusedClaims.push(error)
        return standIn
      })

    // What each path gives, by the receiver's Schema, where its own does not say it: a path
    // written with none, or one beneath a place that may hold no value. The result check reads it.
    const receiverReads = new WeakMap<Node.PathNode, Option.Option<SchemaAST.AST>>()
    const receiverRead = (path: Node.PathNode) => receiverReads.get(path) ?? Option.none()

    // An entry is one node per set of Match cases around it (a case may narrow a read inside it)
    // and, where it is open, per set of folds it reads.
    const free = freeDistances(nodes)
    const narrowingKey = narrowingProjector(nodes)
    const binderIds = new Map<Node.Binder, number>()
    const memo = new Map<string, Node.Node>()
    const maxVisits = Math.max(nodes.length * 16, 256)
    let visits = 0
    const memoKey = (index: number, { bound, narrowed }: Scope) =>
      [
        index,
        narrowingKey(index, narrowed),
        ...free[index]!.map(distance => {
          const fold = bound[bound.length - 1 - distance]
          if (fold === undefined) return -1
          let id = binderIds.get(fold.binder)
          if (id === undefined) binderIds.set(fold.binder, (id = binderIds.size))
          return id
        }),
      ].join(',')

    const rebuild = (index: number, scope: Scope): Effect.Effect<Node.Node, ArtifactError> =>
      Effect.suspend(() => {
        if (++visits > maxVisits) {
          return Effect.fail(
            new ArtifactLimitError({ kind: 'nodes', limit: maxVisits, actual: visits }),
          )
        }
        const key = memoKey(index, scope)
        const known = memo.get(key)
        if (known !== undefined) return Effect.succeed(known)
        return Effect.tap(rebuildEntry(nodes[index]!, scope), node =>
          Effect.sync(() => memo.set(key, node)),
        )
      })

    const collectStructs = (
      root: SchemaAST.AST,
      out: Array<SchemaAST.Objects> = [],
      seen: Set<SchemaAST.AST> = new Set(),
    ): ReadonlyArray<SchemaAST.Objects> => {
      const ast = unwrapSuspend(root)
      if (seen.has(ast)) return out
      seen.add(ast)
      const opt = optionInner(ast)
      if (Option.isSome(opt)) return collectStructs(opt.value, out, seen)
      const keyed = keyedListOf(ast)
      if (Option.isSome(keyed)) return collectStructs(keyed.value.list, out, seen)
      const set = setListOf(ast)
      if (Option.isSome(set)) return collectStructs(set.value.element, out, seen)
      if (SchemaAST.isObjects(ast)) {
        out.push(ast)
        for (const prop of ast.propertySignatures) collectStructs(prop.type, out, seen)
        for (const sig of ast.indexSignatures) collectStructs(sig.type, out, seen)
      } else if (SchemaAST.isArrays(ast)) {
        for (const el of ast.elements) collectStructs(el, out, seen)
        for (const rest of ast.rest) collectStructs(rest, out, seen)
      } else if (SchemaAST.isUnion(ast)) {
        for (const member of ast.types) collectStructs(member, out, seen)
      }
      return out
    }

    let cachedKeyedConstructors: Map<string, KeyedConstructor> | undefined
    let cachedOptionBesides: Map<string, OptionBeside | 'ambiguous'> | undefined
    let cachedResultStructs: ReadonlyArray<SchemaAST.Objects> | undefined
    let cachedRootStructs: ReadonlyArray<SchemaAST.Objects> | undefined

    const initHoldCaches = () => {
      if (cachedKeyedConstructors !== undefined) return
      cachedKeyedConstructors = new Map()
      cachedOptionBesides = new Map()
      for (const ast of [rootAst, options.result.ast]) {
        for (const compiled of [compileHoldPlan(ast, []), writePlanOf(ast, [])]) {
          if (Option.isSome(compiled)) {
            collectKeyedConstructors(compiled.value.plan, cachedKeyedConstructors)
            collectOptionBesides(compiled.value.plan, cachedOptionBesides)
          }
        }
      }
    }

    const getKeyedConstructors = (): ReadonlyMap<string, KeyedConstructor> => {
      initHoldCaches()
      return cachedKeyedConstructors!
    }

    const getOptionBesides = (): ReadonlyMap<string, OptionBeside | 'ambiguous'> => {
      initHoldCaches()
      return cachedOptionBesides!
    }

    const collectReceiverStructs = (): ReadonlyArray<SchemaAST.Objects> => {
      const out: Array<SchemaAST.Objects> = []
      const seen = new Set<SchemaAST.AST>()
      collectStructs(rootAst, out, seen)
      for (const rel of options.relations ?? []) {
        collectStructs(rel.from.ast, out, seen)
        if (rel.to !== undefined) collectStructs(rel.to.ast, out, seen)
      }
      for (const variants of reg.operations.values()) {
        for (const op of variants) {
          for (const arg of op.descriptor.args ?? []) collectStructs(arg.ast, out, seen)
          if (op.descriptor.result !== undefined) {
            collectStructs(op.descriptor.result.ast, out, seen)
          }
        }
      }
      return out
    }

    const canonicalDescriptor = (value: unknown): string | undefined =>
      Result.getOrUndefined(canonical(value as Hashable))

    const matchFieldPlans = (
      structs: ReadonlyArray<SchemaAST.Objects>,
      entries: ReadonlyArray<unknown>,
      valueArgs: ReadonlyArray<Node.Node>,
    ): ReadonlyMap<string, HoldPlan> => {
      const names = entries.flatMap(e =>
        Array.isArray(e) && typeof e[0] === 'string' ? [e[0]] : [],
      )
      const nameSet = new Set(names)
      const matching = structs.filter(member => {
        const declared = new Map(
          member.propertySignatures.flatMap(prop =>
            typeof prop.name === 'string' ? [[prop.name, prop.type] as const] : [],
          ),
        )
        if (!names.every(name => declared.has(name))) return false
        for (const [name, type] of declared) {
          if (absenceOf(type).forms.omitted) continue
          if (!nameSet.has(name)) return false
          if (SchemaAST.isLiteral(type)) {
            const idx = names.indexOf(name)
            const val = valueArgs[idx]
            if (val === undefined || !Node.$is('Lit')(val) || val.value !== type.literal) {
              return false
            }
          }
        }
        for (const entry of entries) {
          if (!Array.isArray(entry) || typeof entry[0] !== 'string') return false
          const type = declared.get(entry[0])
          if (type === undefined) return false
          const abs = absenceOf(type)
          if (entry[1] !== abs.isOption || Boolean(entry[2]) !== (abs.absentWrite === 'omit')) {
            return false
          }
          if (entry.length !== 4) continue
          const compiled = writePlanOf(type, [])
          if (Option.isNone(compiled)) return false
          const want = canonicalDescriptor(describeHoldPlan(compiled.value.plan))
          const got = canonicalDescriptor(entry[3])
          if (want === undefined || got !== want) return false
        }
        return true
      })
      const plans = new Map<string, HoldPlan>()
      if (matching.length === 0) return plans
      for (const name of names) {
        const candidates = matching.map(member => {
          const prop = member.propertySignatures.find(p => p.name === name)
          return prop === undefined
            ? Option.none<HoldPlan>()
            : Option.map(writePlanOf(prop.type, []), c => c.plan)
        })
        const agreed = agreedHoldPlan(candidates)
        if (Option.isSome(agreed)) plans.set(name, agreed.value)
      }
      return plans
    }

    const restoreRecMakeSpec = (
      specArg: Node.Node,
      valueArgs: ReadonlyArray<Node.Node>,
    ): Effect.Effect<Node.Node, ArtifactDecodeError> => {
      if (!Node.$is('Lit')(specArg) || !Array.isArray(specArg.value)) {
        return Effect.succeed(specArg)
      }
      const hasDescriptors = specArg.value.some(entry => Array.isArray(entry) && entry.length >= 4)
      let expectedPlans: ReadonlyMap<string, HoldPlan> | undefined
      if (hasDescriptors) {
        cachedResultStructs ??= collectStructs(options.result.ast)
        expectedPlans = matchFieldPlans(cachedResultStructs, specArg.value, valueArgs)
        if (expectedPlans.size === 0) {
          cachedRootStructs ??= collectReceiverStructs()
          expectedPlans = matchFieldPlans(cachedRootStructs, specArg.value, valueArgs)
        }
      }
      let changed = false
      const rebuilt: Array<unknown> = []
      for (const entry of specArg.value) {
        if (Array.isArray(entry) && entry.length >= 4) {
          if (
            entry.length !== 4 ||
            typeof entry[0] !== 'string' ||
            typeof entry[1] !== 'boolean' ||
            typeof entry[2] !== 'boolean'
          ) {
            return Effect.fail(
              schemaError('Call.args[0]', 'rec.make field spec tuple has an invalid shape'),
            )
          }
          const expectedPlan = expectedPlans?.get(entry[0])
          if (expectedPlan === undefined) {
            return Effect.fail(
              schemaError(
                'Call.args[0]',
                `rec.make field "${entry[0]}" carries a hold descriptor with no matching receiver Schema`,
              ),
            )
          }
          const hydrated = hydrateHoldPlan(
            entry[3],
            getKeyedConstructors(),
            expectedPlan,
            getOptionBesides(),
          )
          if (Option.isNone(hydrated)) {
            return Effect.fail(
              schemaError(
                'Call.args[0]',
                `rec.make field "${entry[0]}" carries an unknown or unresolvable hold descriptor`,
              ),
            )
          }
          rebuilt.push(attachFieldHold(entry[0], entry[1], entry[2], hydrated))
          changed = true
        } else {
          rebuilt.push(entry)
        }
      }
      return Effect.succeed(changed ? Node.Lit({ value: rebuilt }) : specArg)
    }

    const rebuildEntry = (
      entry: ArtifactEntry,
      scope: Scope,
    ): Effect.Effect<Node.Node, ArtifactError> =>
      Match.valueTags(entry, {
        // Copied with own properties, so a key such as `__proto__` stays a key.
        Lit: ({ value }) =>
          copyLiteral(value, 0, unbounded).pipe(
            Effect.catchTag('UnsupportedNodeError', err =>
              Effect.fail(schemaError('Lit', err.detail)),
            ),
            Effect.map(literal => Node.Lit({ value: literal })),
          ),
        // The read the case around it narrows the path to, or the whole one: whichever the artifact carries.
        Path: ({ segments, bound: distance, read, forms: carried }) =>
          Effect.gen(function* () {
            const { binder, raw } = yield* resolvePath(segments, distance, scope.bound)
            const formed = yield* formsOf(segments, carried)
            const parts = {
              ...(binder === undefined ? {} : { bound: binder }),
              ...(formed === undefined ? {} : { forms: formed }),
            }
            const at = formatPath(segments)
            // A path written with no Schema (`read: null`) is refused when the receiver resolves a
            // Schema (or inside a fold whose element has no Schema) unless `allowUntypedReads` is set;
            // when permitted, it reads every position as storage and carries no Schema here either.
            const wideAt = (prefix: ReadonlyArray<string>) =>
              declaredAt(prefix, distance, scope.bound)
            const candidates = pathCandidates(scope.narrowed, binder, segments, raw, wideAt, start)
            const wideCandidate = candidates[candidates.length - 1]!
            const given = (ast: SchemaAST.AST): SchemaAST.AST =>
              readMayMiss(scope.narrowed, binder, segments, wideAt)
                ? oneOfAsts([ast, Schema.Null.ast])
                : ast
            if (read === null) {
              yield* checkForms(formed, segments.length + 1, () => UNDESCRIBED, at).pipe(
                Effect.catchTag('ArtifactClaimError', error => claimLater(error, undefined)),
              )
              if (
                (Option.isSome(raw) || distance !== undefined) &&
                options.allowUntypedReads !== true
              ) {
                return yield* claimLater(
                  new ArtifactClaimError({
                    fact: 'read',
                    at,
                    detail: Option.isSome(raw)
                      ? `path "${at}" carries a null read interface where the receiver resolves a Schema`
                      : `path "${at}" reads a fold element with no Schema; pass allowUntypedReads: true or supply the fold's Schema`,
                  }),
                  Node.Path({ segments: [...segments], ast: Option.none(), ...parts }),
                )
              }
              const path = Node.Path({ segments: [...segments], ast: Option.none(), ...parts })
              receiverReads.set(path, Option.map(raw, given))
              return path
            }
            const matched = yield* choosePathClaim(
              read,
              formed,
              segments.length + 1,
              candidates,
              at,
            ).pipe(Effect.catchTag('ArtifactClaimError', error => claimLater(error, wideCandidate)))
            const set = Option.isSome(matched.raw) ? readOf(matched.raw.value).set : undefined
            const path = Node.Path({
              segments: [...segments],
              ast: matched.read,
              ...parts,
              ...(set === undefined ? {} : { set }),
            })
            receiverReads.set(path, Option.map(matched.read, given))
            return path
          }),
        Call: ({ op, args, calls }) =>
          Effect.gen(function* () {
            const resolvedOp: Node.AnyOp = yield* Match.valueTags(op, {
              Core: ({ id }) => resolveCore(id),
              Foreign: ({ id, version }) =>
                Effect.flatMap(resolveForeign(id, version, calls), found =>
                  checkCalls(calls, found.descriptor).pipe(
                    Effect.catchTag('ArtifactClaimError', error => claimLater(error, undefined)),
                    Effect.as(found.descriptor),
                  ),
                ),
            })
            const rebuiltArgs = yield* Effect.forEach(args, arg => rebuild(arg, scope))
            yield* checkArity(resolvedOp, rebuiltArgs)
            if (
              !Node.isForeign(resolvedOp) &&
              resolvedOp.id === 'rec.make' &&
              rebuiltArgs.length > 0
            ) {
              const restoredSpec = yield* restoreRecMakeSpec(rebuiltArgs[0]!, rebuiltArgs.slice(1))
              if (restoredSpec !== rebuiltArgs[0]) {
                return Node.Call({ op: resolvedOp, args: [restoredSpec, ...rebuiltArgs.slice(1)] })
              }
            }
            return Node.Call({ op: resolvedOp, args: rebuiltArgs })
          }),
        If: ({ cond, then: t, otherwise }) =>
          Effect.map(
            Effect.all([rebuild(cond, scope), rebuild(t, scope), rebuild(otherwise, scope)]),
            ([c, th, el]) => Node.If({ cond: c, then: th, otherwise: el }),
          ),
        Match: ({ on, cases, otherwise }) =>
          Effect.gen(function* () {
            const rebuiltOn = yield* rebuild(on, scope)
            const narrowings = yield* narrowingsOf(nodes[on]!, scope)
            const rebuiltCases = yield* Effect.forEach(cases, ([label, arm]) => {
              const narrowing = narrowings.get(label)
              const inCase =
                narrowing === undefined
                  ? scope
                  : { bound: scope.bound, narrowed: [...scope.narrowed, narrowing] }
              return Effect.map(rebuild(arm, inCase), node => [label, node] as const)
            })
            yield* checkCaseLabels(
              rebuiltOn,
              rebuiltCases.map(([label]) => label),
            )
            return Node.Match({
              on: rebuiltOn,
              cases: rebuiltCases,
              otherwise:
                otherwise === undefined
                  ? Option.none()
                  : Option.some(yield* rebuild(otherwise, scope)),
            })
          }),
        Rows: rows => rebuildRows(rows, scope),
      })

    /** What a `Match` on `on` narrows each case to, where `on` reads a union's tag. */
    const narrowingsOf = (
      on: ArtifactEntry,
      scope: Scope,
    ): Effect.Effect<ReadonlyMap<string, Narrowing>, ArtifactDecodeError> => {
      if (on._tag !== 'Path' || on.segments.length === 0) return Effect.succeed(new Map())
      const prefix = on.segments.slice(0, -1)
      return Effect.map(resolvePath(prefix, on.bound, scope.bound), ({ binder, raw }) => {
        const narrowed = narrowedRead(scope.narrowed, binder, prefix)
        return caseNarrowings(binder, on.segments, Option.isSome(narrowed) ? narrowed : raw)
      })
    }

    /**
     * The forms a path entry carries (`Node.PathNode.forms`), one per position.
     * They are part of what the path means, and so of its hash: a receiver
     * reads the path as it was written.
     */
    const formsOf = (
      segments: ReadonlyArray<string>,
      carried: ReadonlyArray<Node.HeldRead> | undefined,
    ): Effect.Effect<ReadonlyArray<Node.HeldRead> | undefined, ArtifactError> =>
      carried === undefined || carried.length === segments.length + 1
        ? Effect.succeed(carried === undefined ? undefined : [...carried])
        : schemaError(
            'Path.forms',
            `path "${formatPath(segments)}" carries ${carried.length} forms for ${segments.length + 1} positions`,
          )

    /** The Schema, as declared, that `segments` reads from the root or from the fold `distance` out; none where unknown. */
    const declaredAt = (
      segments: ReadonlyArray<string>,
      distance: number | undefined,
      bound: ReadonlyArray<Fold>,
    ): Option.Option<SchemaAST.AST> => {
      if (distance !== undefined) {
        const fold = bound[bound.length - 1 - distance]
        return fold === undefined
          ? Option.none()
          : Option.flatMap(fold.element, element => resolveRawSegments(element, segments))
      }
      return segments.length === 0 ? Option.some(rootAst) : resolveRootSegment(segments)
    }

    /**
     * The fold `segments` reads from (none: the root) and its Schema there, before any case
     * narrows it: as declared (`raw`).
     */
    const resolvePath = (
      segments: ReadonlyArray<string>,
      distance: number | undefined,
      bound: ReadonlyArray<Fold>,
    ): Effect.Effect<
      {
        readonly binder: Node.Binder | undefined
        readonly raw: Option.Option<SchemaAST.AST>
      },
      ArtifactDecodeError
    > =>
      Effect.gen(function* () {
        const found = (binder: Node.Binder | undefined, raw: Option.Option<SchemaAST.AST>) => ({
          binder,
          raw,
        })
        if (distance !== undefined) {
          const fold = bound[bound.length - 1 - distance]
          if (fold === undefined) {
            return yield* new ArtifactDecodeError({
              phase: 'scope',
              path: formatPath(segments),
              detail: `path "${formatPath(segments)}" reads the element of the fold ${distance} out, past the ${bound.length} it is inside`,
            })
          }
          if (Option.isNone(fold.element)) return found(fold.binder, Option.none())
          const resolved = resolveRawSegments(fold.element.value, segments)
          if (Option.isNone(resolved)) {
            return yield* new ArtifactDecodeError({
              phase: 'scope',
              path: formatPath(segments),
              detail: `path "${formatPath(segments)}" is not a field of the element of the fold ${distance} out`,
            })
          }
          return found(fold.binder, resolved)
        }
        if (segments.length === 0) return found(undefined, Option.some(rootAst))
        const resolved = resolveRootSegment(segments)
        if (Option.isNone(resolved)) {
          return yield* new ArtifactDecodeError({
            phase: 'scope',
            path: formatPath(segments),
            detail: `path "${formatPath(segments)}" does not exist in the target environment Schema`,
          })
        }
        return found(undefined, resolved)
      })

    const rebuildRows = (
      rows: Extract<ArtifactEntry, { readonly _tag: 'Rows' }>,
      scope: Scope,
    ): Effect.Effect<Node.Node, ArtifactError> =>
      Effect.gen(function* () {
        if (rows.set.length > 0 && rows.fold !== 'patch') {
          return yield* schemaError(
            'Rows.set',
            `Rows.set is only valid for fold "patch", got "${rows.fold}"`,
          )
        }
        if (
          rows.value === undefined &&
          (rows.fold === 'sum' ||
            rows.fold === 'min' ||
            rows.fold === 'max' ||
            rows.fold === 'countDistinct' ||
            rows.fold === 'reduce')
        ) {
          return yield* schemaError(
            'Rows.value',
            `Rows with fold "${rows.fold}" requires a value expression`,
          )
        }
        let elementAst: Option.Option<SchemaAST.AST> = Option.none()
        const over: Node.RowsOver = yield* Match.valueTags(rows.over, {
          List: ({ list }) =>
            Effect.flatMap(rebuild(list, scope), source => {
              if (Node.$is('Lit')(source) && !Array.isArray(source.value)) {
                return Effect.fail(
                  new ArtifactDecodeError({
                    phase: 'type',
                    path: 'Rows.over.list',
                    detail: 'Rows List source literal must be an array',
                  }),
                )
              }
              const knownList = listAstOf(source, receiverRead)
              if (Option.isSome(knownList)) {
                const element = arrayElementAst(knownList.value)
                if (Option.isNone(element)) {
                  const where = Node.$is('Path')(source)
                    ? formatPath(source.segments)
                    : 'Rows.over.list'
                  return Effect.fail(
                    new ArtifactDecodeError({
                      phase: 'type',
                      path: where,
                      detail: `Rows List source "${where}" is not an array Schema`,
                    }),
                  )
                }
                elementAst = element
              } else {
                elementAst = elementAstOf(source, receiverRead)
              }
              return Effect.succeed(Node.RowsOver.List({ list: source }))
            }),
          Related: ({ of, relation, cardinality }) =>
            Effect.flatMap(rebuild(of, scope), source => {
              const matching = (options.relations ?? []).filter(rel => rel.name === relation)
              let chosen = matching.length === 1 ? matching[0] : undefined
              if (matching.length > 1 && Node.$is('Path')(source)) {
                const sourceAst = Option.orElse(source.ast, () => receiverRead(source))
                if (Option.isSome(sourceAst)) {
                  const byTo = matching.filter(
                    rel => rel.to !== undefined && sameInterface(sourceAst.value, rel.to.ast),
                  )
                  if (byTo.length === 1) chosen = byTo[0]
                }
              }
              if (matching.length > 1 && chosen === undefined) {
                return Effect.fail(
                  new ArtifactDecodeError({
                    phase: 'scope',
                    path: `Rows.over.${relation}`,
                    detail: `ambiguous relation "${relation}" in decode options`,
                  }),
                )
              }
              if (chosen !== undefined) {
                elementAst = Option.some(chosen.from.ast)
                return Effect.succeed(
                  Node.RowsOver.Related({
                    of: source,
                    relation,
                    ...(chosen.to === undefined ? {} : { ref: chosen }),
                    ...(cardinality === undefined ? {} : { cardinality }),
                  }),
                )
              }
              if (Node.$is('Path')(source)) {
                const sourceAst = Option.orElse(source.ast, () => receiverRead(source))
                const relField = Option.flatMap(sourceAst, ast =>
                  resolveRawSegments(ast, [Node.relatedSegment(relation)]),
                )
                elementAst = Option.flatMap(relField, arrayElementAst)
              }
              return Effect.succeed(
                Node.RowsOver.Related({
                  of: source,
                  relation,
                  ...(cardinality === undefined ? {} : { cardinality }),
                }),
              )
            }),
        })
        let foreignOp: Node.ForeignOp | undefined = undefined
        if (rows.op !== undefined) {
          if (rows.fold !== 'reduce') {
            return yield* schemaError(
              'Rows.op',
              `Rows.op is only valid for fold "reduce", got "${rows.fold}"`,
            )
          }
          foreignOp = (yield* resolveForeign(rows.op.id, rows.op.version, rows.calls)).descriptor
          yield* checkCalls(rows.calls, foreignOp).pipe(
            Effect.catchTag('ArtifactClaimError', error => claimLater(error, undefined)),
          )
        } else if (rows.fold === 'reduce') {
          return yield* schemaError('Rows.op', 'Rows with fold "reduce" requires an op reference')
        }
        const binder = Node.binder()
        const inner: Scope = {
          bound: [...scope.bound, { binder, element: elementAst }],
          narrowed: scope.narrowed,
        }
        const where =
          rows.where === undefined ? Option.none() : Option.some(yield* rebuild(rows.where, inner))
        const value =
          rows.value === undefined ? Option.none() : Option.some(yield* rebuild(rows.value, inner))
        const seenSetFields = new Set<string>()
        const set = yield* Effect.forEach(rows.set, ([field, index]) =>
          Effect.gen(function* () {
            if (seenSetFields.has(field)) {
              return yield* schemaError('Rows.set', `duplicate Rows.set field "${field}"`)
            }
            seenSetFields.add(field)
            if (Option.isSome(elementAst)) {
              if (Option.isNone(resolveRawSegments(elementAst.value, [field]))) {
                return yield* new ArtifactDecodeError({
                  phase: 'scope',
                  path: `Rows.set.${field}`,
                  detail: `Rows.set field "${field}" does not exist on the fold element Schema`,
                })
              }
            } else if (field === '__proto__' || options.allowUntypedReads !== true) {
              return yield* new ArtifactDecodeError({
                phase: 'scope',
                path: `Rows.set.${field}`,
                detail: `Rows.set field "${field}" cannot be validated without an element Schema`,
              })
            }
            return [field, yield* rebuild(index, inner)] as const
          }),
        )
        return Node.Rows({
          fold: folds[rows.fold],
          over,
          where,
          value,
          set,
          ...(foreignOp === undefined ? {} : { op: foreignOp }),
          binder,
        })
      })

    const decodedNode = yield* rebuild(root, { bound: [], narrowed: [] })
    // This gives the error that names both kinds, before a claim's; `fitsResult` below decides.
    const inferredKind = inferNodeKind(decodedNode)
    if (!kindCompatible(inferredKind, options.result.ast)) {
      return yield* new ArtifactDecodeError({
        phase: 'type',
        path: '$',
        detail: `decoded expression has kind "${inferredKind}", which is incompatible with expected result Schema (${kindOfAst(options.result.ast)})`,
      })
    }
    const claim = refusedClaims[0]
    if (claim !== undefined) return yield* claim
    // Nothing checks the value when the expression is evaluated, so the decoder proves it.
    if (!fitsResult(decodedNode, options.result.ast, receiverRead)) {
      return yield* new ArtifactDecodeError({
        phase: 'type',
        path: '$',
        detail:
          'the decoded expression is not proven to give only values of the expected result Schema: a literal outside it, or a term whose values the Schema does not admit by its kind, checks and fields',
      })
    }
    return wrap<Env, A>(decodedNode)
  })

/**
 * Decode and validate a wire artifact into a typed `Expr<EnvOf<Shape>, R['Type']>`
 * over a multi-slice environment `{ slice: Schema }`. Each interface and
 * `calls` the artifact carries is checked against `env` and the registry:
 * one that is not the receiver's fails with `ArtifactClaimError`. A path
 * written with `read: null` is refused when `env` resolves a Schema there
 * unless `allowUntypedReads: true` is passed. The expression must be proven to give only values of
 * `result` (a literal is checked against it): one that is not fails with
 * `ArtifactDecodeError`, phase `type`.
 */
export const decodeExpr = <
  Shape extends Readonly<Record<string, Schema.Top>>,
  R extends Schema.Top,
>(
  raw: unknown,
  options: DecodeEnvOptions<Shape, R>,
): Effect.Effect<Expr<EnvOf<Shape>, R['Type']>, ArtifactError> => {
  const rootSchema = Schema.Struct(options.env)
  return decodeAgainstRoot<EnvOf<Shape>, R['Type']>(
    raw,
    rootSchema.ast,
    segments => {
      const slice = segments[0]!
      if (!Object.hasOwn(options.env, slice)) return Option.none()
      const sliceSchema = options.env[slice]!
      return resolveRawSegments(sliceSchema.ast, segments.slice(1))
    },
    FROM_SLICES,
    options,
  )
}

/**
 * Decode and validate a wire artifact into a typed `Expr<S['Type'], R['Type']>`
 * over a single `Schema`, with the checks `decodeExpr` makes.
 * A term of a transition starts in a record of slices (`state`, `input`): decode
 * that with `decodeExpr`.
 */
export const decodeForSchema = <S extends Schema.Top, R extends Schema.Top>(
  raw: unknown,
  options: DecodeSchemaOptions<S, R>,
): Effect.Effect<Expr<S['Type'], R['Type']>, ArtifactError> =>
  decodeAgainstRoot<S['Type'], R['Type']>(
    raw,
    options.schema.ast,
    segments => resolveRawSegments(options.schema.ast, segments),
    FROM_VALUE,
    options,
  )
