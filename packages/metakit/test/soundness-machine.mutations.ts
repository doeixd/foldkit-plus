/**
 * Mutation specification for Highs H1, H2, H3, H4, H5, H7, H8, H14 of the
 * 2026-12-06 machine core soundness pass
 * (`docs/design/metakit/probes/soundness-machine-2026-12-06.md`).
 * Run in one command:
 *   pnpm mutate packages/metakit/test/soundness-machine.mutations.ts
 */
const tests = ['packages/metakit/test/soundness-machine.test.ts']

const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  survives?: string,
) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
  ...(survives === undefined ? {} : { survives }),
})

const SET_REFUSED_BY_PLAN =
  "a write whose value holds a declared set has a hold plan holding a Set, and printableHoldPlan refuses a Set plan with the same Unlowerable ('a write to a declared set'), so dropping this earlier check changes no outcome"

export default [
  // H1: Compile lowers eachGuardFold faithfully and refuses eachPatchFold
  mutation(
    'H1: compileRows drops eachPatchFold Unlowerable refusal',
    'compileRows.ts',
    `  const eachPatchReason: unknown = Reflect.get(rows.fold, EACH_PATCH_KEY)
  if (typeof eachPatchReason === 'string') return refuse(scope, eachPatchReason)`,
    `  const eachPatchReason: unknown = Reflect.get(rows.fold, EACH_PATCH_KEY)
  void eachPatchReason`,
  ),
  mutation(
    'H1: compileRows ignores eachGuardFold marker and falls back to generic any',
    'compileRows.ts',
    `  const eachGuardKey: unknown = Reflect.get(rows.fold, EACH_GUARD_KEY)
  const eachWhere =
    typeof eachGuardKey === 'string' &&
    Option.isSome(rows.where) &&
    Node.$is('If')(rows.where.value)
      ? rows.where.value
      : undefined`,
    `  const eachGuardKey: unknown = Reflect.get(rows.fold, EACH_GUARD_KEY)
  void eachGuardKey
  const eachWhere = undefined`,
  ),
  mutation(
    'H1: compileRows pinned fast path drops raw eachCheck return',
    'compileRows.ts',
    `      default:
        return eachWhere !== undefined
          ? J.choose(
              J.binary('===', J.member(pinnedRows, 'length'), J.value(0)),
              J.value(false),
              J.invoke(eachCheck!, [J.member(J.name(one), '0')]),
            )
          : over(pinnedRows)`,
    `      default:
        return J.invoke(use(unit, id), [pinnedRows, where, ...rest])`,
  ),
  mutation(
    'H1: loweredStep eachGuard swallows duplicate-key match on plain array',
    'loweredStep.ts',
    `    if (++count === 1) matched = row
    else {
      throw new Refusal(
        'duplicate-key',
        'keyed',
        \`two rows hold the key \${shown(at(row, keyField))} on field "\${keyField}"\`,
      )
    }`,
    `    count++
    matched = row`,
  ),
  mutation(
    'H1: loweredStep eachGuard coerces raw guard answer to boolean',
    'loweredStep.ts',
    `  return count === 0 ? false : check(matched)`,
    `  return count === 0 ? false : check(matched) === true`,
  ),

  // H2: Compile refuses whole-struct writes carrying both Keyed and Sets.of
  mutation(
    'H2: compileLower drops astHoldsSet refusal check',
    'compileLower.ts',
    `    if (at.holdsSet) refuse(atScope, 'a write to a declared set')`,
    `    void at`,
    SET_REFUSED_BY_PLAN,
  ),
  mutation(
    'H2: astHoldsSet fails to detect setListOf declarations',
    'passes/heldAsts.ts',
    `    if (Option.isSome(setListOf(ast))) return true`,
    `    if (Option.isSome(setListOf(ast))) return false`,
    SET_REFUSED_BY_PLAN,
  ),

  // H3: Machine.each strips injected outer key from bare Path(['input'])
  mutation(
    'H3: stateToEach leaves bare Path(["input"]) unrewritten when !nested',
    'machineEach.ts',
    `                : path.segments.length === 1
                  ? childInputNode()
                  : path`,
    `                : path`,
  ),
  mutation(
    'H3: rewriteEmitNode skips toElement when !readsState and !nested',
    'machineEach.ts',
    `    if (!readsState) return toElement(node)`,
    `    if (!readsState) return nested ? toElement(node) : node`,
  ),
  mutation(
    'H3: childInputNodeOf drops optionalKey fallback so omitted keys become null',
    'machineEachInput.ts',
    `    if (abs.forms.omitted || abs.forms.undefined || hasLossyOption(property.type)) {
      return fallback()
    }`,
    `    if (abs.forms.undefined || hasLossyOption(property.type)) {
      return fallback()
    }`,
  ),

  // H4: Nested colliding-key Machine.each rewrites writeChecks RHS via rows.value
  mutation(
    'H4: eachPatchFold skips packed write-RHS nodes in rows.value',
    'machineEachFold.ts',
    `    for (let i = 0; i < plan.writeCount; i++) {
      const value = run(packed[i]!, rowEnv)
      if (Node.isRefusal(value)) return value
      rhsValues.push(value === undefined ? null : value)
    }`,
    `    for (let i = 0; i < plan.writeCount; i++) {
      rhsValues.push(null)
    }`,
  ),

  // H5: Machine.each obeys semantics.md §6 refusal ordering
  mutation(
    'H5: eachPatchFold returns unwritable before checking emit refusals',
    'machineEachFold.ts',
    `          if (Option.isSome(unwritable)) {
            return firstEmitRefusal(packed, plan, rowEnv, run) ?? wrapRefused(unwritable.value)
          }`,
    `          if (Option.isSome(unwritable)) {
            return wrapRefused(unwritable.value)
          }`,
  ),
  mutation(
    'H5: eachPatchFold returns variant unwritable before checking emit refusals',
    'machineEachFold.ts',
    `          if (Option.isSome(variant)) {
            return firstEmitRefusal(packed, plan, rowEnv, run) ?? wrapRefused(variant.value)
          }`,
    `          if (Option.isSome(variant)) {
            return wrapRefused(variant.value)
          }`,
  ),
  mutation(
    'H5: substitute disables needsWriteOrder detection',
    'machineEachSubstitute.ts',
    `  const needsWriteOrder =
    evalOrder.length !== transition.writes.length ||
    evalOrder.some((writeIndex, position) => writeIndex !== position)`,
    `  const needsWriteOrder = false`,
  ),

  // H7: Machine.states passing state/input whole omits undeclared optionalKey fields
  mutation(
    'H7: entered omits pathDeclaresField check on Path values',
    'machineMakeStates.ts',
    `        const value = isPath && !pathDeclaresField(given, field) ? undefined : read[field]`,
    `        const value = read[field]`,
  ),

  // H8: Machine.phases / Machine.states choose refuses non-boolean conditions with GuardRefused(ill-typed)
  mutation(
    'H8: machinePhases isTrue reverts to eq.is(node, true)',
    'machinePhases.ts',
    `export const isTrue = (node: Node.Node): Node.Node =>
  Node.Call({
    op: coalesceOp,
    args: [
      Node.If({
        cond: node,
        then: Node.Lit({ value: true }),
        otherwise: Node.Lit({ value: false }),
      }),
      Node.Lit({ value: false }),
    ],
  })`,
    `export const isTrue = (node: Node.Node): Node.Node =>
  Node.Call({ op: isOp, args: [node, Node.Lit({ value: true })] })`,
  ),
  mutation(
    'H8: machineMakeStates outer choose guard reverts to eq.is(outer, true)',
    'machineMakeStates.ts',
    `                cond: isTrue(outer),`,
    `                cond: Node.Call({ op: isOp, args: [outer, Node.Lit({ value: true })] }),`,
  ),

  // H14: Machine.make oneWriter refuses overlapping child placements
  mutation(
    'H14: oneWriter skips overlapping child placement check',
    'machineMake.ts',
    `    if (Option.isSome(own)) {
      const mine = own.value
      const conflict = places.find(place => placementsOverlap(place, mine))
      if (conflict !== undefined) {
        const where = Option.match(conflict.state, {
          onNone: () => '',
          onSome: state => \` of state \${state}\`,
        })
        throw new Error(
          \`[metakit] Machine.make: transition "\${tag}" places a second child at "\${Path.format(mine.at)}", overlapping the child "\${Path.format(conflict.at)}"\${where}; one part has one writer\`,
        )
      }
    }`,
    `    void own`,
  ),
  mutation(
    'H14: oneWriter checks only sameAt instead of nested prefix overlap',
    'machineMake.ts',
    `  (isPrefix(left.at, right.at) || isPrefix(right.at, left.at)) &&`,
    `  sameAt(left.at, right.at) &&`,
  ),
]
