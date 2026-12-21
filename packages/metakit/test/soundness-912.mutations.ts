/** `#912`: `pnpm mutate packages/metakit/test/soundness-912.mutations.ts` */
const tests = ['packages/metakit/test/soundness-912.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    '#912 check: skip replayCandidate over breakingBranches',
    '../src/abstract/check.ts',
    '  if (Verdict.isUnknown(verdict) && breakingBranches.length > 0) {',
    '  if (false && Verdict.isUnknown(verdict) && breakingBranches.length > 0) {',
  ),
  edit(
    '#912 check: use replayFalse instead of replayCandidate so unreplayable branches turn into unreplayed',
    '../src/abstract/check.ts',
    '    return replayCandidate(verdict, () => {',
    '    return replayFalse(Verdict.False(), () => {',
  ),
  edit(
    '#912 check: return False without replaying when breakingBranches is non-empty',
    '../src/abstract/check.ts',
    '    return replayCandidate(verdict, () => {\n      for (const branch of breakingBranches) {\n        const found = transitionCounterexample(branch, stateSchema, transition)\n        if (Option.isSome(found)) return found\n      }\n      return Option.none()\n    })',
    '    return Verdict.False(Option.none())',
  ),
  edit(
    '#912 stepCheck: drop kind === refused guard so imprecise conditionals also enter breakingBranches',
    '../src/abstract/stepCheck.ts',
    "        Verdict.isUnknown(fit.success) &&\n        Option.exists(fit.success.obligation, ob => ob.kind === 'refused') &&",
    '        Verdict.isUnknown(fit.success) &&',
  ),
  edit(
    '#912 stepCheck: skip Match in breakingBranches collection',
    '../src/abstract/stepCheck.ts',
    "        (Node.$is('If')(value) || Node.$is('Match')(value)) &&",
    "        Node.$is('If')(value) &&",
  ),
  edit(
    '#912 refusedBranches: skips the taken (then) branch of If',
    '../src/abstract/refusedBranches.ts',
    '      const taken = state.clone()\n      taken.assume(branch.cond)\n      if (taken.propagate()) collectRefusedBranches(taken, branch.then, info, out)',
    '      const taken = state.clone()\n      taken.assume(branch.cond)',
  ),
  edit(
    '#912 refusedBranches: skips the skipped (else) branch of If',
    '../src/abstract/refusedBranches.ts',
    '      const skipped = state.clone()\n      skipped.refute(branch.cond)\n      if (skipped.propagate()) collectRefusedBranches(skipped, branch.otherwise, info, out)',
    '      const skipped = state.clone()\n      skipped.refute(branch.cond)',
  ),
  edit(
    '#912 refusedBranches: omits narrowing taken by branch.cond',
    '../src/abstract/refusedBranches.ts',
    '      const taken = state.clone()\n      taken.assume(branch.cond)\n      if (taken.propagate()) collectRefusedBranches(taken, branch.then, info, out)',
    '      const taken = state.clone()\n      if (taken.propagate()) collectRefusedBranches(taken, branch.then, info, out)',
  ),
  edit(
    '#912 replay: drop minLength text sampling so minLength-3 states fail to replay',
    '../src/abstract/replay.ts',
    "  const base =\n    minLength > 0 && minLength <= 64 ? ['a'.repeat(minLength), 'b'.repeat(minLength)] : ['', 'a']",
    "  const base = ['', 'a']",
  ),
  edit(
    '#912 replay: drop union primitive member sampling (String/Number) in samples',
    '../src/abstract/replay.ts',
    '    if (SchemaAST.isString(member)) return textSamples(state, key, member)\n    if (SchemaAST.isNumber(member)) {',
    '    if (false && SchemaAST.isString(member)) return textSamples(state, key, member)\n    if (false && SchemaAST.isNumber(member)) {',
  ),
  edit(
    '#912 replay: drop per-field checkOfType filtering in candidates',
    '../src/abstract/replay.ts',
    '    const fieldType = segments.length > 0 ? rebuiltType(field.ast) : undefined',
    '    const fieldType = undefined',
  ),
]
