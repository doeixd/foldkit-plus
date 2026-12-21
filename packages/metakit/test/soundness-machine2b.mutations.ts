/**
 * Mutations for H1–H9 (and H6 replay half) of the second machine-core
 * soundness pass (`docs/design/metakit/probes/soundness-machine2-2026-12-06.md`):
 *   `pnpm mutate packages/metakit/test/soundness-machine2b.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-machine2b.test.ts']
const compileLower = '../src/compileLower.ts'
const compileNode = '../src/compileNode.ts'
const compileRows = '../src/compileRows.ts'
const heldFact = '../src/passes/held.ts'
const loweredRows = '../src/loweredRows.ts'
const loweredHold = '../src/loweredHold.ts'
const machineEach = '../src/machineEach.ts'
const machineEachFold = '../src/machineEachFold.ts'
const machineEachSub = '../src/machineEachSubstitute.ts'
const observePlan = '../src/transitionObservePlan.ts'
const observePrepare = '../src/transitionObservePrepare.ts'
const observeSchema = '../src/transitionObserveSchema.ts'
const observedTable = '../src/loweredObservedTable.ts'

export default [
  // H1: Compile absent optionalKey(Option), patch rows, ByVariant
  {
    name: 'H1: the lowered hold writes null where a key left out may stay left out, instead of leaving it absent',
    edits: [
      {
        file: loweredHold,
        find: "    if (!fresh && admits('omitted')) return ABSENT",
        replace: "    if (false && admits('omitted')) return ABSENT",
      },
    ],
    tests,
  },
  {
    name: 'H1: lowered hold Option skips wrapping non-null when previous is absent',
    edits: [
      {
        file: loweredHold,
        find: '      return makeSome(kept, effect, preferEffect)',
        replace: '      return absent ? kept : makeSome(kept, effect, preferEffect)',
      },
    ],
    tests,
  },
  {
    name: 'H1: compileRows skips fieldHold plan on patched row fields',
    edits: [
      {
        file: compileRows,
        find: '                  const fieldHold = planAt(rowAsts, [field])',
        replace: '                  const fieldHold = Option.none()',
      },
    ],
    tests,
    survives:
      "this spec's patch tests still agree with the step without the fold's own field hold; lower-option.mutations.ts kills the same edit together with the isOptField fallback",
  },
  {
    name: 'H1: lowered hold ByVariant skips variant dispatch',
    edits: [
      {
        file: loweredHold,
        find: "    case 'ByVariant': {\n      const union = readSlot(keyed, state, plan.at)",
        replace:
          "    case 'ByVariant': {\n      return value\n      const union = readSlot(keyed, state, plan.at)",
      },
    ],
    tests,
  },

  // H2: Compile nested Option in structs, keyed rows, and Machine.states child start states
  {
    name: 'H2: printableHoldPlan drops row plan on Keyed lists',
    edits: [
      {
        file: heldFact,
        find: "      return Option.isNone(row)\n        ? { _tag: 'Keyed', field }\n        : { _tag: 'Keyed', field, row: printableHoldPlan(row.value, refuse, rowAsts) }",
        replace: "      return { _tag: 'Keyed', field }",
      },
    ],
    tests,
  },
  {
    name: 'H2: lowered hold Keyed skips row hold loop',
    edits: [
      {
        file: loweredRows,
        find: '    if (plan.row === undefined) return { rows, changed: false }',
        replace: '    if (true || plan.row === undefined) return { rows, changed: false }',
      },
    ],
    tests,
  },
  {
    name: 'H2: compileLower skips the hold plan for pure Option/nested Option writes',
    edits: [
      {
        file: compileLower,
        find: '    const heldByPlan = Option.isSome(at.plan)\n    const stored = Option.match(at.plan, {',
        replace:
          '    const plan = write.holds === undefined ? Option.none() : at.plan\n    const heldByPlan = Option.isSome(plan)\n    const stored = Option.match(plan, {',
      },
    ],
    tests,
  },

  // H3: Compile rekeying when copying Keyed(id) into Keyed(sku) or rekeying structured table
  {
    name: 'H3: compileLower skips key field comparison in alreadyHeldKeyed check',
    edits: [
      {
        file: compileLower,
        find: '          info.field === holdPlan.field &&\n          info.structured === holdPlan.structuredRef &&',
        replace: '          true &&',
      },
    ],
    tests,
    survives:
      "from every start its Schema admits, a probe with the comparison removed gives the same state (the target keyed by sku) and the same duplicate-key refusal, because the runtime hold's Keyed arm (killed by the next mutation) rekeys what this compile-time check lets through.",
  },
  {
    name: 'H3: lowered hold Keyed skips rekeying a KeyedTable with different keyField or structured descriptor',
    edits: [
      {
        file: loweredRows,
        find: '  const alreadyKeyed =\n    isTable(value) && value.keyField === plan.field && value.structured === undefined',
        replace: '  const alreadyKeyed = isTable(value)',
      },
    ],
    tests,
  },
  {
    name: 'H3: mergeKeyedSources omits field match across If branches',
    edits: [
      {
        file: compileRows,
        find: '        source.field === first.field &&\n        source.structured === first.structured,',
        replace: '        true,',
      },
    ],
    tests,
    survives:
      "the same equivalence for the branches of an If: a probe with the comparison removed gives the same state (keyed by sku, both rows) from every admitted start, since the runtime hold's Keyed arm rekeys what it lets through.",
  },

  // H4: Machine.each refusal order between holdWrite and writeChecks
  {
    name: 'H4: machineEachFold skips holdWrite inside ordered writeSteps loop',
    edits: [
      {
        file: machineEachFold,
        find: '        if (hold === undefined) break',
        replace: '        break',
      },
    ],
    tests,
  },
  {
    name: 'H4: machineEachSubstitute omits hold-only entries from writeSteps',
    edits: [
      {
        file: machineEachSub,
        find: '    if (check !== undefined || hold !== undefined) {',
        replace: '    if (check !== undefined) {',
      },
    ],
    tests,
  },

  // H5: Machine.each opaque Option.none() on absent optionalKey(Option) and undefined on optional(S)
  {
    name: 'H5: steppedField converts undefined to null instead of EXPLICIT_UNDEFINED',
    edits: [
      {
        file: machineEach,
        find: '        return value === undefined ? EXPLICIT_UNDEFINED : value',
        replace: '        return Path.readable(value)',
      },
    ],
    tests,
  },
  {
    name: 'H5: machineEachFold skips steppedFields fast path in writeRowFields',
    edits: [
      {
        file: machineEachFold,
        find: '    if (steppedFields.has(field)) {',
        replace: '    if (false && steppedFields.has(field)) {',
      },
    ],
    tests,
  },
  {
    name: 'H5: machineEach does not enable eachPatchFold when steppedFields is non-empty',
    edits: [
      {
        file: machineEach,
        find: '    writeChecks.length > 0 || hasKeyedOrSetHold || needsWriteOrder || steppedFields.size > 0',
        replace: '    writeChecks.length > 0 || hasKeyedOrSetHold || needsWriteOrder',
      },
    ],
    tests,
  },

  // H6 (replay half): Schema.Record indexSignatures in ObservedPlan
  {
    name: 'H6: observedPlanOf ignores indexSignatures on Objects',
    edits: [
      {
        file: observePlan,
        find: '      const restPlan = Option.isSome(rest) ? fromHoldPlan(rest.value) : undefined\n      if (outFields.length === 0 && restPlan === undefined) return undefined',
        replace:
          '      const restPlan = undefined\n      if (outFields.length === 0 && restPlan === undefined) return undefined',
      },
    ],
    tests,
  },
  {
    name: 'H6: holdInterp skips Fields.rest index signature hydration',
    edits: [
      {
        file: observePlan,
        find: '      if (plan.rest !== undefined) {\n        for (const key of Object.keys(value)) {',
        replace:
          '      if (false && plan.rest !== undefined) {\n        for (const key of Object.keys(value)) {',
      },
    ],
    tests,
  },
  {
    name: 'H6: loweredObservedTable hold skips Fields.rest index signature hydration',
    edits: [
      {
        file: observedTable,
        find: '      if (plan.rest !== undefined) {\n        for (const key of Object.keys(record)) {',
        replace:
          '      if (false && plan.rest !== undefined) {\n        for (const key of Object.keys(record)) {',
      },
    ],
    tests,
  },
  {
    name: 'H6: loweredObservedTable stepPlan ignores Fields.rest on single-key path',
    edits: [
      {
        file: observedTable,
        find: '      return resolved.rest !== undefined && !(resolved.known?.includes(segment) ?? false)\n        ? resolved.rest\n        : undefined',
        replace: '      return undefined',
      },
    ],
    tests,
  },

  // H7: observedPlanOf for untagged unions mixing Keyed or Set with Struct
  {
    name: 'H7: observedPlanOf drops listLikeMembers in untagged unions',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '  if (arrayMemberCount === listLikeMembers.length) {',
        replace: '  if (false && arrayMemberCount === listLikeMembers.length) {',
      },
    ],
    tests,
  },
  {
    name: 'H7: holdInterp skips Union plan arm',
    edits: [
      {
        file: observePlan,
        find: "    case 'Union': {\n      for (const member of plan.members) {\n        const next = holdInterp(value, member)",
        replace:
          "    case 'Union': {\n      return value\n      for (const member of plan.members) {\n        const next = holdInterp(value, member)",
      },
    ],
    tests,
  },
  {
    name: 'H7: loweredObservedTable hold skips Union plan arm',
    edits: [
      {
        file: observedTable,
        find: "    case 'Union': {\n      for (const member of plan.members) {\n        const next = hold(value, member)",
        replace:
          "    case 'Union': {\n      return value\n      for (const member of plan.members) {\n        const next = hold(value, member)",
      },
    ],
    tests,
  },

  // H8 & H9: Lossless wire encoding of undefined, NaN, Infinity, -Infinity, and escaped sentinels
  {
    name: 'H8: prepareObserved leaves undefined raw instead of encoding WIRE_UNDEFINED',
    edits: [
      {
        file: observePrepare,
        find: '  if (value === undefined) return WIRE_UNDEFINED',
        replace: '  if (value === undefined) return value',
      },
    ],
    tests,
  },
  {
    name: 'H9: prepareObserved leaves non-finite numbers raw instead of encoding',
    edits: [
      {
        file: observePrepare,
        find: "  if (typeof value === 'number') return encodeNonFinite(value) ?? value",
        replace: "  if (typeof value === 'number') return value",
      },
    ],
    tests,
  },
  {
    name: 'H9: DefinedValue accepts raw non-finite numbers',
    edits: [
      {
        file: observeSchema,
        find: "        : hasNonFinite(value)\n          ? 'an observed write carries no non-finite number or -0; encode with metakit/NonFinite'\n          : undefined,",
        replace: '        : undefined,',
      },
    ],
    tests,
  },
  {
    name: 'H9: prepareObserved does not escape colliding user sentinel records',
    edits: [
      {
        file: observePrepare,
        find: "    if (\n      Object.hasOwn(encoded, '_id') &&\n      (isWireSentinelId(encoded._id) || isJsonEffectOption(encoded))\n    ) {",
        replace:
          "    if (\n      false &&\n      Object.hasOwn(encoded, '_id') &&\n      (isWireSentinelId(encoded._id) || isJsonEffectOption(encoded))\n    ) {",
      },
    ],
    tests,
  },
  {
    name: 'H9: decodeWireLeaf stops decoding NonFinite sentinels',
    edits: [
      {
        file: observedTable,
        find: "  if (\n    id === WIRE_NON_FINITE_ID &&\n    Object.keys(record).length === 2 &&\n    Object.hasOwn(record, 'value')\n  ) {",
        replace:
          "  if (\n    false &&\n    id === WIRE_NON_FINITE_ID &&\n    Object.keys(record).length === 2 &&\n    Object.hasOwn(record, 'value')\n  ) {",
      },
    ],
    tests,
  },
]
