/**
 * Mutation specification for Highs H12 (SECURITY), H6, H10, and H11 of the
 * second fresh machine core soundness pass
 * (`docs/design/metakit/probes/soundness-machine2-2026-12-06.md`).
 *
 * Run in one command:
 *   pnpm mutate packages/metakit/test/soundness-machine2a.mutations.ts
 */
const tests = ['packages/metakit/test/soundness-machine2a.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  // H12 (SECURITY): Transition.refusal privacy across If, Match, and Rows
  mutation(
    'H12: If non-boolean cond recurses without tainting non-input reads',
    'guardExplain.ts',
    '      return each([branch.cond], dependsOnNonInput || hasNonInputRead(branch.cond, scope))',
    '      return each([branch.cond])',
  ),
  mutation(
    'H12: arm literal branch recurses into chooser without tainting non-input reads',
    'guardExplain.ts',
    '      ? each([chooser], dependsOnNonInput || hasNonInputRead(chooser, scope))',
    '      ? each([chooser])',
  ),
  mutation(
    'H12: Match unmatched/refused on recurses without tainting non-input reads',
    'guardExplain.ts',
    '            : each([match.on], dependsOnNonInput || hasNonInputRead(match.on, scope))',
    '            : each([match.on])',
  ),
  mutation(
    'H12: Rows pinned fold drops hasNonInputRead(test, rowScope) taint',
    'guardExplain.ts',
    '                    hasNonInputRead(pinValue, scope) ||\n                    hasNonInputRead(test, rowScope),',
    '                    hasNonInputRead(pinValue, scope),',
  ),

  // H6: Schema.Record (`indexSignatures`) in HoldPlan
  mutation(
    'H6: fieldsPlanOf ignores indexSignatures (rest)',
    'writeHoldsOf.ts',
    '  const rest = Option.flatMap(indexRestType(member), type => planAt(type, ancestors))',
    '  const rest = Option.none<HoldPlan>()',
  ),
  mutation(
    'H6: applyFieldsPlan skips rest hold plan for dynamic keys',
    'writeHolds.ts',
    '  if (Option.isSome(rest)) {',
    '  if (false && Option.isSome(rest)) {',
  ),
  mutation(
    'H6: applyFieldsPlan applies rest hold plan to declared non-held properties',
    'writeHolds.ts',
    '      if (known.has(key)) continue',
    '      if (false && known.has(key)) continue',
  ),
  mutation(
    'H6: containsKeyedOrSet ignores Fields rest plan',
    'writeHolds.ts',
    '    Fields: ({ fields, rest }) =>\n      fields.some(([, inner]) => containsKeyedOrSet(inner)) ||\n      Option.exists(rest, containsKeyedOrSet),',
    '    Fields: ({ fields }) => fields.some(([, inner]) => containsKeyedOrSet(inner)),',
  ),
  mutation(
    'H6: lowerablePlan ignores keyed/set rest plan',
    'writeHolds.ts',
    '      if (Option.exists(rest, containsKeyedOrSet)) return undefined',
    '      if (false && Option.exists(rest, containsKeyedOrSet)) return undefined',
  ),

  // H10: Machine.each append/insert/move with Expr.opaque
  mutation(
    'H10: preservesEachList refuses Expr.opaque inside new row or move key args',
    'machineMake.ts',
    `    Call: ({ op, args }) =>
      !Node.isForeign(op) &&
      args.length > 0 &&
      (op.id === 'arr.append'
        ? preservesEachList(args[0]!, at, true)
        : op.id === 'arr.move' && preservesEachList(args[0]!, at, keepAllRows)),`,
    `    Call: ({ op, args }) =>
      !Node.isForeign(op) &&
      args.length > 0 &&
      (op.id === 'arr.append'
        ? preservesEachList(args[0]!, at, true)
        : op.id === 'arr.move' && preservesEachList(args[0]!, at, keepAllRows)) &&
      !args.some(containsOpaque),`,
  ),
  mutation(
    'H10: preservesEachList refuses arr.move on Machine.each list',
    'machineMake.ts',
    "        : op.id === 'arr.move' && preservesEachList(args[0]!, at, keepAllRows)),",
    '        : false),',
  ),
  mutation(
    'H10: preservesEachList refuses clearing Machine.each list with empty literal',
    'machineMake.ts',
    '    Lit: ({ value }) => !keepAllRows && Array.isArray(value) && value.length === 0,',
    '    Lit: () => false,',
  ),

  // H11: Machine.make oneWriter refuses whole-child, wholesale-list, ancestor, and unscoped re-attach writes
  mutation(
    'H11(1): oneWriter skips whole-child write check at place.at',
    'machineMake.ts',
    `        return place.each
          ? !preservesEachList(write.value.node, place.at)
          : !isAuthorizedChildWrite(write.value.node, place, stateAst)`,
    '        return place.each && !preservesEachList(write.value.node, place.at)',
  ),
  mutation(
    'H11(1): isAuthorizedChildWrite accepts arbitrary Lit values at place.at',
    'machineMake.ts',
    `      (value === null && admitsAbsence(stateAst, place.at, place.state)) ||
      Option.exists(place.machine.start, start => plainEqual(plainHeld(value), plainHeld(start))),`,
    '      true,',
  ),
  mutation(
    'H11(1): isAuthorizedChildWrite accepts Opaque writes at place.at',
    'machineMake.ts',
    `        Option.exists(place.machine.start, start => plainEqual(plainHeld(value), plainHeld(start))),
      ),
    Opaque: () => false,`,
    `        Option.exists(place.machine.start, start => plainEqual(plainHeld(value), plainHeld(start))),
      ),
    Opaque: () => true,`,
  ),
  mutation(
    'H11(1): oneWriter skips non-opaque ancestor overwrite check',
    'machineMake.ts',
    `          (containsOpaque(write.value.node) ||
            !isAuthorizedAncestorWrite(write.value.node, write.target, place, stateAst))`,
    '          containsOpaque(write.value.node)',
  ),
  mutation(
    'H11(2): preservesEachList accepts arbitrary non-empty Lit array replacements',
    'machineMake.ts',
    '    Lit: ({ value }) => !keepAllRows && Array.isArray(value) && value.length === 0,',
    '    Lit: () => true,',
  ),
  mutation(
    'H11(2): preservesEachList accepts arbitrary Path replacements',
    'machineMake.ts',
    '    Path: () => isSameStatePath(node, at),',
    '    Path: () => true,',
  ),
  mutation(
    'H11(3): samePlacement ignores state scope (allows unscoped re-attachment)',
    'machineMake.ts',
    `  sameAt(left.at, right.at) &&
  sameState(left.state, right.state) &&`,
    '  sameAt(left.at, right.at) &&',
  ),
]
