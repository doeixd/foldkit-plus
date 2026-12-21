/**
 * Mutations verifying that `hold-plan.test.ts` catches regressions in the
 * single Schema-driven hold plan (rows 174 & 175) and lift/compose/attach
 * Schema preservation.
 *
 * Run: `pnpm mutate packages/metakit/test/hold-plan.mutations.ts`
 */
const tests = ['packages/metakit/test/hold-plan.test.ts']
const holds = '../src/writeHolds.ts'
const holdRun = '../src/writeHoldRun.ts'
const holdsOf = '../src/writeHoldsOf.ts'
const step = '../src/transitionStep.ts'
const assemble = '../src/transitionAssemble.ts'
const lift = '../src/transitionLift.ts'
const mTypes = '../src/machineTypes.ts'
const states = '../src/machineMakeStates.ts'

export default [
  // H6 / Core H2: plainHeld in Machine.states
  {
    name: 'H6: plainHeld stops unwrapping Option values',
    edits: [
      {
        file: holdRun,
        find: '  if (Option.isOption(value)) {\n    const inner = readable(value)\n    return inner === null ? null : plainHeld(inner)\n  }',
        replace:
          '  if (false && Option.isOption(value)) {\n    const inner = readable(value)\n    return inner === null ? null : plainHeld(inner)\n  }',
      },
    ],
    tests,
  },
  {
    name: 'H6: plainHeld stops converting Set to array',
    edits: [
      {
        file: holdRun,
        find: "  if (typeof value === 'object' && value !== null && protoOf(value) === setProto)",
        replace:
          "  if (false && typeof value === 'object' && value !== null && protoOf(value) === setProto)",
      },
    ],
    tests,
  },
  {
    name: 'H6: plainHeld stops converting HeldList to array',
    edits: [
      {
        file: holdRun,
        find: "  if (isHeldList(value)) return plainEach(value.toArray()) // held list's method",
        replace:
          "  if (false && isHeldList(value)) return plainEach(value.toArray()) // held list's method",
      },
    ],
    tests,
  },
  {
    name: 'H6: Machine.states entered child drops plainHeld',
    edits: [
      {
        file: states,
        find: '          return [[field, plainHeld(Option.getOrThrow(childStart(member, target, field)))]]',
        replace: '          return [[field, Option.getOrThrow(childStart(member, target, field))]]',
      },
    ],
    tests,
  },

  // H9 / Core H5(1): optionalKey(Option(T))
  {
    name: 'H9: an optionalKey(Option) place writes null as a none instead of leaving its key absent',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '  if (Option.isSome(optionTargetInner(current)) && !forms.omitted) return body',
        replace: '  if (Option.isSome(optionTargetInner(current))) return body',
      },
    ],
    tests,
  },
  {
    name: 'H9: transitionAssemble drops pure-Option hold plan',
    edits: [
      {
        file: assemble,
        find: '            : { optionHold: compiled.value.writeHolds }',
        replace: '            : {}',
      },
    ],
    tests,
  },
  {
    name: 'H9: stepWith ignores write.optionHold',
    edits: [
      {
        file: step,
        find: '            write.holds ?? write.optionHold,',
        replace: '            write.holds,',
      },
    ],
    tests,
  },
  {
    name: 'H9: Machine.each drops the list path’s root Schema',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '      rootOf(list),',
        replace: '      Option.none<Schema.Top>(),',
      },
    ],
    tests,
  },

  // H10 / Core H5(2..5): nested Option, Keyed rows, Tuple/Array, ByVariant
  {
    name: 'H10: planAt skips Option inner plan (drops Option(Keyed) and Option(Struct(Set)))',
    edits: [
      {
        file: holdsOf,
        find: '    return Option.some(HoldPlan.Option({ inner: planAt(opt.value, nextAncestors) }))',
        replace: '    return Option.some(HoldPlan.Option({ inner: Option.none() }))',
      },
    ],
    tests,
  },
  {
    name: 'H10: keyedHoldOf drops recursive row hold plan (drops Sets.of and nested Keyed inside Keyed rows)',
    edits: [
      {
        file: holdsOf,
        find: '  const row = Option.flatMap(rowAst, r => planAt(r, ancestors))',
        replace: '  const row = Option.none<HoldPlan>()',
      },
    ],
    tests,
  },
  {
    name: 'H10: planForTarget skips Arrays/Tuple traversal',
    edits: [
      {
        file: holdsOf,
        find: '    if (SchemaAST.isArrays(only) && ARRAY_INDEX.test(field)) {',
        replace: '    if (false && SchemaAST.isArrays(only) && ARRAY_INDEX.test(field)) {',
      },
    ],
    tests,
  },
  {
    name: 'H10: planForTarget bails on shared union fields with differing Schemas instead of emitting ByVariant',
    edits: [
      {
        file: holdsOf,
        find: '    return branches.length === 0\n      ? Option.none()\n      : Option.some(HoldPlan.ByVariant({ at, tag, members: branches }))',
        replace: '    return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H10: applyHoldPlan ByVariant returns value unchanged',
    edits: [
      {
        file: holds,
        find: '      return matched === undefined\n        ? value\n        : applyHoldPlan(value, matched[1], previous, state, fresh, absent)',
        replace: '      return value',
      },
    ],
    tests,
  },

  // Core H4 (row 175.3): Transition.lift, Machine.compose, Machine.attach
  {
    name: 'H4: a shifted child hold plan drops the outer Option',
    edits: [
      {
        file: holdRun,
        find: '  if (isRefusal(planned)) return planned',
        replace: '  if (plan !== undefined || isRefusal(planned)) return planned',
      },
    ],
    tests,
  },
  {
    name: 'H4: Transition.lift discards child variant checks and holds when stateSchema is none',
    edits: [
      {
        file: '../src/transitionPreserve.ts',
        find: '    writes: shiftedWrites,\n    accepts: source.accepts,',
        replace: '    writes: source.writes as never,\n    accepts: source.accepts,',
      },
    ],
    tests,
  },
  {
    name: 'H4: shiftVariant drops prefix on checks',
    edits: [
      {
        file: lift,
        find: '        checks: checks.map(check => ({ ...check, at: [...prefix, ...check.at] })),',
        replace: '        checks,',
      },
    ],
    tests,
  },
  {
    name: 'H4: shiftVariant drops prefix on tagWrite',
    edits: [
      {
        file: lift,
        find: '        tagWrite: Option.map(tagWrite, write => ({ ...write, at: [...prefix, ...write.at] })),',
        replace: '        tagWrite,',
      },
    ],
    tests,
  },
  {
    name: 'H4: shiftHoldPlan drops prefix on ByVariant.at',
    edits: [
      {
        file: holds,
        find: '          HoldPlan.ByVariant({\n            at: [...prefix, ...at],',
        replace: '          HoldPlan.ByVariant({\n            at,',
      },
    ],
    tests,
  },
  {
    name: 'H4: Machine.make / compose / attach skips re-assembling arms with no stateSchema',
    edits: [
      {
        file: mTypes,
        find: '  if (!isTransition(arm)) {',
        replace: '  if (true) return arm\n  if (!isTransition(arm)) {',
      },
    ],
    tests,
  },
]
