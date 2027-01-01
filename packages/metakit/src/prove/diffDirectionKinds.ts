/**
 * Per-kind semantic direction helpers for `Prove.diffDirection` (`Transition`,
 * `TransitionContract`, `Fn`, `Machine`, `Migration`, `Policy`, `Relation`).
 */
import { Effect, Option, type Schema } from 'effect'
import { nodeOf } from '../term.js'
import { wrap } from '../build.js'
import type * as Expr from '../expr.js'
import * as Node from '../node.js'
import { andOp } from '../ops/bool.js'
import { isTypedRelation } from '../relationHash.js'
import { areSame, bothSame } from '../schemaSame.js'
import type { DeclarationId, DefinitionEntry, DefinitionKind } from '../toolingDefinitions.js'
import { owedBeyond, owedReason } from '../transitionOwed.js'
import * as Verdict from '../verdict.js'
import type { EntryDirection } from './diffDirection.js'
import { ChangeDirection } from './direction.js'
import type { SolverUnavailableError } from './solve.js'
import { ownTransition } from '../transitionMade.js'

export interface DirectionBudget {
  readonly schemas: ReadonlyMap<DeclarationId, Schema.Top> | undefined
  readonly direction: (
    shape: Schema.Top | Readonly<Record<string, Schema.Top>>,
    before: Expr.Expr<any, boolean | null>,
    after: Expr.Expr<any, boolean | null>,
  ) => Effect.Effect<ChangeDirection, SolverUnavailableError>
  readonly schemaDirection: (
    before: Schema.Top,
    after: Schema.Top,
  ) => Effect.Effect<ChangeDirection, SolverUnavailableError>
}

export const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export const unknownDirection = (reason: string): ChangeDirection => {
  const proof = Verdict.Unknown(reason)
  return ChangeDirection.Unknown({ forward: proof, backward: proof, reason })
}

export const unsupportedEntry = (
  id: DeclarationId,
  kind: DefinitionKind,
  reason: string,
): EntryDirection => ({ id, kind, direction: unknownDirection(reason), details: {} })

const combineDirections = (
  dirs: ReadonlyArray<ChangeDirection>,
  emptyReason: string,
): ChangeDirection => {
  if (dirs.length === 0) return unknownDirection(emptyReason)
  let acc = dirs[0]!
  for (let i = 1; i < dirs.length; i++) {
    const next = dirs[i]!
    acc = ChangeDirection.$match(acc, {
      Unknown: () => acc,
      Incomparable: () => acc,
      Equal: () => next,
      Weaker: w =>
        ChangeDirection.$match(next, {
          Equal: () => w,
          Weaker: () => w,
          Stronger: s =>
            ChangeDirection.Incomparable({
              forward: s.forward,
              backward: w.backward,
              onlyBefore: s.witness,
              onlyAfter: w.witness,
            }),
          Incomparable: inc => inc,
          Unknown: u => u,
        }),
      Stronger: s =>
        ChangeDirection.$match(next, {
          Equal: () => s,
          Stronger: () => s,
          Weaker: w =>
            ChangeDirection.Incomparable({
              forward: s.forward,
              backward: w.backward,
              onlyBefore: s.witness,
              onlyAfter: w.witness,
            }),
          Incomparable: inc => inc,
          Unknown: u => u,
        }),
    })
  }
  return acc
}

const conjoinClauses = (clauses: ReadonlyArray<Expr.Expr<never, unknown>>) => {
  const node: Node.Node =
    clauses.length === 0
      ? Node.Lit({ value: true })
      : clauses.map(nodeOf).reduce((acc, next) => Node.Call({ op: andOp, args: [acc, next] }))
  return wrap<Record<string, unknown>, boolean | null>(node)
}

export const diffTransition = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Transition' }>['transition'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Transition' }>['transition'],
  budget: DirectionBudget,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    for (const side of [before, after]) {
      const owed = owedBeyond(ownTransition(side), ['state', 'input', 'supplied'])
      if (Option.isSome(owed)) return unsupportedEntry(id, 'transition', owedReason(owed.value))
    }
    let stateSchema: Schema.Top | undefined
    if (Option.isSome(before.stateSchema) && Option.isSome(after.stateSchema)) {
      if (!areSame(before.stateSchema.value.ast, after.stateSchema.value.ast)) {
        return unsupportedEntry(id, 'transition', 'state-schema-mismatch')
      }
      stateSchema = before.stateSchema.value
    } else if (Option.isNone(before.stateSchema) && Option.isNone(after.stateSchema)) {
      stateSchema = budget.schemas?.get(id)
      if (stateSchema === undefined) return unsupportedEntry(id, 'transition', 'no-schema')
    } else {
      return unsupportedEntry(id, 'transition', 'state-schema-mismatch')
    }
    if (!bothSame(before.inputSchema, after.inputSchema)) {
      return unsupportedEntry(id, 'transition', 'input-schema-mismatch')
    }
    if (!bothSame(before.suppliedSchema, after.suppliedSchema)) {
      return unsupportedEntry(id, 'transition', 'supplied-schema-mismatch')
    }
    const shape: Record<string, Schema.Top> = { state: stateSchema }
    if (Option.isSome(before.inputSchema)) shape['input'] = before.inputSchema.value
    if (Option.isSome(before.suppliedSchema)) shape['supplied'] = before.suppliedSchema.value
    const whenDir = yield* budget.direction(
      shape,
      wrap<Record<string, unknown>, boolean | null>(nodeOf(before.when)),
      wrap<Record<string, unknown>, boolean | null>(nodeOf(after.when)),
    )
    const details: Record<string, ChangeDirection> = { when: whenDir }
    if (Option.isSome(before.ensures) && Option.isSome(after.ensures)) {
      details['ensures'] = yield* budget.direction(
        { ...shape, next: stateSchema },
        wrap<Record<string, unknown>, boolean | null>(nodeOf(before.ensures.value)),
        wrap<Record<string, unknown>, boolean | null>(nodeOf(after.ensures.value)),
      )
    }
    return { id, kind: 'transition' as const, direction: whenDir, details }
  })

export const diffTransitionContract = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'TransitionContract' }>['contract'],
  after: Extract<DefinitionEntry, { readonly _tag: 'TransitionContract' }>['contract'],
  budget: DirectionBudget,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    if (!areSame(before.stateSchema.ast, after.stateSchema.ast)) {
      return unsupportedEntry(id, 'transition-spec', 'state-schema-mismatch')
    }
    if (!areSame(before.inputSchema.ast, after.inputSchema.ast)) {
      return unsupportedEntry(id, 'transition-spec', 'input-schema-mismatch')
    }
    if (!areSame(before.suppliedSchema.ast, after.suppliedSchema.ast)) {
      return unsupportedEntry(id, 'transition-spec', 'supplied-schema-mismatch')
    }
    const shape: Record<string, Schema.Top> = {
      state: before.stateSchema,
      input: before.inputSchema,
      supplied: before.suppliedSchema,
    }
    const requiresDir = yield* budget.direction(
      shape,
      conjoinClauses(before.requiresClauses),
      conjoinClauses(after.requiresClauses),
    )
    const details: Record<string, ChangeDirection> = { requires: requiresDir }
    if (before.ensuresClauses.length > 0 || after.ensuresClauses.length > 0) {
      details['ensures'] = yield* budget.direction(
        { ...shape, next: before.stateSchema },
        conjoinClauses(before.ensuresClauses),
        conjoinClauses(after.ensuresClauses),
      )
    }
    return { id, kind: 'transition-spec' as const, direction: requiresDir, details }
  })

export const diffFn = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Fn' }>['fn'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Fn' }>['fn'],
  budget: DirectionBudget,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    const beforeKeys = Object.keys(before.params).sort(byCodeUnits)
    const afterKeys = Object.keys(after.params).sort(byCodeUnits)
    if (beforeKeys.length !== afterKeys.length || beforeKeys.some((k, i) => k !== afterKeys[i])) {
      return unsupportedEntry(id, 'fn', 'params-schema-mismatch')
    }
    for (const key of beforeKeys) {
      if (!areSame(before.params[key]!.ast, after.params[key]!.ast)) {
        return unsupportedEntry(id, 'fn', 'params-schema-mismatch')
      }
    }
    const whereDir = yield* budget.direction(
      before.params,
      conjoinClauses(before.whereClauses),
      conjoinClauses(after.whereClauses),
    )
    const details: Record<string, ChangeDirection> = { where: whereDir }
    if (before.ensuresClauses.length > 0 || after.ensuresClauses.length > 0) {
      if (
        Option.isSome(before.returnSchema) &&
        Option.isSome(after.returnSchema) &&
        areSame(before.returnSchema.value.ast, after.returnSchema.value.ast)
      ) {
        details['ensures'] = yield* budget.direction(
          { ...before.params, result: before.returnSchema.value },
          conjoinClauses(before.ensuresClauses),
          conjoinClauses(after.ensuresClauses),
        )
      } else {
        details['ensures'] = unknownDirection('return-schema-mismatch')
      }
    }
    return { id, kind: 'fn' as const, direction: whereDir, details }
  })

export const diffMachine = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Machine' }>['machine'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Machine' }>['machine'],
  budget: DirectionBudget,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    const stateDir = yield* budget.schemaDirection(before.stateSchema, after.stateSchema)
    const sameState = areSame(before.stateSchema.ast, after.stateSchema.ast)
    const details: Record<string, ChangeDirection> = { state: stateDir }
    const sharedTags = Object.keys(before.transitions)
      .filter(tag => Object.hasOwn(after.transitions, tag))
      .sort(byCodeUnits)
    for (const tag of sharedTags) {
      const bArm = before.transitions[tag]!
      const aArm = after.transitions[tag]!
      if (
        !sameState ||
        !bothSame(bArm.inputSchema, aArm.inputSchema) ||
        !bothSame(bArm.suppliedSchema, aArm.suppliedSchema)
      ) {
        details[`arm:${tag}`] = unknownDirection('arm-schema-mismatch')
        continue
      }
      const shape: Record<string, Schema.Top> = { state: before.stateSchema }
      if (Option.isSome(bArm.inputSchema)) shape['input'] = bArm.inputSchema.value
      if (Option.isSome(bArm.suppliedSchema)) shape['supplied'] = bArm.suppliedSchema.value
      details[`arm:${tag}`] = yield* budget.direction(
        shape,
        wrap<Record<string, unknown>, boolean | null>(nodeOf(bArm.when)),
        wrap<Record<string, unknown>, boolean | null>(nodeOf(aArm.when)),
      )
    }
    return { id, kind: 'machine' as const, direction: stateDir, details }
  })

export const diffMigration = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Migration' }>['migration'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Migration' }>['migration'],
  budget: DirectionBudget,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    if (!areSame(before.fromSchema.ast, after.fromSchema.ast)) {
      return unsupportedEntry(id, 'migration', 'from-schema-mismatch')
    }
    if (!bothSame(before.suppliedSchema, after.suppliedSchema)) {
      return unsupportedEntry(id, 'migration', 'supplied-schema-mismatch')
    }
    const shape: Record<string, Schema.Top> = { from: before.fromSchema }
    if (Option.isSome(before.suppliedSchema)) shape['supplied'] = before.suppliedSchema.value
    const whenDir = yield* budget.direction(
      shape,
      wrap<Record<string, unknown>, boolean | null>(nodeOf(before.when)),
      wrap<Record<string, unknown>, boolean | null>(nodeOf(after.when)),
    )
    const details: Record<string, ChangeDirection> = { when: whenDir }
    if (Option.isSome(before.ensures) && Option.isSome(after.ensures)) {
      details['ensures'] = areSame(before.toSchema.ast, after.toSchema.ast)
        ? yield* budget.direction(
            { ...shape, to: before.toSchema },
            wrap<Record<string, unknown>, boolean | null>(nodeOf(before.ensures.value)),
            wrap<Record<string, unknown>, boolean | null>(nodeOf(after.ensures.value)),
          )
        : unknownDirection('to-schema-mismatch')
    }
    return { id, kind: 'migration' as const, direction: whenDir, details }
  })

export const diffPolicy = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Policy' }>['policy'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Policy' }>['policy'],
  budget: DirectionBudget,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    if (!areSame(before.rowSchema.ast, after.rowSchema.ast)) {
      return unsupportedEntry(id, 'policy', 'row-schema-mismatch')
    }
    if (!areSame(before.principalSchema.ast, after.principalSchema.ast)) {
      return unsupportedEntry(id, 'policy', 'principal-schema-mismatch')
    }
    if (
      !bothSame(
        Option.fromUndefinedOr(before.inputSchema),
        Option.fromUndefinedOr(after.inputSchema),
      )
    ) {
      return unsupportedEntry(id, 'policy', 'input-schema-mismatch')
    }
    const shape: Record<string, Schema.Top> = {
      row: before.rowSchema,
      principal: before.principalSchema,
      next: before.rowSchema,
    }
    if (before.inputSchema !== undefined) shape['input'] = before.inputSchema
    const sharedRules = Object.keys(before.rules)
      .filter(r => Object.hasOwn(after.rules, r))
      .sort(byCodeUnits)
    const details: Record<string, ChangeDirection> = {}
    const dirs: Array<ChangeDirection> = []
    for (const rule of sharedRules) {
      const dir = yield* budget.direction(
        shape,
        wrap<Record<string, unknown>, boolean | null>(nodeOf(before.rules[rule]!)),
        wrap<Record<string, unknown>, boolean | null>(nodeOf(after.rules[rule]!)),
      )
      details[`rule:${rule}`] = dir
      dirs.push(dir)
    }
    return {
      id,
      kind: 'policy' as const,
      direction: combineDirections(dirs, 'policy-rules-disjoint'),
      details,
    }
  })

export const diffRelation = (
  id: DeclarationId,
  before: Extract<DefinitionEntry, { readonly _tag: 'Relation' }>['relation'],
  after: Extract<DefinitionEntry, { readonly _tag: 'Relation' }>['relation'],
  budget: DirectionBudget,
): Effect.Effect<EntryDirection, SolverUnavailableError> =>
  Effect.gen(function* () {
    if (!isTypedRelation(before as unknown) || !isTypedRelation(after as unknown)) {
      return unsupportedEntry(id, 'relation', 'legacy-relation-direction-unsupported')
    }
    const fromDir = yield* budget.schemaDirection(before.from, after.from)
    const toDir = yield* budget.schemaDirection(before.to, after.to)
    return {
      id,
      kind: 'relation' as const,
      direction: combineDirections([fromDir, toDir], 'relation-empty'),
      details: { from: fromDir, to: toDir },
    }
  })
