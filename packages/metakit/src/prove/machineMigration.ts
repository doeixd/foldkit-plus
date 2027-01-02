/**
 * Prover for `MachineMigration<M1, M2>` (`Prove.machineMigration`): verifies
 * the state migration, checks each kept or upcast arm's input and supplied
 * Schema preservation, and computes each shared arm's guard `ChangeDirection`.
 */
import { Effect, Match, Option, Schema } from 'effect'
import { nodeOf } from '../term.js'
import type { Slice } from '../abstract/check.js'
import { declaredUnder, heldRead, outside, replaceReads } from '../abstract/readers.js'
import { wrap } from '../build.js'
import * as Expr from '../expr.js'
import { substituteRoot } from '../migrationAst.js'
import type { AnyMachine, MachineMigration } from '../migrationTypes.js'
import * as Node from '../node.js'
import { explain, LowerUnsupportedError } from '../passes/error.js'
import type { ProveOptions } from '../prove.js'
import { rebuilt } from '../schemaRebuild.js'
import type { Transition } from '../transitionShape.js'
import * as Verdict from '../verdict.js'
import { direction, ChangeDirection } from './direction.js'
import { fitGoalsForTarget, migration, renameRoot, unread, wellDefinedGoals } from './migration.js'
import { shapeOf } from './shape.js'
import { refuseUnfollowable } from './transition.js'
import { refute } from './refute.js'
import type { Proof, SolverUnavailableError } from './solve.js'

/** Verification entry for a single arm of `Prove.machineMigration`. */
export interface ArmMigrationProof<Tag extends string = string> {
  readonly fromTag: Tag
  readonly disposition: 'Keep' | 'Upcast' | 'Retire'
  readonly toTag: Option.Option<string>
  readonly inputFit: Option.Option<Proof>
  readonly suppliedFit: Option.Option<Proof>
  readonly guardDirection: Option.Option<ChangeDirection>
  readonly commutes: Option.Option<Proof>
  readonly ok: boolean
}

/** Verification report returned by `Prove.machineMigration`. */
export interface MachineMigrationReport<Tag extends string = string> {
  readonly ok: boolean
  readonly state: Proof
  readonly arms: ReadonlyArray<ArmMigrationProof<Tag>>
}

type RuntimeTransition = Transition<unknown, unknown, unknown, unknown>

const proveValueFits = (
  slices: ReadonlyArray<Slice>,
  given: ReadonlyArray<Node.Node>,
  exprNode: Node.Node,
  targetSchema: Schema.Top,
  rootPrefix: ReadonlyArray<string>,
  options: ProveOptions | undefined,
): Effect.Effect<Proof, SolverUnavailableError> =>
  Effect.suspend(() => {
    const targetRebuilt = rebuilt(targetSchema)
    const shape = shapeOf(slices)
    let goals: ReadonlyArray<Node.Node>
    try {
      goals = [
        ...wellDefinedGoals(exprNode),
        ...fitGoalsForTarget(targetRebuilt, exprNode, shape, rootPrefix),
      ]
    } catch (error) {
      if (!(error instanceof LowerUnsupportedError)) throw error
      const detail = explain(error)
      return Effect.succeed<Proof>(
        Verdict.Unknown(detail, Option.some({ kind: 'unsupported', detail })),
      )
    }
    const leavesTarget = outside(targetRebuilt)
    return Effect.map(
      refute(slices, given, goals, options, env => {
        const val = Expr.evaluate(wrap<unknown, unknown>(exprNode), env)
        return Node.isRefusal(val) || leavesTarget(val)
      }),
      ({ verdict }) => verdict,
    )
  })

/**
 * Prove a `MachineMigration<M1, M2>`: verifies `mm.state`, checks each kept or
 * upcast arm's input and supplied Schema preservation, and computes each shared
 * arm's guard `ChangeDirection` fresh via `Prove.direction`.
 */
export const machineMigration = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  options?: ProveOptions,
): Effect.Effect<
  MachineMigrationReport<keyof M1['transitions'] & string>,
  SolverUnavailableError
> =>
  Effect.gen(function* () {
    type Tag = keyof M1['transitions'] & string
    const stateProof = yield* migration(mm.state, options)
    const arms: Array<ArmMigrationProof<Tag>> = []
    const fromStateRebuilt = rebuilt(mm.from.stateSchema)

    for (const [rawTag, disp] of mm.dispositions) {
      const fromTag = rawTag as Tag
      const active = Match.valueTags(disp, {
        Retire: () => Option.none(),
        Keep: k =>
          Option.some({
            disposition: 'Keep' as const,
            toTag: k.toTag,
            commutes: k.commutes,
            upcastGiven: [] as ReadonlyArray<Node.Node>,
            inputExpr: heldRead(['input']) as Node.Node,
            suppliedExpr: heldRead(['supplied']) as Node.Node,
            hasCustomSupplied: false,
          }),
        Upcast: u =>
          Option.some({
            disposition: 'Upcast' as const,
            toTag: u.toTag,
            commutes: u.commutes,
            upcastGiven: [nodeOf(u.when)] as ReadonlyArray<Node.Node>,
            inputExpr: nodeOf(u.input),
            suppliedExpr: Option.isSome(u.supplied)
              ? nodeOf(u.supplied.value)
              : (heldRead(['supplied']) as Node.Node),
            hasCustomSupplied: Option.isSome(u.supplied),
          }),
      })
      if (Option.isNone(active)) {
        arms.push({
          fromTag,
          disposition: 'Retire',
          toTag: Option.none(),
          inputFit: Option.none(),
          suppliedFit: Option.none(),
          guardDirection: Option.none(),
          commutes: Option.none(),
          ok: true,
        })
        continue
      }
      const {
        disposition,
        toTag,
        commutes: wantsCommutes,
        upcastGiven,
        inputExpr,
        suppliedExpr,
        hasCustomSupplied,
      } = active.value

      const fromArm = mm.from.transitions[fromTag] as RuntimeTransition
      const toArm = mm.to.transitions[toTag] as RuntimeTransition

      const sliceShape: Record<string, Schema.Top> = { state: fromStateRebuilt }
      const slices: Array<Slice> = [[['state'], fromStateRebuilt]]
      if (Option.isSome(fromArm.inputSchema)) {
        const r = rebuilt(fromArm.inputSchema.value)
        sliceShape['input'] = r
        slices.push([['input'], r])
      }
      if (Option.isSome(fromArm.suppliedSchema)) {
        const r = rebuilt(fromArm.suppliedSchema.value)
        sliceShape['supplied'] = r
        slices.push([['supplied'], r])
      }

      const inputFit = Option.isSome(toArm.inputSchema)
        ? Option.some(
            yield* proveValueFits(
              slices,
              upcastGiven,
              inputExpr,
              toArm.inputSchema.value,
              ['toInput'],
              options,
            ),
          )
        : Option.none<Proof>()

      const suppliedFit =
        hasCustomSupplied && Option.isSome(toArm.suppliedSchema)
          ? Option.some(
              yield* proveValueFits(
                slices,
                upcastGiven,
                suppliedExpr,
                toArm.suppliedSchema.value,
                ['toSupplied'],
                options,
              ),
            )
          : Option.none<Proof>()

      const stateMigrated = renameRoot(nodeOf(mm.state.transform), 'from', 'state')
      const given: ReadonlyMap<string, Node.Node> = new Map([
        ['state', stateMigrated],
        ['input', inputExpr],
        ['supplied', suppliedExpr],
      ])
      const givenSchema = Schema.Struct({
        state: mm.to.stateSchema,
        ...(Option.isSome(toArm.inputSchema) ? { input: toArm.inputSchema.value } : {}),
        ...(Option.isSome(toArm.suppliedSchema) ? { supplied: toArm.suppliedSchema.value } : {}),
      })
      const guardDirection = Option.some(
        yield* Effect.suspend(() => {
          try {
            // All at once: what stands for one may itself read another, of the machine before.
            const toWhen = replaceReads(
              nodeOf(toArm.when),
              [],
              givenSchema.ast,
              refuseUnfollowable,
              ({ segments }) =>
                Option.flatMap(Option.fromUndefinedOr(segments[0]), root =>
                  Option.map(Option.fromUndefinedOr(given.get(root)), value =>
                    substituteRoot(
                      heldRead(
                        segments,
                        Option.fromUndefinedOr(declaredUnder(givenSchema.ast, segments)),
                      ),
                      root,
                      value,
                      unread,
                    ),
                  ),
                ),
            )
            return direction(
              sliceShape,
              wrap<Record<string, unknown>, boolean | null>(nodeOf(fromArm.when)),
              wrap<Record<string, unknown>, boolean | null>(toWhen),
              options,
            )
          } catch (error) {
            if (!(error instanceof LowerUnsupportedError)) throw error
            const detail = explain(error)
            const undecided = Verdict.Unknown(detail, Option.some({ kind: 'unsupported', detail }))
            return Effect.succeed(
              ChangeDirection.Unknown({
                forward: undecided,
                backward: undecided,
                reason: detail,
              }),
            )
          }
        }),
      )

      const commutes = wantsCommutes
        ? Option.some<Proof>(
            Verdict.Unknown(
              `diagram commutation for arm "${fromTag}" -> "${toTag}" is not yet lowered`,
              Option.some({ kind: 'unsupported', detail: `commutes:${fromTag}` }),
            ),
          )
        : Option.none<Proof>()

      const armOk =
        Option.match(inputFit, { onNone: () => true, onSome: Verdict.isTrue }) &&
        Option.match(suppliedFit, { onNone: () => true, onSome: Verdict.isTrue }) &&
        Option.match(commutes, { onNone: () => true, onSome: Verdict.isTrue })

      arms.push({
        fromTag,
        disposition,
        toTag: Option.some(toTag),
        inputFit,
        suppliedFit,
        guardDirection,
        commutes,
        ok: armOk,
      })
    }

    return {
      ok: Verdict.isTrue(stateProof) && arms.every(a => a.ok),
      state: stateProof,
      arms,
    }
  })
