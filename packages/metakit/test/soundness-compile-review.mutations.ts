/**
 * Mutation specification for the `/compile` outside-reader & soundness review fixes (H1–H11, M1–M5).
 * Run with: `pnpm mutate packages/metakit/test/soundness-compile-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-compile-review.test.ts']

const compileStep = '../src/compileStep.ts'
const compileRows = '../src/compileRows.ts'
const compileNode = '../src/compileNode.ts'
const compileJsPipeline = '../src/compileJsPipeline.ts'
const loadableWrite = '../src/loadableWrite.ts'
const loweredHold = '../src/loweredHold.ts'
const loweredWritten = '../src/loweredWritten.ts'
const loweredRows = '../src/loweredRows.ts'
const loweredBase = '../src/loweredBase.ts'
const loweredStructured = '../src/loweredStructured.ts'
const loweredOps = '../src/loweredOps.ts'
const loweredCopy = '../src/loweredCopy.ts'
const loweredStep = '../src/loweredStep.ts'
const loweredPlaces = '../src/loweredPlaces.ts'

export default [
  {
    name: 'H1: hostLowered omits host hold / holdKeyed overrides',
    edits: [
      {
        file: compileStep,
        find: '  hold: hostHold(effectOptions),\n  holdKeyed: hostHoldKeyed(effectOptions),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H1: loweredHold readOpt ignores Effect Option',
    edits: [
      {
        file: loweredHold,
        find: 'const readOpt = (value: unknown, effect: EffectOptions | undefined): OptionRead | undefined =>\n  isEffectOption(value, effect) ? effectOption(value) : plainOption(value)',
        replace:
          'const readOpt = (value: unknown, _effect: EffectOptions | undefined): OptionRead | undefined =>\n  plainOption(value)',
      },
    ],
    tests,
  },
  {
    name: 'H2: hostStages omits keptRow override',
    edits: [
      {
        file: loweredWritten,
        find: '    keptRow: (\n      owners: Owners,\n      base: unknown,\n      list: ReadonlyArray<string>,\n      keyField: string,\n      row: unknown,\n      before: unknown,\n    ): void => keptRow(owners, base, list, keyField, row, before, guide),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H3: compileRows uses writtenPlanAt instead of planAt on rows.patch',
    edits: [
      {
        file: compileRows,
        find: "import { planAt, printableHoldPlan } from './passes/held.js'",
        replace: "import { printableHoldPlan, writtenPlanAt } from './passes/held.js'",
      },
      {
        file: compileRows,
        find: '                const fieldHold = planAt(rowAsts, [field])',
        replace: '                const fieldHold = writtenPlanAt(rowAsts, [field])',
      },
    ],
    tests,
  },
  {
    name: 'H3: compileRows drops absent-field null guard on rows.patch fieldHold',
    edits: [
      {
        file: compileRows,
        find: "                      J.not(\n                        J.invoke(J.member(J.name('Object'), 'hasOwn'), [elem, J.value(spec.field)]),\n                      ),",
        replace: '                      J.value(false),',
      },
    ],
    tests,
  },
  {
    name: 'H4: loweredRows writeFields uses plain bracket assignment instead of put',
    edits: [
      {
        file: loweredRows,
        find: '    next ??= { ...row }\n    put(next, field, value)',
        replace: '    next ??= { ...row }\n    next[field] = value',
      },
    ],
    tests,
  },
  {
    name: 'H5: loweredBase normalizeCanonical uses plain bracket assignment instead of put',
    edits: [
      {
        file: loweredBase,
        find: '    put(out, k, normalizeCanonical((value as Record<string, unknown>)[k], seen))',
        replace: '    out[k] = normalizeCanonical((value as Record<string, unknown>)[k], seen)',
      },
    ],
    tests,
  },
  {
    name: 'H6: compileNode arr.with uses planAt instead of writtenPlanAt',
    edits: [
      {
        file: compileNode,
        find: 'const writtenRowHoldPlanOf = (\n  scope: Scope,\n  listAsts: Places,\n  call: Node.Call,\n): Lowered.Plan | undefined => {\n  const rowAsts = listElementAsts(listAsts)\n  const compiled = writtenPlanAt(rowAsts, [])',
        replace:
          'const writtenRowHoldPlanOf = (\n  scope: Scope,\n  listAsts: Places,\n  call: Node.Call,\n): Lowered.Plan | undefined => {\n  const rowAsts = listElementAsts(listAsts)\n  const compiled = planAt(rowAsts, [])',
      },
    ],
    tests,
  },
  {
    name: 'H7: loweredStructured move returns null before validating non-number index',
    edits: [
      {
        file: loweredStructured,
        find: "  if (raw !== null) {\n    const badKey = setRefusal('arr.move', raw)\n    if (badKey !== undefined) throw badKey\n  }\n  const at = screened('arr.move', index)",
        replace:
          "  if (source === null) return null\n  if (raw !== null) {\n    const badKey = setRefusal('arr.move', raw)\n    if (badKey !== undefined) throw badKey\n  }\n  const at = screened('arr.move', index)",
      },
    ],
    tests,
  },
  {
    name: 'H7: loweredStructured move skips setRefusal screening on key',
    edits: [
      {
        file: loweredStructured,
        find: "  if (raw !== null) {\n    const badKey = setRefusal('arr.move', raw)\n    if (badKey !== undefined) throw badKey\n  }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H8: compileNode arr.append skips list guard before row/field hold',
    edits: [
      {
        file: compileNode,
        find: '          isList(J.name(listVar)),\n          J.invoke(useHold(unit, rowHold),',
        replace: '          J.value(true),\n          J.invoke(useHold(unit, rowHold),',
      },
    ],
    tests,
  },
  {
    name: 'H9: loweredBase shown omits try/catch around asText',
    edits: [
      {
        file: loweredBase,
        find: "  try {\n    return asText(value) || '<unprintable value>'\n  } catch {\n    return '<unprintable value>'\n  }",
        replace: "  return asText(value) || '<unprintable value>'",
      },
    ],
    tests,
  },
  {
    name: 'H10: compileNode Lit omits -0 and undefined normalization',
    edits: [
      {
        file: compileNode,
        find: '      const normalized = lit.value === undefined ? null : Object.is(lit.value, -0) ? 0 : lit.value',
        replace: '      const normalized = lit.value',
      },
    ],
    tests,
  },
  {
    name: 'H10: loweredOps arithmetic uses find instead of indexWhere (misses undefined)',
    edits: [
      {
        file: loweredOps,
        find: "  const other = indexWhere(args, arg => typeof arg !== 'number')\n  if (other >= 0) throw ill(id, 'a number', args[other])",
        replace:
          "  const other = args.find(arg => typeof arg !== 'number')\n  if (other !== undefined) throw ill(id, 'a number', other)",
      },
    ],
    tests,
  },
  {
    name: 'H10: loweredOps textual uses find instead of indexWhere (misses undefined)',
    edits: [
      {
        file: loweredOps,
        find: "  const other = indexWhere(args, arg => typeof arg !== 'string')\n  if (other >= 0) throw ill(id, 'a string', args[other])",
        replace:
          "  const other = args.find(arg => typeof arg !== 'string')\n  if (other !== undefined) throw ill(id, 'a string', other)",
      },
    ],
    tests,
  },
  {
    name: 'H11: compileNode lowerPath treats HeldRead storage as no-op',
    edits: [
      {
        file: compileNode,
        find: "      case 'storage':\n        return J.invoke(use(scope.unit, 'unwrapOption'), [expr, J.value(true)])",
        replace: "      case 'storage':\n        return expr",
      },
    ],
    tests,
  },
  {
    name: 'M1: loweredCopy pageGuide.kind probes descriptors on plain objects before returning NOT_MINE',
    edits: [
      {
        file: loweredCopy,
        find: '    if (proto === objectProto || proto === null || proto === arrayProto) return NOT_MINE',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'M2: loweredStep put does not refuse ABSENT on whole-state write as Unwritable',
    edits: [
      {
        file: loweredStep,
        find: "    if (value === ABSENT) throw new Blocked(target, 'cannot be deleted: write the whole value')",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'M3: loadableWrite literal omits trailing comma for sparse arrays',
    edits: [
      {
        file: loadableWrite,
        find: "        return `[${items.join(',')}${lastHole ? ',' : ''}]`",
        replace: "        return `[${items.join(',')}]`",
      },
    ],
    tests,
  },
  {
    name: 'M3: compileJsPipeline printModulePass does not convert UnprintableLiteralError to LowerUnsupportedError',
    edits: [
      {
        file: compileJsPipeline,
        find: '      if (error instanceof UnprintableLiteralError) {\n        return Result.fail(refusal(jsTargetId, printModuleMeta, error.message))\n      }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'M4: compileNode fieldSpec rejects omitNull: true',
    edits: [
      {
        file: compileNode,
        find: "      (each.length === 2 || (each.length === 3 && typeof each[2] === 'boolean')) &&",
        replace: '      (each.length === 2 || (each.length === 3 && each[2] === false)) &&',
      },
    ],
    tests,
  },
  {
    name: 'M5: loweredPlaces putOwned does not unwrap Option ancestors',
    edits: [
      {
        file: loweredPlaces,
        find: '  const option = maybeOpt ? copiedOption(state) : undefined',
        replace: '  const option = undefined',
      },
    ],
    tests,
  },
  {
    name: 'M5: loweredStep heldTag does not traverse KeyedTable',
    edits: [
      {
        file: loweredStep,
        find: '    const rows = tableRows(current)\n    if (rows !== undefined) {',
        replace: '    const rows = tableRows(current)\n    if (false && rows !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'F1: compileRows interleaves field evaluation and holding in rows.patch',
    edits: [
      {
        file: compileRows,
        find: '              const evals = specs.map((spec, index) =>\n                J.assign(rawVars[index]!, lower(inner, spec.value)),\n              )',
        replace: '              const evals: Array<J.Js> = []',
      },
      {
        file: compileRows,
        find: '              const heldValues = specs.map((spec, index) => {\n                const raw = J.name(rawVars[index]!)',
        replace:
          '              const heldValues = specs.map((spec, index) => {\n                const raw = J.assign(rawVars[index]!, lower(inner, spec.value))',
      },
    ],
    tests,
  },
  {
    name: 'F1: compileNode lowerRecordCall interleaves rec.make evaluation and holding',
    edits: [
      {
        file: compileNode,
        find: '  const anyHold = spec.some(entry => fieldHoldOfSpec(entry) !== undefined)',
        replace: '  const anyHold = false',
      },
    ],
    tests,
  },
  {
    name: 'F2: loweredHold makeSome infers Effect Option from previous instead of explicit host boundary',
    edits: [
      {
        file: loweredHold,
        find: 'const makeSome = (kept: unknown, effect: EffectOptions | undefined): unknown => {\n  if (effect !== undefined) {',
        replace:
          'const makeSome = (kept: unknown, _effect: EffectOptions | undefined): unknown => {\n  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'F2: compileStep hostLowered omits hostToOption override',
    edits: [
      {
        file: compileStep,
        find: '  toOption: hostToOption(effectOptions),\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'F3: loweredPlaces putOwned delegates KeyedTable to withOwn instead of withTable',
    edits: [
      {
        file: loweredPlaces,
        find: '  return isTable(state) ? withTable(state, head, nextChild) : withOwn(state, head, nextChild)',
        replace: '  return withOwn(state, head, nextChild)',
      },
    ],
    tests,
  },
  {
    name: 'F4: loweredOps arithmetic dispatches through mutable Array.prototype.findIndex',
    edits: [
      {
        file: loweredOps,
        find: "  const other = indexWhere(args, arg => typeof arg !== 'number')",
        replace: "  const other = args.findIndex(arg => typeof arg !== 'number')",
      },
    ],
    tests,
  },
  {
    name: 'F4: loweredStructured move checks mutable Number.isFinite instead of captured isFiniteNumber',
    edits: [
      {
        file: loweredStructured,
        find: '    if (!isFiniteNumber(at)) {',
        replace: '    if (!Number.isFinite(at)) {',
      },
    ],
    tests,
  },
  {
    name: 'F5: compileHeld plainLiteral skips cycle check',
    edits: [
      {
        file: '../src/compileHeld.ts',
        find: "  if (active.has(value)) return fail('a cyclic literal')",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'F5: compileHeld plainLiteral skips accessor check on plain objects',
    edits: [
      {
        file: '../src/compileHeld.ts',
        find: "        if (desc === undefined || desc.enumerable !== true) continue\n        if (!Object.hasOwn(desc, 'value')) return fail('an accessor-backed literal')\n        const next = plainLiteral(desc.value, onRefuse, active)",
        replace:
          '        if (desc === undefined || desc.enumerable !== true) continue\n        const next = plainLiteral((value as Record<string, unknown>)[key], onRefuse, active)',
      },
    ],
    tests,
  },
  {
    name: 'F5: loadableWrite literal skips cycle detection',
    edits: [
      {
        file: loadableWrite,
        find: '    if (active.has(value)) {\n      throw new UnprintableLiteralError(`cyclic literal at ${at}`)\n    }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'F6: compileJsPipeline retains lowered-structured@1 instead of @2',
    edits: [
      {
        file: compileJsPipeline,
        find: "    { entry: structuredRuntime, contract: 'metakit/lowered-structured@2' },",
        replace: "    { entry: structuredRuntime, contract: 'metakit/lowered-structured@1' },",
      },
    ],
    tests,
  },
]
