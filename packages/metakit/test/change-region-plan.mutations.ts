/**
 * Mutations of generalized `Plan.KeepWhile`, `Change.next` slice validation,
 * and `Change.plan` Stage 1 / `regionGuard` wiring (`W12 Item 57` Phases 3 & 4).
 * `pnpm mutate packages/metakit/test/change-region-plan.mutations.ts`.
 */
const tests = ['packages/metakit/test/change-region-plan.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'KeepWhile skips required-slice validation (H5)',
    '../src/change.ts',
    'if (!hasRequiredSlices(plan.when, before)) return nextWith(plan.otherwise, step)',
    'if (false && !hasRequiredSlices(plan.when, before)) return nextWith(plan.otherwise, step)',
  ),
  mutation(
    'Stage 1 Keep drops apartWithReceipt receipt',
    '../src/changePlan.ts',
    '{ by: Unchanged.Footprints({ writes, reads }), receipt: apart.receipt },',
    '{ by: Unchanged.Footprints({ writes, reads }), receipt: emptyReceipt },',
  ),
  mutation(
    'hasRequiredSlices accepts undefined slice value (H5)',
    '../src/change.ts',
    "        desc !== undefined &&\n        desc.enumerable === true &&\n        'value' in desc &&\n        desc.value !== undefined",
    "        desc !== undefined && desc.enumerable === true && 'value' in desc",
  ),
  mutation(
    'KeepWhile treats null or refusal as keep instead of strict === true',
    '../src/change.ts',
    'return evalNode(plan.when, env) === true ? step.held : nextWith(plan.otherwise, step)',
    'return evalNode(plan.when, env) !== false ? step.held : nextWith(plan.otherwise, step)',
  ),
  mutation(
    'KeepWhile skips plan.otherwise and always calls step.evaluate',
    '../src/change.ts',
    'return evalNode(plan.when, env) === true ? step.held : nextWith(plan.otherwise, step)',
    'return evalNode(plan.when, env) === true ? step.held : step.evaluate()',
  ),
  mutation(
    'Stage 1 apartWithReceipt drops step.facts',
    '../src/changePlan.ts',
    'const apart = apartWithReceipt(writes, reads, apartOptions)',
    'const apart = apartWithReceipt(writes, reads)',
  ),
  mutation(
    'Stage 1 treats Unknown verdict as Keep',
    '../src/changePlan.ts',
    'if (Verdict.isTrue(apart.verdict))',
    'if (!Verdict.isFalse(apart.verdict))',
  ),
  mutation(
    'Change.plan omits regionGuard KeepWhile',
    '../src/changePlan.ts',
    'const guarded = regionGuard(writes, reads, apartOptions?.facts)',
    'const guarded = Option.none()',
  ),
  mutation(
    'regionGuard ignores non-region write overlap',
    '../src/footprintApart.ts',
    'if (!matched) return Option.none()',
    'if (!matched) continue',
  ),
  mutation(
    'conjunction extracts region despite refusing other conjunct',
    '../src/keyedRegion.ts',
    'if (keyConjuncts.length === 0 || !otherConjuncts.every(safeConjunct)) return Option.none()',
    'if (keyConjuncts.length === 0) return Option.none()',
  ),
  mutation(
    'walkRows drops order-sensitivity for inner refusable keep/patch (H1)',
    '../src/footprintWalk.ts',
    'const ownOrdered =\n    (returnsRows && !orderIndependent(rows)) || (!returnsRows && bodyMayRefuse(rows))',
    'const ownOrdered = returnsRows && !orderIndependent(rows)',
  ),
  mutation(
    'emitNarrowedCount forces ordered: false on narrowed refusable Region (H1)',
    '../src/footprintWalk.ts',
    'for (const field of narrowed.fields) {\n      out({ place: [...list.place, narrowed, field], must: false })\n    }',
    'for (const field of narrowed.fields) {\n      out({ place: [...list.place, Dynamic.Region({ ...narrowed, ordered: false }), field], must: false })\n    }',
  ),
]
