/**
 * Killed-mutation suite for Codex's retroactive soundness audit of Pairs,
 * Change, Footprint, and Kept
 * (`docs/design/metakit/probes/audit-pairs-change-kept-codex-2026-12-21.md`).
 *
 *   `pnpm mutate packages/metakit/test/soundness-pairs-change-kept-audit.mutations.ts`
 */
const pairsFile = '../src/pairs.ts'
const pairsEvidenceFile = '../src/pairsEvidence.ts'
const pairsWalkFile = '../src/pairsWalk.ts'
const footprintFile = '../src/footprint.ts'
const footprintWalkFile = '../src/footprintWalk.ts'
const changeFile = '../src/change.ts'
const keptDeltaFile = '../src/keptDelta.ts'
const keptPositionsFile = '../src/keptPositions.ts'
const keptDistinctFile = '../src/keptDistinct.ts'
const keptReduceFile = '../src/keptReduce.ts'
const keptTheDistinctFile = '../src/keptTheDistinct.ts'

const tests = ['packages/metakit/test/soundness-pairs-change-kept-audit.test.ts']

const m = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  m(
    'H1: omit recorded state admission check in Pairs.commutes',
    pairsFile,
    '  if (hasOpaqueStateAdmission(x) || hasOpaqueStateAdmission(y)) {',
    '  if (false) {',
  ),
  m(
    'H2: omit recorded admission refusal in pairKeys',
    pairsEvidenceFile,
    '    if (hasRecordedAdmission(arm)) {',
    '    if (false) {',
  ),
  m(
    'H3: compute move target from static afterRank instead of evolving working ranks',
    keptDeltaFile,
    '      const pos = targetRank(afterRank, withoutRanks)',
    '      const pos = afterRank',
  ),
  m(
    'H4a: return unsealed cached writes in footprint.of',
    footprintFile,
    '    writes: freezeWrites({ root: Root.Env, ...writes }),',
    '    writes: { root: Root.Env, ...writes },',
  ),
  m(
    'H4b: return unsealed cached reads in footprintWalk.collector',
    footprintWalkFile,
    '      return freezeReads({',
    '      return ({',
  ),
  m(
    'H5a: restore unsafe property assignment in keptDistinct',
    keptDistinctFile,
    '    for (const name of presentationNames) defineOwn(record, name, partsByName.get(name))',
    '    for (const name of presentationNames) record[name] = partsByName.get(name)',
  ),
  m(
    'H5b: restore runtime-order JSON.stringify identity in keptDistinct',
    keptDistinctFile,
    '    return Result.succeed({ value: record, text: `r:${JSON.stringify(entries)}` })',
    '    return Result.succeed({ value: record, text: JSON.stringify(raw) })',
  ),
  m(
    'H6a: drop foreign implementations from row evaluation in initReduce',
    keptReduceFile,
    '    const v = evalRowTerm(spec.value, row, outerEnv, spec.implementations)\n    if (Node.isRefusal(v)) {\n      refusals = setAuxAt(refusals, keys[i]!, i, v)',
    '    const v = evalRowTerm(spec.value, row, outerEnv)\n    if (Node.isRefusal(v)) {\n      refusals = setAuxAt(refusals, keys[i]!, i, v)',
  ),
  m(
    'H6b: drop foreign implementations from row evaluation in stepReduceOne',
    keptReduceFile,
    '    const v = evalRowTerm(spec.value, row, outerEnv, spec.implementations)\n    if (Node.isRefusal(v)) return Result.fail(v)',
    '    const v = evalRowTerm(spec.value, row, outerEnv)\n    if (Node.isRefusal(v)) return Result.fail(v)',
  ),
  m(
    'M1: check valueRefusals before whereRefusals in countDistinctOutcome',
    keptTheDistinctFile,
    '  if (state.whereRefusals.size > 0) {\n    return keptRefused(entryAt(state.whereRefusals, 0)[2] as Node.Refusal)\n  }\n  if (state.valueRefusals.size > 0) {\n    return keptRefused(entryAt(state.valueRefusals, 0)[2] as Node.Refusal)\n  }',
    '  if (state.valueRefusals.size > 0) {\n    return keptRefused(entryAt(state.valueRefusals, 0)[2] as Node.Refusal)\n  }\n  if (state.whereRefusals.size > 0) {\n    return keptRefused(entryAt(state.whereRefusals, 0)[2] as Node.Refusal)\n  }',
  ),
  m(
    'M2: return row refusals before replaying earlier combinations in reduceOutcome',
    keptReduceFile,
    '  const firstRefusal = state.refusals.size > 0 ? entryAt(state.refusals, 0) : undefined',
    '  if (state.refusals.size > 0) return keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)\n  const firstRefusal = undefined',
  ),
  m(
    'M3a: restore silent upsert on duplicate Added in applyDelta',
    keptDeltaFile,
    '      if (existingOrd !== undefined) {\n        throw new Error(`[metakit] applyDelta: Added requires key ${String(k)} to be absent`)\n      }',
    '      if (existingOrd !== undefined) {\n        return withParts(table, replacedAt(table, existingOrd, k, k, row))\n      }',
  ),
  m(
    'M3b: restore Added after Added composition in composeKeyDeltas',
    keptDeltaFile,
    '        Added: () => {\n          throw new Error(\n            `[metakit] composeKeyDeltas: cannot compose Added after Added for key ${String(k1)}`,\n          )\n        },',
    '        Added: b => [b],',
  ),
  m(
    'M3c: restore silent ignore on duplicate Added in syncPositions',
    keptPositionsFile,
    '      if (existing !== undefined) {\n        throw new Error(`[metakit] Kept: Added delta requires key ${String(k)} to be absent`)\n      }',
    '      if (existing !== undefined) {\n        return { positions, oldOrd: existing, newOrd: existing, relabelled }\n      }',
  ),
  m(
    'M4a: read step properties repeatedly inside Change.next',
    changeFile,
    '  const held = step.held\n  const before = step.before\n  const evaluate = step.evaluate\n  const rows = step.rows\n  return nextWith(plan, { held, before, evaluate, ...(rows === undefined ? {} : { rows }) })',
    '  return nextWith(plan, step)',
  ),
  m(
    'M4b: re-read options per pair in settleWalk',
    pairsWalkFile,
    '  const seed = options.seed ?? 1\n  const runs = options.runs ?? 100\n  const checks = options.checks ?? 40\n  return ({ verdict }: Pair): Required<WalkOptions> => ({\n    seed,\n    runs: Verdict.isTrue(verdict) ? checks : runs,\n  })',
    '  return ({ verdict }: Pair): Required<WalkOptions> => ({\n    seed: options.seed ?? 1,\n    runs: Verdict.isTrue(verdict) ? (options.checks ?? 40) : (options.runs ?? 100),\n  })',
  ),
  m(
    'L1: skip Option values in pairs.withLeaf',
    pairsFile,
    '  if (Option.isOption(value)) {\n    if (!Option.isSome(value)) return value\n    const next = walkLeaves(value.value, onLeaf, options)\n    return options.rebuild ? Option.some(next) : value\n  }',
    '  if (false && Option.isOption(value)) return value',
  ),
]
