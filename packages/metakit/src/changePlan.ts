/**
 * How a change plan is decided, cheapest first: by the rules, then by the
 * decider, a part of a value shown kept by a step is kept for every value that
 * holds it. What a set of plans shares is in `changeStep.ts`.
 */
import { readsSource } from './keptRows.js'
import { nodeOf } from './term.js'
import { Effect, Option, Result } from 'effect'
import { linearForm, sameForm } from './changeLinear.js'
import { exact, integral } from './passes/shapeExact.js'
import { keptByKeys } from './changeRows.js'
import {
  childrenOf,
  isMembership,
  keptSource,
  type KeptSource,
  merge,
  ranged,
  reorders,
  rowWise,
  subterms,
  text,
  threshold,
} from './changeRules.js'
import { ask, admission, type Batch, type Known, type Proof, type Step } from './changeStep.js'
import {
  Admission,
  Change,
  KeepCondition,
  Plan,
  Reason,
  Unchanged,
  type Part,
  type Stage,
} from './changeShape.js'
import { carried } from './changeShift.js'
import { emptyReceipt } from './footprintReceipt.js'
import { readsOf, segmentsOf, writeOf } from './footprint.js'
import { apartWithReceipt, disjoint, regionGuard } from './footprintApart.js'
import type { Reads } from './footprint.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { EVERY, isLiteralPrefix } from './pathSegments.js'
import { withValues } from './replaceReads.js'
import * as Verdict from './verdict.js'

/** A plan and the step that answered it. */
export interface Answer {
  readonly plan: Plan<unknown>
  readonly stage: Stage
}

/** The plan for one pair: `derived` is over the state's root. */
export const planPair = <R>(
  batch: Batch<R>,
  step: Step,
  derived: Node.Node,
): Effect.Effect<Answer, never, R> =>
  Effect.gen(function* () {
    const answer = (plan: Plan<unknown>, stage: Stage): Answer => ({ plan, stage })
    const evaluate = (reason: Reason) => answer(Plan.Evaluate({ reason }), 'none')
    const keep = (proof: Proof, stage: Stage) =>
      answer(Plan.Keep({ evidence: proof.by, receipt: proof.receipt }), stage)
    const { writes, transition } = step
    if (Option.isNone(transition.stateSchema))
      return evaluate(
        Reason.Reaches({ detail: 'the transition carries no state Schema to read the value over' }),
      )
    const state = transition.stateSchema.value
    const readsAt = (node: Node.Node): Reads<'state'> =>
      readsOf(wrap<unknown, unknown>(node), state)
    const reads = readsAt(derived)
    const apartOptions = Option.isSome(step.facts) ? { facts: step.facts.value } : undefined
    const apart = apartWithReceipt(writes, reads, apartOptions)
    if (Verdict.isTrue(apart.verdict))
      return keep(
        { by: Unchanged.Footprints({ writes, reads }), receipt: apart.receipt },
        'footprints',
      )
    if (Option.isNone(reads.may))
      return evaluate(Reason.Reaches({ detail: 'the value holds a read nothing declares' }))

    const admitted = yield* admission(batch, step, state)
    if (Admission.$is('Never')(admitted))
      return keep({ by: Unchanged.NeverAdmitted(), receipt: emptyReceipt }, admitted.stage)

    const reaching = transition.writes.filter(
      write => !disjoint(writeOf(write), reads, apartOptions),
    )
    const readList = (of: Reads<'state'>) => [...of.must, ...Option.getOrElse(of.may, () => [])]
    const readsOfTarget = (of: Reads<'state'>, target: ReadonlyArray<string>) =>
      readList(of).filter(place => {
        const segments = segmentsOf(place)
        return isLiteralPrefix(target, segments) || isLiteralPrefix(segments, target)
      })

    // A reordering, against a value that reads only how many rows the list holds.
    if (
      reaching.length > 0 &&
      reaching.every(
        write =>
          reorders(write) &&
          readsOfTarget(reads, write.target).every(place =>
            isMembership(place, write.target.length),
          ),
      )
    )
      return keep(
        {
          by: Unchanged.Permutation({ lists: reaching.map(write => write.target) }),
          receipt: emptyReceipt,
        },
        'rules',
      )

    const knownOf = (node: Node.Node): Known => {
      const key = Node.termKey(node)
      let known = step.known.get(key)
      if (known === undefined) {
        known = {}
        step.known.set(key, known)
      }
      return known
    }
    const reached = (node: Node.Node): boolean => {
      const known = knownOf(node)
      known.reached ??= !disjoint(writes, readsAt(node), apartOptions)
      return known.reached
    }
    // `node` and `node` read after the step, where each written path it reads is read whole.
    // A bare read of a written field is the written value itself, which arithmetic may store
    // as 0 where the field held -0, so it is evaluated (it costs a read). An opaque part reads
    // past any substitution; `linearForm` and `exact` refuse it.
    const substituted = (node: Node.Node) => {
      if (Node.$is('Path')(node)) return Option.none()
      const at = readsAt(node)
      if (Option.isNone(at.may)) return Option.none()
      const touching = transition.writes.filter(write => !disjoint(writeOf(write), at))
      const whole =
        new Set(touching.map(write => text(write.target))).size === touching.length &&
        touching.every(write =>
          readsOfTarget(at, write.target).every(
            place =>
              place.every(segment => typeof segment === 'string' && segment !== EVERY) &&
              text(segmentsOf(place)) === text(write.target),
          ),
        )
      if (!whole) return Option.none()
      const values = new Map(
        touching.map(write => [text(['state', ...write.target]), nodeOf(write.value)] as const),
      )
      const before = Node.inSlice(node, ['state'])
      const after = withValues(before, read =>
        Option.fromUndefinedOr(values.get(text(read.segments))),
      )
      return Option.map(Result.getSuccess(after), after => ({ before, after, values }))
    }
    const partsOf = (proofs: ReadonlyArray<readonly [Node.Node, Proof]>): Proof => ({
      by: Unchanged.Parts({
        parts: proofs.map(([term, proof]): Part => ({ term, by: proof.by })),
      }),
      receipt: merge(proofs.map(([, proof]) => proof.receipt)),
    })
    const facts = Option.getOrElse(step.facts, () => [])
    const rangedBy = (parts: ReadonlyArray<Node.Node>) =>
      Option.isNone(step.facts) ? Option.none() : ranged(facts, parts)

    /** Whether the rules show `node` (reached by the step) keeps its outcome: whole, then by its parts. */
    const byRules = (node: Node.Node): Option.Option<Proof> => {
      const known = knownOf(node)
      if (known.rules !== undefined) return known.rules
      known.rules = Option.none()
      const linear = (): Option.Option<Proof> =>
        Option.flatMap(substituted(node), ({ before, after }) =>
          Option.flatMap(Option.all([linearForm(before), linearForm(after)]), ([was, is]) =>
            !sameForm(was, is) || !integral(before) || !integral(after)
              ? Option.none()
              : Option.map(
                  rangedBy([...subterms(before), ...subterms(after)]),
                  (receipt): Proof => ({
                    by: Unchanged.Linear({ before: was, after: is }),
                    receipt,
                  }),
                ),
          ),
        )
      const rows = (): Option.Option<Proof> => {
        const touching = transition.writes.filter(write => !disjoint(writeOf(write), readsAt(node)))
        return touching.length === 1
          ? Option.map(
              keptByKeys(node, touching[0]!, {
                conjuncts: step.conjuncts,
                facts,
                ranged: rangedBy,
                schemas: step.schemas,
              }),
              ({ receipt, ...evidence }): Proof => ({ by: Unchanged.Rows(evidence), receipt }),
            )
          : Option.none()
      }
      const parts = (): Option.Option<Proof> => {
        const children = childrenOf(node).filter(reached)
        if (children.length === 0) return Option.none()
        return Option.map(
          Option.all(children.map(child => Option.map(byRules(child), p => [child, p] as const))),
          partsOf,
        )
      }
      known.rules = Option.orElse(Option.orElse(linear(), rows), parts)
      return known.rules
    }

    /**
     * As `byRules`; then by its parts, where each part it reaches is shown
     * kept already or is held by another value too (and is asked about apart,
     * once for every value); then whole, by the decider.
     */
    const byDecider = (node: Node.Node): Effect.Effect<Option.Option<Proof>, never, R> =>
      Effect.gen(function* () {
        const known = knownOf(node)
        if (known.decided !== undefined) return known.decided
        const rules = byRules(node)
        if (Option.isSome(rules)) return rules
        const shown = (child: Node.Node) =>
          Option.orElse(byRules(child), () => knownOf(child).decided ?? Option.none())
        const children = childrenOf(node).filter(reached)
        if (
          children.length > 0 &&
          children.every(
            child => batch.shared.has(Node.termKey(child)) || Option.isSome(shown(child)),
          )
        ) {
          const proofs: Array<readonly [Node.Node, Proof]> = []
          for (const child of children) {
            const proof = Option.isSome(shown(child)) ? shown(child) : yield* byDecider(child)
            if (Option.isNone(proof)) break
            proofs.push([child, proof.value])
          }
          if (proofs.length === children.length) {
            known.decided = Option.some(partsOf(proofs))
            return known.decided
          }
        }
        const sides = Option.filter(
          substituted(node),
          ({ before, after }) => exact(before) && exact(after),
        )
        if (Option.isNone(sides)) {
          known.decided = Option.none()
          return known.decided
        }
        const verdict = yield* ask(
          batch,
          step,
          'values',
          state,
          sides.value.before,
          sides.value.after,
        )
        known.verdict = verdict
        known.decided = Verdict.isTrue(verdict)
          ? Option.some({
              by: Unchanged.Decided({ evidence: verdict.evidence }),
              receipt: step.schemas,
            })
          : Option.none()
        return known.decided
      })

    const ruled = byRules(derived)
    if (Option.isSome(ruled)) return keep(ruled.value, 'rules')

    // A threshold the step moves toward one answer.
    const unwritten = (side: Node.Node) => disjoint(writes, readsAt(side), apartOptions)
    const conditional = Option.flatMap(step.facts, known =>
      reaching.length === 1 ? threshold(derived, reaching[0]!, known, unwritten) : Option.none(),
    )
    if (Option.isSome(conditional)) return answer(conditional.value, 'rules')

    if (batch.decide !== undefined) {
      const decided = yield* byDecider(derived)
      if (Option.isSome(decided)) return keep(decided.value, 'decider')
    }

    const fallback = (): Answer => {
      // Kept from the row changes of its list, where every write changes the list row by row.
      const source = Option.filter(keptSource(derived), ({ list }) =>
        reaching.every(write => rowWise(write, list)),
      )
      // A keeper asks a row term again only of the rows a change names, so a term that
      // reads what the step writes outside its row (the list itself, through another
      // fold) would answer for every other row from the state before the step.
      const depends = ({ list, rowTerms }: KeptSource) =>
        readsSource(list, rowTerms) || rowTerms.some(term => !unwritten(term))
      if (Option.exists(source, depends))
        return evaluate(
          Reason.Reaches({
            detail:
              "the fold asks each row about what the step writes outside the row, so one changed row can change every row's answer",
          }),
        )
      if (Option.isSome(source))
        return answer(
          Plan.Update({
            change: Change.Rows({ list: source.value.list }),
            // An integer total is exact only for rows the Schema holds to integers.
            receipt:
              Node.$is('Rows')(derived) && derived.fold.id === 'sum' ? step.schemas : emptyReceipt,
          }),
          'rules',
        )

      // The change of each written path carried through the value's operators.
      const shift = Option.flatMap(
        Option.filter(substituted(derived), ({ before }) => integral(before)),
        ({ before, after, values }) =>
          Option.flatMap(Option.filter(carried(before, values), exact), by =>
            Option.map(
              rangedBy([...subterms(before), ...subterms(after), ...subterms(by)]),
              receipt => Plan.Update({ change: Change.Term({ by }), receipt }),
            ),
          ),
      )
      if (Option.isSome(shift)) return answer(shift.value, 'rules')

      const verdict = knownOf(derived).verdict
      return evaluate(
        verdict === undefined
          ? Reason.Reaches({
              detail:
                batch.decide === undefined
                  ? 'no rule shows the value unchanged, and no decider was given'
                  : 'no rule shows the value unchanged, and it is not over integers alone',
            })
          : Verdict.match(verdict, {
              True: (): Reason => Reason.Reaches({ detail: 'no rule shows the value unchanged' }),
              False: ({ witness }): Reason =>
                Reason.Witness({ env: Option.getOrUndefined(witness) }),
              Unknown: ({ reason }): Reason => Reason.Undecided({ detail: reason }),
            }),
      )
    }

    const guarded = regionGuard(writes, reads, apartOptions?.facts)
    if (Option.isSome(guarded)) {
      const { when, receipt, list, writeKeys } = guarded.value
      const mergedReceipt = merge([apart.receipt, receipt])
      if (Node.$is('Lit')(when)) {
        if (when.value === true)
          return keep(
            { by: Unchanged.Footprints({ writes, reads }), receipt: mergedReceipt },
            'rules',
          )
      } else {
        return answer(
          Plan.KeepWhile({
            when,
            otherwise: fallback().plan,
            evidence: KeepCondition.Region({ list, writeKeys }),
            receipt: mergedReceipt,
          }),
          'rules',
        )
      }
    }

    return fallback()
  })
