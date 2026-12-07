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
        find: 'holdInterp(revivedInsert, rowPlan)',
        replace: 'revivedInsert',
      },
    ],
    tests,
  },
  {
    name: 'H11: lowered/observed skips rowPlan hydration on keyed-insert',
    edits: [
      {
        file: lowered,
        find: 'hold(insertedRaw, rowPlan)',
        replace: 'insertedRaw',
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
    name: 'H12: prepareObserved leaves raw undefined instead of encoding WIRE_UNDEFINED',
    edits: [
      {
        file: prepare,
        find: '  if (value === undefined) return WIRE_UNDEFINED',
        replace: '  if (value === undefined) return value',
      },
    ],
    tests,
  },
  {
    name: 'H12: decodeWireLeaf stops decoding WIRE_UNDEFINED back to undefined',
    edits: [
      {
        file: table,
        find: '  if (id === WIRE_UNDEFINED_ID && Object.keys(record).length === 1) return undefined',
        replace:
          '  if (false && id === WIRE_UNDEFINED_ID && Object.keys(record).length === 1) return undefined',
      },
    ],
    tests,
  },
  {
    name: 'H12: prepareObserved skips descending into plain records',
    edits: [
      {
        file: prepare,
        find: '  if (isPlainRecord(value)) {',
        replace: '  if (false && isPlainRecord(value)) {',
      },
    ],
    tests,
  },
  {
    name: 'H12: prepareObserved skips descending into arrays',
    edits: [
      {
        file: prepare,
        find: '  if (Array.isArray(value)) {',
        replace: '  if (false && Array.isArray(value)) {',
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
