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
        find: '  hold: hostHold(effectOptions),\n  holdKeyed: hostHoldKeyed(effectOptions),\n  holdFieldKeyed: hostHoldKeyed(effectOptions),',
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
        file: '../src/loweredWritten.ts',
        find: '    keptRow: (\n      owners: Owners,\n      base: unknown,\n      list: ReadonlyArray<string>,\n      keyField: string,\n      row: unknown,\n    ): void => keptRow(owners, base, list, keyField, row, guide),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H3: compileRows holds a patched field by the plan of a whole write, which refuses a null',
    edits: [
      {
        file: compileRows,
        find: "import { patchPlanAt } from './passes/held.js'",
        replace: "import { writtenPlanAt } from './passes/held.js'",
      },
      {
        file: compileRows,
        find: '                const fieldHold = patchPlanAt(rowAsts, [field])',
        replace: '                const fieldHold = writtenPlanAt(rowAsts, [field])',
      },
    ],
    tests,
  },
  {
    name: 'H3: an absent field bypasses the null decision of the patch plan',
    edits: [
      {
        file: '../src/compileRows.ts',
        find: `return termHold(
                    unit,
                    spec.printed,
                    raw,
                    elem,
                    hoist(unit, 'w', J.value([spec.field])),
                  )`,
        replace: `return J.choose(J.binary('&&', J.binary('===', raw, J.value(null)), J.not(J.invoke(use(unit, 'hasOwn'), [elem, J.value(spec.field)]))), J.value(null), termHold(
                    unit,
                    spec.printed,
                    raw,
                    elem,
                    hoist(unit, 'w', J.value([spec.field])),
                  ))`,
      },
    ],
    tests: [...tests, 'packages/metakit/test/compile-held-regression.test.ts'],
  },
  {
    name: 'a patch loses the field that refused an ambiguous null',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: 'return refusalAtTarget(kept, [field])',
        replace: 'return kept',
      },
    ],
    tests: ['packages/metakit/test/compile-held-regression.test.ts'],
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
    name: 'H5: loweredSets normalizeCanonical uses plain bracket assignment instead of put',
    edits: [
      {
        file: '../src/loweredSets.ts',
        find: '    put(out, name, normalizeCanonical((value as Record<string, unknown>)[k], seen, apart))',
        replace:
          '    out[name] = normalizeCanonical((value as Record<string, unknown>)[k], seen, apart)',
      },
    ],
    tests: [...tests, 'packages/metakit/test/compile-platform-regression.test.ts'],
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
    name: 'H10: a front that does not end with Normalize is lowered as it is given',
    edits: [
      {
        file: '../src/passes/frontOver.ts',
        find: 'last === normalizePass ? front :',
        replace: 'true ? front :',
      },
    ],
    tests,
  },
  {
    name: 'H10: a compiled migration runs its front without Normalize',
    edits: [
      {
        file: '../src/compileMigration.ts',
        find: 'normalized(options?.front ?? Front.standard)',
        replace: '(options?.front ?? Front.standard)',
      },
    ],
    tests,
  },
  {
    name: 'H10: loweredOps arithmetic uses find instead of indexed loop (misses undefined)',
    edits: [
      {
        file: loweredOps,
        find: "  const nums: Array<number> = []\n  for (let i = 0; i < args.length; i++) {\n    const n = args[i]\n    if (typeof n !== 'number') throw ill(id, 'a number', n)\n    put(nums, i, n)\n  }",
        replace:
          "  const other = args.find(arg => typeof arg !== 'number')\n  if (other !== undefined) throw ill(id, 'a number', other)\n  const nums = args as Array<number>",
      },
    ],
    tests,
  },
  {
    name: 'H10: loweredOps textual uses find instead of indexed loop (misses undefined)',
    edits: [
      {
        file: loweredOps,
        find: "  const texts: Array<string> = []\n  for (let i = 0; i < args.length; i++) {\n    const value = args[i]\n    if (typeof value !== 'string') throw ill(id, 'a string', value)\n    put(texts, i, wellFormed(value))\n  }",
        replace:
          "  const other = args.find(arg => typeof arg !== 'string')\n  if (other !== undefined) throw ill(id, 'a string', other)\n  const texts = (args as ReadonlyArray<string>).map(wellFormed)",
      },
    ],
    tests,
  },
  {
    name: 'H11: compileNode lowerPath treats HeldRead storage as no-op',
    edits: [
      {
        file: compileNode,
        find: "    if (scope.reads !== undefined && form !== 'exact') {",
        replace:
          "    if (form === 'storage') return expr\n    if (scope.reads !== undefined && form !== 'exact') {",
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
        file: '../src/loadableWrite.ts',
        find: "${length > 0 && !items.has(length - 1) ? ',' : ''}]`",
        replace: ']`',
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
        find: 'const evals = specs.map((spec, index) =>',
        replace: 'const evals = specs.slice(0, 0).map((spec, index) =>',
      },
      {
        file: compileRows,
        find: '              const heldValues = specs.map((spec, index) => {\n                const raw = J.name(rawVars[index]!)',
        replace:
          '              const heldValues = specs.map((spec, index) => {\n                const raw = J.assign(rawVars[index]!, lowerRowField(inner, rows, spec.field, spec.value, elem, lower))',
      },
    ],
    tests,
    survives:
      'the hold of a field inside a patched row gives its refusal as a value, looked at once the row is made, so an expression refused after it is still the one reported: probed with a number, a record, an Option, an optional field and a keyed list, each given null and a value it does not take, against the step',
  },
  {
    name: 'F2: loweredHold makeSome infers Effect Option from previous instead of explicit host boundary',
    edits: [
      {
        file: loweredHold,
        find: 'const makeSome = (kept: unknown, effect: EffectOptions | undefined): unknown => {\n  if (effect !== undefined) {',
        replace:
          'const makeSome = (kept: unknown, effect: EffectOptions | undefined): unknown => {\n  if (effect !== undefined && false) {',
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
    tests: [...tests, 'packages/metakit/test/compile-held-regression.test.ts'],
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
        find: "  const nums: Array<number> = []\n  for (let i = 0; i < args.length; i++) {\n    const n = args[i]\n    if (typeof n !== 'number') throw ill(id, 'a number', n)\n    put(nums, i, n)\n  }",
        replace:
          "  const other = args.findIndex(arg => typeof arg !== 'number')\n  if (other >= 0) throw ill(id, 'a number', args[other])\n  const nums = args as Array<number>",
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
    name: 'F5: readLiteral skips cycle check',
    edits: [
      {
        file: '../src/loadableWrite.ts',
        find: "if (open.has(value)) return reader.refuse('cyclic', at, value)",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'F5: readLiteral reads a part by get, running its accessor',
    edits: [
      {
        file: '../src/loadableWrite.ts',
        find: "        Object.hasOwn(slot, 'value')\n          ? walk(slot.value, place)\n          : reader.refuse('accessor', place, value),",
        replace: 'walk((value as Record<string | number, unknown>)[key], place),',
      },
    ],
    tests,
  },
  {
    name: 'F5: readLiteral takes an Option whose tag is an accessor for a None',
    edits: [
      {
        file: '../src/loadableWrite.ts',
        find: "      case 'accessor':\n        return { _tag: 'Accessor' }",
        replace: "      case 'accessor':\n        return { _tag: 'Option', held: Option.none() }",
      },
    ],
    tests,
  },
  {
    name: 'F6: compileJsPipeline retains lowered-structured@5 instead of @6',
    edits: [
      {
        file: compileJsPipeline,
        find: "    { entry: structuredRuntime, contract: 'metakit/lowered-structured@6' },",
        replace: "    { entry: structuredRuntime, contract: 'metakit/lowered-structured@5' },",
      },
    ],
    tests,
  },
  {
    name: 'R2-1: keyedTable tableReader.rebuild skips key validation and keeps obsolete keys',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: '  rebuild: (table: KeyedTable, rows: ReadonlyArray<unknown>, reject = rejectIndex) =>\n    tableOfRows(table, rows, reject),',
        replace:
          '  rebuild: (table: KeyedTable, rows: ReadonlyArray<unknown>) =>\n    tableOf(table, partsOf(filled(table.size, at => entryAt(table, at)[1]), rows)),',
      },
    ],
    tests,
  },
  {
    name: 'R2-2: loweredOps len destructures via mutable Array.prototype[Symbol.iterator]',
    edits: [
      {
        file: loweredOps,
        find: "export const len = (a: unknown): number | null =>\n  textual('str.len', [a], text => {",
        replace:
          "export const len = (a: unknown): number | null =>\n  textual('str.len', [a], raw => {\n    const [text] = [raw]",
      },
    ],
    tests,
  },
  {
    name: 'R2-2: loweredHold Option comparison uses mutable Object.is instead of captured objectIs',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'inner !== NothingStood && objectIs(inner, kept)',
        replace: 'inner !== NothingStood && Object.is(inner, kept)',
      },
    ],
    tests,
  },
  {
    name: 'R2-2: written code calls the live Array.isArray',
    edits: [
      {
        file: '../src/lowered.ts',
        find: "export { hasNul } from './portable.js'",
        replace:
          "export { hasNul } from './portable.js'\nexport const isArray = (value: unknown): boolean => Array.isArray(value)",
      },
      { file: '../src/lowered.ts', find: '  isArray,\n', replace: '' },
    ],
    tests: [...tests, 'packages/metakit/test/compile-platform-regression.test.ts'],
  },
  {
    name: 'R2-3: readLiteral asks what a value is outside reflect',
    edits: [
      {
        file: '../src/loadableWrite.ts',
        find: 'const read = reflect(() => literalKind(value, reader.option?.read))',
        replace: 'const read = Option.some(literalKind(value, reader.option?.read))',
      },
    ],
    tests,
  },
  {
    name: 'R2-3: readLiteral reads a shared part again',
    edits: [
      {
        file: '../src/loadableWrite.ts',
        find: 'if (known !== undefined) return known.made',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'R2-3: readLiteral reads a descriptor outside reflect',
    edits: [
      {
        file: '../src/loadableWrite.ts',
        find: 'const read = reflect(() => Object.getOwnPropertyDescriptor(value, key))',
        replace: 'const read = Option.some(Object.getOwnPropertyDescriptor(value, key))',
      },
    ],
    tests,
  },
  {
    name: 'R2-3: the shared field reader leaks a descriptor exception',
    edits: [
      {
        file: '../src/loweredTable.ts',
        find: '  } catch {\n    // A revoked proxy or throwing descriptor trap has no readable field list.\n    return invalid(op)\n  }',
        replace: '  } catch (error) {\n    throw error\n  }',
      },
    ],
    tests: [...tests, 'packages/metakit/test/list-fields.test.ts'],
  },
  {
    name: 'R2-1: a table keyed by a selector is rebuilt by the field its key text names',
    edits: [
      {
        file: '../src/loweredSelector.ts',
        find: 'tableBy(id, rows, row => keyOf(row, reject, admits), reader, reject)',
        replace: 'tableBy(id, rows, row => keyOf(row, reject, admits))',
      },
    ],
    tests,
  },
  {
    name: 'R2-1: a row replaced drops a selector table to a plain one',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: "const key = reader?.kind === 'selector' || reader?.kind === 'entries' ? reader : table.structured",
        replace: 'const key = table.structured',
      },
    ],
    tests,
  },
  {
    name: 'a page moves an undefined value as it is held',
    edits: [
      {
        file: '../src/loweredPlaced.ts',
        find: '(value !== undefined && asHeld(value, sets) ? value : readBy(',
        replace: '(asHeld(value, sets) ? value : readBy(',
      },
    ],
    tests,
  },
  {
    name: 'a page moves an undefined value of one of several members as it is held',
    edits: [
      {
        file: '../src/loweredPlaced.ts',
        find: 'return all && value !== undefined && asHeld(value, sets) ? value : read',
        replace: 'return all && asHeld(value, sets) ? value : read',
      },
    ],
    tests,
  },
]
