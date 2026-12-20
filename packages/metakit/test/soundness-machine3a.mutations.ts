/**
 * Mutations for H1, H2, H6, H7, H12–H15 of the third machine-core soundness pass
 * (`docs/design/metakit/probes/soundness-machine3-2026-12-06.md`):
 *   `pnpm mutate packages/metakit/test/soundness-machine3a.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-machine3a.test.ts']
const transitionStep = '../src/transitionStep.ts'
const transitionReplace = '../src/transitionReplace.ts'
const machineEach = '../src/machineEach.ts'
const machineEachFold = '../src/machineEachFold.ts'
const machineMake = '../src/machineMake.ts'
const machineMakeStates = '../src/machineMakeStates.ts'
const writeHolds = '../src/writeHolds.ts'
const writeHoldsOf = '../src/writeHoldsOf.ts'
const writeHoldRun = '../src/writeHoldRun.ts'

export default [
  // H1: Transition.step never throws on Keyed duplicate keys or Absent deletions
  {
    name: 'H1: writeAt stops catching Node.Refusal from setAt and removeAt',
    edits: [
      {
        file: transitionStep,
        find: '    if (isRefusal(err)) {',
        replace: '    if (false && isRefusal(err)) {',
      },
    ],
    tests,
  },
  {
    name: 'H1: removeAt skips HeldList branch',
    edits: [
      {
        file: '../src/pathRemove.ts',
        find: '  if (isHeldList(current)) {',
        replace: '  if (false && isHeldList(current)) {',
      },
    ],
    tests,
  },
  {
    name: 'H1: removeAt stops throwing Node.Refusal from HeldList.setAt/rebuild',
    edits: [
      {
        file: '../src/pathRemove.ts',
        find: '    if (isRefusal(next)) throw next',
        replace: '    if (false && isRefusal(next)) throw next',
      },
    ],
    tests,
  },
  {
    name: 'H1: writeAt allows Absent deletion on root target',
    edits: [
      {
        file: transitionStep,
        find: '  if (value === Absent && target.length === 0) {',
        replace: '  if (false && value === Absent && target.length === 0) {',
      },
    ],
    tests,
  },

  // H2: Machine.each eachPatchFold retains Option-only hold plans
  {
    name: 'H2: fieldHoldsOf drops Option-only hold plans',
    edits: [
      {
        file: machineEachFold,
        find: '    if (Option.isSome(compiled)) {\n      fieldHolds.set(field, compiled.value)\n    }',
        replace:
          '    if (Option.isSome(compiled) && compiled.value.hasKeyedOrSet) {\n      fieldHolds.set(field, compiled.value)\n    }',
      },
    ],
    tests,
  },

  // H6: Transition.replace, Machine.states, Machine.phases omit null on optionalKey
  {
    name: 'H6: transitionReplace drops omitNull for optionalKey fields',
    survives:
      "redundant since one decision stores a null: the field's write plan leaves the key out of the record itself, and the step's hold of the whole variant does again",
    edits: [
      {
        file: transitionReplace,
        find: "    const omitNull = absentWriteOf(property.type) === 'omit'",
        replace: '    const omitNull = false',
      },
    ],
    tests,
  },
  {
    name: 'H6: transitionReplace drops attachFieldHold on optionalKey fields',
    survives:
      "redundant since one decision stores a null: the step holds the variant written whole by its writer's plan, which leaves a null optionalKey field out",
    edits: [
      {
        file: transitionReplace,
        find: '    spec.push(attachFieldHold(name, option, omitNull, plan))',
        replace: '    spec.push([name, option])',
      },
    ],
    tests,
  },

  // H7: Untagged union hold plans compare structurally via agreedHoldPlan
  {
    name: 'H7: agreedHoldPlan rejects multiple matching plans (simulating AST identity check)',
    edits: [
      {
        file: writeHolds,
        find: '  if (plans.length === 1) return Option.some(first)',
        replace: '  return plans.length === 1 ? Option.some(first) : Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H7: agreedHoldPlan ignores unheld union members instead of returning none',
    survives:
      "under the writer's plan every member of these tests' unions holds a plan (its Int fields' absence step), so no member's plan is none",
    edits: [
      {
        file: writeHolds,
        find: '    if (Option.isNone(opt)) return Option.none()',
        replace: '    if (Option.isNone(opt)) continue',
      },
    ],
    tests,
  },
  {
    name: 'H7: writeHoldsOf planForTarget skips agreedHoldPlan on untagged struct unions',
    edits: [
      {
        file: writeHoldsOf,
        find: '  const agreed = agreedHoldPlan(\n    declaring.map(prop => planForTarget(prop.type, target, start + 1, planAt)),\n  )\n  if (Option.isSome(agreed)) return agreed',
        replace:
          '  const agreed = Option.none<HoldPlan>()\n  if (Option.isSome(agreed)) return agreed',
      },
    ],
    tests,
  },

  // H12: oneWriter checks root writes even when mayRunInState is false
  {
    name: 'H12: oneWriter skips root writes when mayRunInState is false',
    edits: [
      {
        file: machineMake,
        find: '          (write.target.length > 0 && !mayRunInState(shape, place.state))',
        replace: '          !mayRunInState(shape, place.state)',
      },
    ],
    tests,
  },

  // H13: Zero-transition placed children are tracked by oneWriter
  {
    name: 'H13: withPlacements stops attaching PLACED_CHILDREN metadata',
    edits: [
      {
        file: machineMake,
        find: '  if (places.length > 0) Object.defineProperty(target, PLACED_CHILDREN, { value: places })',
        replace:
          '  if (false && places.length > 0) Object.defineProperty(target, PLACED_CHILDREN, { value: places })',
      },
    ],
    tests,
  },
  {
    name: 'H13: Machine.states omits declaredPlaces passed to make',
    edits: [
      {
        file: machineMakeStates,
        find: '    places: declaredPlaces,',
        replace: '    places: [],',
      },
    ],
    tests,
  },
  {
    name: 'H13: Machine.each omits PLACED_CHILDREN metadata on EachLifted',
    edits: [
      {
        file: machineEach,
        find: "  Object.defineProperty(lifted, Symbol.for('metakit/Machine.places'), { value: [placement] })\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H13: oneWriter skips overlap check among declared zero-transition placements',
    edits: [
      {
        file: machineMake,
        find: '  for (let i = 0; i < declaredPlaces.length; i++) {',
        replace: '  for (let i = 0; false && i < declaredPlaces.length; i++) {',
      },
    ],
    tests,
  },

  // H14: oneWriter refuses null on non-nullable child/ancestor and row-replacing appends
  {
    name: 'H14: isAuthorizedChildWrite unconditionally accepts Lit(null)',
    edits: [
      {
        file: machineMake,
        find: '      (value === null && admitsAbsence(stateAst, place.at, place.state)) ||',
        replace: '      value === null ||',
      },
    ],
    tests,
  },
  {
    name: 'H14: isAuthorizedAncestorWrite unconditionally accepts Lit(null)',
    edits: [
      {
        file: machineMake,
        find: '    if (node.value === null) return admitsAbsence(stateAst, prefix, place.state)',
        replace: '    if (node.value === null) return true',
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'H14: isAuthorizedAncestorWrite unconditionally accepts omitted key in Lit',
    edits: [
      {
        file: machineMake,
        find: '    if (!Object.hasOwn(node.value, seg)) return admitsOmission(stateAst, nextPrefix, place.state)',
        replace: '    if (!Object.hasOwn(node.value, seg)) return true',
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'H14: preservesEachList accepts Lit([]) under arr.append',
    edits: [
      {
        file: machineMake,
        find: '    Lit: ({ value }) => !keepAllRows && Array.isArray(value) && value.length === 0,',
        replace: '    Lit: ({ value }) => Array.isArray(value) && value.length === 0,',
      },
    ],
    tests,
  },
  {
    name: 'H14: preservesEachList accepts Rows(keep) under arr.append',
    edits: [
      {
        file: machineMake,
        find: "      !keepAllRows &&\n      rows.fold.id === 'keep' &&",
        replace: "      rows.fold.id === 'keep' &&",
      },
    ],
    tests,
  },
  {
    name: 'H14: preservesEachList fails to require keepAllRows for arr.append base',
    edits: [
      {
        file: machineMake,
        find: '        ? preservesEachList(args[0]!, at, true)',
        replace: '        ? preservesEachList(args[0]!, at, false)',
      },
    ],
    tests,
  },

  // H15: plainHeld omits own undefined properties from plain records
  {
    name: 'H15: plainHeld keeps own undefined keys instead of omitting them',
    edits: [
      {
        file: writeHoldRun,
        find: '      if (each !== undefined) put(out, keys[at]!, plainHeld(each))',
        replace: '      put(out, keys[at]!, plainHeld(each))',
      },
    ],
    tests,
  },
]
