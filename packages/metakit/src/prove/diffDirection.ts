/**
 * Manifest-level change direction (`Prove.diffDirection`): runs `Tooling.manifest`
 * and `Tooling.semanticDiff` over two sets of live `DefinitionEntry`s, then
 * classifies every changed entry (`Expr`, `Transition`, `Machine`, `Fn`,
 * `Migration`) with `Prove.direction` / `Prove.schemaDirection`.
 *
 * Lives in `@doeixd/metakit/prove` so `@doeixd/metakit/tooling` stays Z3-free.
 */
import { Effect, Match, Option, Schema } from 'effect'
import type { EncodeError } from '../artifactSchema.js'
import { wrap } from '../build.js'
import { canonical, type Unhashable } from '../hash.js'
import * as Node from '../node.js'
import { andOp } from '../ops/bool.js'
import type { ProveOptions } from '../prove.js'
import { interfaceOfAst } from '../schemaInterface.js'
import type {
  DeclarationId,
  DefinitionEntry,
  DefinitionKind,
  DuplicateDeclarationError,
} from '../toolingDefinitions.js'
import { semanticDiff, type ManifestDiff } from '../toolingDiff.js'
import { manifest } from '../toolingManifest.js'
import * as Verdict from '../verdict.js'
import { ChangeDirection, direction } from './direction.js'
import { schemaDirection } from './schemaDirection.js'
import type { SolverUnavailableError } from './solve.js'

/** Options for `Prove.diffDirection`. */
export interface DiffDirectionOptions extends ProveOptions {
  /**
   * Schemas for `Definition.expr` entries and unattached `Transition`s whose
   * `stateSchema` is `Option.none()`. Entries needing a Schema that are absent
   * from this map report `ChangeDirection.Unknown({ ..., reason: 'no-schema' })`.
   */
  readonly schemas?: ReadonlyMap<DeclarationId, Schema.Top>
}

/** Per-entry direction verdict reported by `Prove.diffDirection`. */
export interface EntryDirection {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly direction: ChangeDirection
  /** Per-clause or per-arm breakdown (e.g. `when`/`ensures`, `state`/`arm:<tag>`). */
  readonly details: Readonly<Record<string, ChangeDirection>>
}

/** Result of `Prove.diffDirection`: the structural `ManifestDiff` plus semantic directions. */
export interface DiffDirectionReport {
  readonly diff: ManifestDiff
  readonly directions: ReadonlyArray<EntryDirection>
}

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const unknownDirection = (reason: string): ChangeDirection => {
  const proof = Verdict.Unknown(reason)
  return ChangeDirection.Unknown({ forward: proof, backward: proof, reason })
}

const conjoinClauses = (clauses: ReadonlyArray<{ readonly node: Node.Node }>) => {
  const node: Node.Node =
    clauses.length === 0
      ? Node.Lit({ value: true })
      : clauses.map(c => c.node).reduce((acc, next) => Node.Call({ op: andOp, args: [acc, next] }))
  return wrap<Record<string, unknown>, boolean | null>(node)
}

const sameSchemaInterface = (a: Schema.Top, b: Schema.Top): Effect.Effect<boolean> => {
  if (a.ast === b.ast) return Effect.succeed(true)
  return Effect.gen(function* () {
    const aText = yield* interfaceOfAst(a.ast, 'before').pipe(
      Effect.flatMap(iface => Effect.fromResult(canonical(iface))),
    )
    const bText = yield* interfaceOfAst(b.ast, 'after').pipe(
      Effect.flatMap(iface => Effect.fromResult(canonical(iface))),
    )
    return aText === bText
  }).pipe(Effect.catch(() => Effect.succeed(false)))
}

const sameOptionalSchema = (
  a: Option.Option<Schema.Top>,
  b: Option.Option<Schema.Top>,
): Effect.Effect<boolean> =>
  Option.isNone(a) && Option.isNone(b)
    ? Effect.succeed(true)
    : Option.isSome(a) && Option.isSome(b)
      ? sameSchemaInterface(a.value, b.value)
      : Effect.succeed(false)

const diffTransition = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Transition' }>['transition'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Transition' }>['transition'],
  options: DiffDirectionOptions | undefined,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    let stateSchema: Schema.Top | undefined
    if (Option.isSome(before.stateSchema) && Option.isSome(after.stateSchema)) {
      const same = yield* sameSchemaInterface(before.stateSchema.value, after.stateSchema.value)
      if (!same) {
        return {
          id,
          kind: 'transition' as const,
          direction: unknownDirection('state-schema-mismatch'),
          details: {},
        }
      }
      stateSchema = before.stateSchema.value
    } else if (Option.isNone(before.stateSchema) && Option.isNone(after.stateSchema)) {
      stateSchema = options?.schemas?.get(id)
      if (stateSchema === undefined) {
        return {
          id,
          kind: 'transition' as const,
          direction: unknownDirection('no-schema'),
          details: {},
        }
      }
    } else {
      return {
        id,
        kind: 'transition' as const,
        direction: unknownDirection('state-schema-mismatch'),
        details: {},
      }
    }

    if (!(yield* sameOptionalSchema(before.inputSchema, after.inputSchema))) {
      return {
        id,
        kind: 'transition' as const,
        direction: unknownDirection('input-schema-mismatch'),
        details: {},
      }
    }
    if (!(yield* sameOptionalSchema(before.suppliedSchema, after.suppliedSchema))) {
      return {
        id,
        kind: 'transition' as const,
        direction: unknownDirection('supplied-schema-mismatch'),
        details: {},
      }
    }

    const shape: Record<string, Schema.Top> = { state: stateSchema }
    if (Option.isSome(before.inputSchema)) shape['input'] = before.inputSchema.value
    if (Option.isSome(before.suppliedSchema)) shape['supplied'] = before.suppliedSchema.value

    const whenDir = yield* direction(
      shape,
      wrap<Record<string, unknown>, boolean | null>(before.when.node),
      wrap<Record<string, unknown>, boolean | null>(after.when.node),
      options,
    )
    const details: Record<string, ChangeDirection> = { when: whenDir }
    if (Option.isSome(before.ensures) && Option.isSome(after.ensures)) {
      details['ensures'] = yield* direction(
        { ...shape, next: stateSchema },
        wrap<Record<string, unknown>, boolean | null>(before.ensures.value.node),
        wrap<Record<string, unknown>, boolean | null>(after.ensures.value.node),
        options,
      )
    }
    return { id, kind: 'transition' as const, direction: whenDir, details }
  })

const diffFn = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Fn' }>['fn'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Fn' }>['fn'],
  options: DiffDirectionOptions | undefined,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    const beforeKeys = Object.keys(before.params).sort(byCodeUnits)
    const afterKeys = Object.keys(after.params).sort(byCodeUnits)
    if (beforeKeys.length !== afterKeys.length || beforeKeys.some((k, i) => k !== afterKeys[i])) {
      return {
        id,
        kind: 'fn' as const,
        direction: unknownDirection('params-schema-mismatch'),
        details: {},
      }
    }
    for (const key of beforeKeys) {
      if (!(yield* sameSchemaInterface(before.params[key]!, after.params[key]!))) {
        return {
          id,
          kind: 'fn' as const,
          direction: unknownDirection('params-schema-mismatch'),
          details: {},
        }
      }
    }
    const whereDir = yield* direction(
      before.params,
      conjoinClauses(before.whereClauses),
      conjoinClauses(after.whereClauses),
      options,
    )
    const details: Record<string, ChangeDirection> = { where: whereDir }
    if (before.ensuresClauses.length > 0 || after.ensuresClauses.length > 0) {
      if (
        Option.isSome(before.returnSchema) &&
        Option.isSome(after.returnSchema) &&
        (yield* sameSchemaInterface(before.returnSchema.value, after.returnSchema.value))
      ) {
        details['ensures'] = yield* direction(
          { ...before.params, result: before.returnSchema.value },
          conjoinClauses(before.ensuresClauses),
          conjoinClauses(after.ensuresClauses),
          options,
        )
      } else {
        details['ensures'] = unknownDirection('return-schema-mismatch')
      }
    }
    return { id, kind: 'fn' as const, direction: whereDir, details }
  })

const diffMachine = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Machine' }>['machine'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Machine' }>['machine'],
  options: DiffDirectionOptions | undefined,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    const stateDir = yield* schemaDirection(before.stateSchema, after.stateSchema, options)
    const sameState = yield* sameSchemaInterface(before.stateSchema, after.stateSchema)
    const details: Record<string, ChangeDirection> = { state: stateDir }
    const sharedTags = Object.keys(before.transitions)
      .filter(tag => Object.hasOwn(after.transitions, tag))
      .sort(byCodeUnits)

    for (const tag of sharedTags) {
      const bArm = before.transitions[tag]!
      const aArm = after.transitions[tag]!
      if (
        !sameState ||
        !(yield* sameOptionalSchema(bArm.inputSchema, aArm.inputSchema)) ||
        !(yield* sameOptionalSchema(bArm.suppliedSchema, aArm.suppliedSchema))
      ) {
        details[`arm:${tag}`] = unknownDirection('arm-schema-mismatch')
        continue
      }
      const shape: Record<string, Schema.Top> = { state: before.stateSchema }
      if (Option.isSome(bArm.inputSchema)) shape['input'] = bArm.inputSchema.value
      if (Option.isSome(bArm.suppliedSchema)) shape['supplied'] = bArm.suppliedSchema.value
      details[`arm:${tag}`] = yield* direction(
        shape,
        wrap<Record<string, unknown>, boolean | null>(bArm.when.node),
        wrap<Record<string, unknown>, boolean | null>(aArm.when.node),
        options,
      )
    }
    return { id, kind: 'machine' as const, direction: stateDir, details }
  })

const diffMigration = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Migration' }>['migration'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Migration' }>['migration'],
  options: DiffDirectionOptions | undefined,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    if (!(yield* sameSchemaInterface(before.fromSchema, after.fromSchema))) {
      return {
        id,
        kind: 'migration' as const,
        direction: unknownDirection('from-schema-mismatch'),
        details: {},
      }
    }
    if (!(yield* sameOptionalSchema(before.suppliedSchema, after.suppliedSchema))) {
      return {
        id,
        kind: 'migration' as const,
        direction: unknownDirection('supplied-schema-mismatch'),
        details: {},
      }
    }
    const shape: Record<string, Schema.Top> = { from: before.fromSchema }
    if (Option.isSome(before.suppliedSchema)) shape['supplied'] = before.suppliedSchema.value
    const whenDir = yield* direction(
      shape,
      wrap<Record<string, unknown>, boolean | null>(before.when.node),
      wrap<Record<string, unknown>, boolean | null>(after.when.node),
      options,
    )
    const details: Record<string, ChangeDirection> = { when: whenDir }
    if (Option.isSome(before.ensures) && Option.isSome(after.ensures)) {
      if (yield* sameSchemaInterface(before.toSchema, after.toSchema)) {
        details['ensures'] = yield* direction(
          { ...shape, to: before.toSchema },
          wrap<Record<string, unknown>, boolean | null>(before.ensures.value.node),
          wrap<Record<string, unknown>, boolean | null>(after.ensures.value.node),
          options,
        )
      } else {
        details['ensures'] = unknownDirection('to-schema-mismatch')
      }
    }
    return { id, kind: 'migration' as const, direction: whenDir, details }
  })

/**
 * Compare two live `DefinitionEntry` lists via `Tooling.manifest` +
 * `Tooling.semanticDiff` and compute semantic `ChangeDirection` verdicts for
 * every changed entry (`Expr`, `Transition`, `Machine`, `Fn`, `Migration`).
 */
export const diffDirection = (
  beforeEntries: ReadonlyArray<DefinitionEntry>,
  afterEntries: ReadonlyArray<DefinitionEntry>,
  options?: DiffDirectionOptions,
): Effect.Effect<
  DiffDirectionReport,
  DuplicateDeclarationError | EncodeError | SolverUnavailableError | Unhashable
> =>
  Effect.gen(function* () {
    const beforeManifest = yield* manifest(beforeEntries)
    const afterManifest = yield* manifest(afterEntries)
    const diff = semanticDiff(beforeManifest, afterManifest)

    const beforeById = new Map(beforeEntries.map(e => [e.id, e]))
    const afterById = new Map(afterEntries.map(e => [e.id, e]))
    const directions: Array<EntryDirection> = []

    const candidateIds = [...new Set([...diff.changed, ...diff.affected])].sort(byCodeUnits)
    for (const id of candidateIds) {
      const before = beforeById.get(id)
      const after = afterById.get(id)
      if (before === undefined || after === undefined) continue
      const entryDir: Option.Option<EntryDirection> = yield* Match.valueTags(before, {
        Expr: b =>
          Match.value(after).pipe(
            Match.tag('Expr', a => {
              const schema = options?.schemas?.get(id)
              if (schema === undefined) {
                return Effect.succeed(
                  Option.some<EntryDirection>({
                    id,
                    kind: 'expr',
                    direction: unknownDirection('no-schema'),
                    details: {},
                  }),
                )
              }
              return Effect.map(
                direction(
                  schema,
                  wrap<unknown, boolean | null>(b.expr.node),
                  wrap<unknown, boolean | null>(a.expr.node),
                  options,
                ),
                dir =>
                  Option.some<EntryDirection>({
                    id,
                    kind: 'expr',
                    direction: dir,
                    details: { expr: dir },
                  }),
              )
            }),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Transition: b =>
          Match.value(after).pipe(
            Match.tag('Transition', a =>
              Effect.map(diffTransition(id, b.transition, a.transition, options), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        TransitionContract: () =>
          Match.value(after).pipe(
            Match.tag('TransitionContract', () =>
              Effect.succeed(
                Option.some<EntryDirection>({
                  id,
                  kind: 'transition-spec',
                  direction: unknownDirection('transition-spec-diff-unsupported'),
                  details: {},
                }),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Fn: b =>
          Match.value(after).pipe(
            Match.tag('Fn', a => Effect.map(diffFn(id, b.fn, a.fn, options), Option.some)),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Machine: b =>
          Match.value(after).pipe(
            Match.tag('Machine', a =>
              Effect.map(diffMachine(id, b.machine, a.machine, options), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Migration: b =>
          Match.value(after).pipe(
            Match.tag('Migration', a =>
              Effect.map(diffMigration(id, b.migration, a.migration, options), Option.some),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Operation: () =>
          Match.value(after).pipe(
            Match.tag('Operation', () =>
              Effect.succeed(
                Option.some<EntryDirection>({
                  id,
                  kind: 'operation',
                  direction: unknownDirection('operation-diff-unsupported'),
                  details: {},
                }),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Relation: () =>
          Match.value(after).pipe(
            Match.tag('Relation', () =>
              Effect.succeed(
                Option.some<EntryDirection>({
                  id,
                  kind: 'relation',
                  direction: unknownDirection('relation-diff-unsupported'),
                  details: {},
                }),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Policy: () =>
          Match.value(after).pipe(
            Match.tag('Policy', () =>
              Effect.succeed(
                Option.some<EntryDirection>({
                  id,
                  kind: 'policy',
                  direction: unknownDirection('policy-diff-unsupported'),
                  details: {},
                }),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Kept: () =>
          Match.value(after).pipe(
            Match.tag('Kept', () =>
              Effect.succeed(
                Option.some<EntryDirection>({
                  id,
                  kind: 'kept',
                  direction: unknownDirection('kept-diff-unsupported'),
                  details: {},
                }),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
        Language: () =>
          Match.value(after).pipe(
            Match.tag('Language', () =>
              Effect.succeed(
                Option.some<EntryDirection>({
                  id,
                  kind: 'language',
                  direction: unknownDirection('language-diff-unsupported'),
                  details: {},
                }),
              ),
            ),
            Match.orElse(() => Effect.succeed(Option.none<EntryDirection>())),
          ),
      })
      if (Option.isSome(entryDir)) directions.push(entryDir.value)
    }

    return { diff, directions }
  })
