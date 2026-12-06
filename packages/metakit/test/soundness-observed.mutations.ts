/**
 * Soundness fixes for H11, H12, and H13 of the machine core soundness pass,
 * broken in turn:
 * `pnpm mutate packages/metakit/test/soundness-observed.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-observed.test.ts']
const interp = '../src/transitionObserve.ts'
const plan = '../src/transitionObservePlan.ts'
const prepare = '../src/transitionObservePrepare.ts'
const replay = '../src/transitionObserveReplay.ts'
const lowered = '../src/loweredObserved.ts'
const table = '../src/loweredObservedTable.ts'

export default [
  {
    name: 'H11: prepareObserved stops descending into HeldList rows so Set inside Keyed row turns into {} on JSON',
    edits: [
      {
        file: prepare,
        find: '  if (isHeldList(value)) {',
        replace: '  if (false && isHeldList(value)) {',
      },
    ],
    tests,
  },
  {
    name: 'H11: observedPlanOf omits Set nodes',
    edits: [
      {
        file: plan,
        find: "  if (Option.isSome(Path.setListOf(current))) return { _tag: 'Set' }",
        replace: '  if (Option.isSome(Path.setListOf(current))) return undefined',
      },
    ],
    tests,
  },
  {
    name: 'H11: observedPlanOf drops row plan on Keyed lists',
    edits: [
      {
        file: plan,
        find: '    const row = rowAst === undefined ? undefined : planFromAst(rowAst, nextVisiting)',
        replace: '    const row = undefined',
      },
    ],
    tests,
  },
  {
    name: 'H11: holdInterp skips Set plan arm',
    edits: [
      {
        file: plan,
        find: "    case 'Set':\n      return Array.isArray(value) ? new Set(value) : value",
        replace: "    case 'Set':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'H11: holdInterp skips KeyedStructured plan arm',
    edits: [
      {
        file: plan,
        find: "    case 'KeyedStructured': {\n      const structured = structuredKeyFor(plan)\n      return holdInterpKeyed(value, plan.row, rows =>\n        keyedFromRows(structured.id, rows, structured),\n      )\n    }",
        replace: "    case 'KeyedStructured':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'H11: holdInterp skips Array plan arm',
    edits: [
      {
        file: plan,
        find: "    case 'Array':\n      return Array.isArray(value) ? holdInterpArray(value, plan.element) : value",
        replace: "    case 'Array':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'H11: holdInterp skips Tuple plan arm',
    edits: [
      {
        file: plan,
        find: "    case 'Tuple': {\n      if (!Array.isArray(value)) return value",
        replace:
          "    case 'Tuple': {\n      return value\n      if (!Array.isArray(value)) return value",
      },
    ],
    tests,
  },
  {
    name: 'H11: lowered hold skips Set plan arm',
    edits: [
      {
        file: table,
        find: "    case 'Set':\n      return Array.isArray(value) ? new Set(value) : value",
        replace: "    case 'Set':\n      return value",
      },
    ],
    tests,
  },
  {
    name: 'H11: Machine.applyObserved ignores options.plan and options.schema',
    edits: [
      {
        file: interp,
        find: '  const plan =\n    options?.plan ?? (options?.schema === undefined ? undefined : observedPlanOf(options.schema))',
        replace: '  const plan = undefined',
      },
    ],
    tests,
  },
  {
    name: 'H11: Machine.applyObserved skips rowPlan hydration on keyed-insert',
    edits: [
      {
        file: replay,
        find: 'value: rowPlan === undefined ? revivedInsert : holdInterp(revivedInsert, rowPlan),',
        replace: 'value: revivedInsert,',
      },
    ],
    tests,
  },
  {
    name: 'H11: lowered/observed skips rowPlan hydration on keyed-insert',
    edits: [
      {
        file: lowered,
        find: "    write.kind === 'keyed-insert' && rowPlan !== undefined\n      ? hold(insertedRaw, rowPlan)\n      : insertedRaw",
        replace: '    insertedRaw',
      },
    ],
    tests,
  },
  {
    name: 'H11: Machine.applyObserved skips fieldPlan hydration on keyed-field',
    edits: [
      {
        file: interp,
        find: 'const held = fieldPlan === undefined ? base : holdInterp(base, fieldPlan)',
        replace: 'const held = base',
      },
    ],
    tests,
  },
  {
    name: 'H11: lowered/observed skips fieldPlan hydration on keyed-field',
    edits: [
      {
        file: lowered,
        find: 'const held = fieldPlan === undefined ? normalized : hold(normalized, fieldPlan)',
        replace: 'const held = normalized',
      },
    ],
    tests,
  },
  {
    name: 'H12: prepareObserved leaves optional undefined own keys in plain records',
    edits: [
      {
        file: prepare,
        find: '        changed = true\n        stripped = true\n        continue',
        replace: '        entries.push([key, raw])\n        continue',
      },
    ],
    tests,
  },
  {
    name: 'H12: stepObserved skips cleaning stripped optional undefined keys out of returned state',
    edits: [
      {
        file: interp,
        find: '      if (deleteTargets.length === 0 && strippedTargets.length === 0) {\n        return Result.succeed({ ...result, writes })\n      }',
        replace: '      return Result.succeed({ ...result, writes })',
      },
    ],
    tests,
  },
  {
    name: 'H12: prepareObserved strips required UndefinedOr fields instead of refusing',
    edits: [
      {
        file: prepare,
        find: '        if (prop !== undefined && !SchemaAST.isOptional(prop.type)) {\n          return {\n            value,\n            stripped: false,\n            refused: `required field "${key}" holds undefined, which cannot be observed`,\n          }\n        }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H12: prepareObserved accepts undefined array elements instead of refusing',
    edits: [
      {
        file: prepare,
        find: "  if (value === undefined) {\n    return {\n      value,\n      stripped: false,\n      refused: 'an observed write carries no undefined value',\n    }\n  }",
        replace: '  if (value === undefined) return { value, stripped: false }',
      },
    ],
    tests,
  },
  {
    name: 'H13: lowered/observed deleteAt treats plain { _tag: "Some", value } as an Option without checking plan',
    edits: [
      {
        file: lowered,
        find: "      current === null ||\n      typeof current !== 'object' ||\n      isExplicitOption(current) ||\n      !Object.hasOwn(current, key)",
        replace:
          "      current === null ||\n      typeof current !== 'object' ||\n      isOptionShape(current) ||\n      !Object.hasOwn(current, key)",
      },
    ],
    tests,
  },
  {
    name: 'H13: lowered/observed deleteAt ignores Option plan arm and allows deleting inside a planned Option',
    edits: [
      {
        file: lowered,
        find: "    if (curPlan !== undefined && curPlan._tag === 'Option') {\n      throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)\n    }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H13: lowered/observed deleteAt allows deleting inside JSON Effect Option without a plan',
    edits: [
      {
        file: lowered,
        find: '      if (!isPlainRecord(current) || isExplicitOption(current)) {',
        replace: '      if (!isPlainRecord(current)) {',
      },
    ],
    tests,
  },
]
