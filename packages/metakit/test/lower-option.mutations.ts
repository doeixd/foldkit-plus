/**
 * Row 157 / H5 point 4: Option lowering broken in turn:
 * `pnpm mutate packages/metakit/test/lower-option.mutations.ts`.
 */
const tests = ['packages/metakit/test/lower-option.test.ts']
const written = '../src/loweredWritten.ts'
const held = '../src/compileHeld.ts'
const base = '../src/loweredBase.ts'
const heldFact = '../src/passes/held.ts'
const heldAsts = '../src/passes/heldAsts.ts'
const node = '../src/compileNode.ts'
const rows = '../src/compileRows.ts'
const lower = '../src/compileLower.ts'

export default [
  {
    name: 'Option input check accepts { _tag: "Some" } missing its value key',
    edits: [
      {
        file: written,
        find: '  const option = copiedOption(value)\n  return option',
        replace:
          "  const option = copiedOption(value) ?? (typeof value === 'object' && value !== null && Object.keys(value).length === 1 && (value as { _tag?: unknown })._tag === 'Some' ? { read: 'some' as const, held: undefined } : undefined)\n  return option",
      },
    ],
    tests,
  },
  {
    name: 'Option input check accepts arrays with a _tag property',
    edits: [
      {
        file: written,
        find: '  const option = copiedOption(value)\n  return option',
        replace:
          '  const option = copiedOption(Array.isArray(value) ? { ...value } : value)\n  return option',
      },
    ],
    survives:
      "the Input stage's copy refuses an array's own key that is not a position before any check reads it, so no array with a _tag reaches the Option check",
    tests,
  },
  {
    name: 'unwrapOption returns the Option wrapper instead of its value on Some',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: "  const option = optionOf(value)\n  return option === undefined ? value : heldOf('path', option)",
        replace: '  return value',
      },
    ],
    tests,
  },
  {
    name: 'toOption writes _id on None, diverging from Schema.toCodecJson(Schema.Option)',
    edits: [
      {
        file: base,
        find: "  value === null || value === undefined ? { _tag: 'None' } : { _tag: 'Some', value }",
        replace:
          "  value === null || value === undefined ? { _id: 'Option', _tag: 'None' } : { _tag: 'Some', value }",
      },
    ],
    tests,
  },
  {
    name: 'hold skips the no-op identity check and reallocates unchanged Options',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: '      if (prevIsOpt && prevInner !== null && Object.is(prevInner, kept)) return previous',
        replace:
          '      if (false && prevIsOpt && prevInner !== null && Object.is(prevInner, kept)) return previous',
      },
    ],
    tests,
  },
  {
    name: 'walkAstOptions allows an ambiguous union mixing Option with a Some/None struct',
    edits: [
      {
        file: heldAsts,
        find: '    if (\n      hasOpt &&\n      others.some(member => SchemaAST.isObjects(member) && structAdmitsOptionTag(member))\n    ) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'rec.make / arr.append does not wrap Option fields into plain tagged Options',
    edits: [
      {
        file: node,
        find: "return spec[index]?.[1] === true ? J.invoke(use(scope.unit, 'toOption'), [lowered]) : lowered",
        replace: 'return lowered',
      },
    ],
    tests,
  },
  {
    name: 'lowerPath skips unwrapping intermediate Option segments (breaks nested Option in struct)',
    edits: [
      {
        file: node,
        find: 'index === segments.length - 1 ? leafOption : (options[index + 1] ?? false),',
        replace: 'index === segments.length - 1 ? leafOption : false,',
      },
    ],
    tests,
  },
  {
    name: 'patch over a keyed row skips holding Option row fields',
    edits: [
      {
        file: rows,
        find: '                  const fieldHold = writtenPlanAt(rowAsts, [field])',
        replace: '                  const fieldHold = Option.none()',
      },
      {
        file: rows,
        find: '                  const isOptField = walked?.options[1] === true',
        replace: '                  const isOptField = false',
      },
    ],
    tests,
  },
  {
    name: 'lowerRows does not refuse a keyed list keyed by an Option field',
    edits: [
      {
        file: rows,
        find: '  if (Option.isSome(declared) && keyedByOptionField(listAsts, declared.value))\n    return refuse(\n      scope,\n      `rows.${id} of a keyed list keyed by an Option field "${declared.value}"`,\n      rows,\n    )',
        replace: '  if (false) return refuse(scope, "disabled")',
      },
    ],
    tests,
  },
  {
    name: 'plainLiteral stops converting Option values inside Node.Lit',
    edits: [
      {
        file: held,
        find: 'export const plainLiteral = (value: unknown, seen: Set<object> = new Set()): unknown => {\n  if (Option.isOption(value)) {',
        replace:
          'export const plainLiteral = (value: unknown, seen: Set<object> = new Set()): unknown => {\n  if (false && Option.isOption(value)) {',
      },
    ],
    tests,
  },
  {
    name: 'a write inside an Option is not refused as Unwritable',
    edits: [
      {
        file: '../src/compileLowerWriteChecks.ts',
        find: '    if (!options[k]) continue\n',
        replace: '    if (true) continue\n',
      },
    ],
    tests,
  },
  {
    name: 'a write to an Option state field stores the raw value without wrapping',
    edits: [
      {
        file: lower,
        find: '    const heldByPlan = Option.isSome(at.plan)\n    const stored = Option.match(at.plan, {',
        replace: '    const heldByPlan = false\n    const stored = Option.match(Option.none(), {',
      },
      {
        file: lower,
        find: "    const written =\n      !heldByPlan && options[write.target.length]\n        ? J.invoke(use(unit, 'optionSet'), [readInState(unit, write.target), heldValue])\n        : heldValue",
        replace: '    const written = heldValue',
      },
    ],
    tests,
  },
  {
    name: 'in-process executeModule returns undefined on Option helper returns',
    edits: [
      {
        file: '../src/compileJs.ts',
        find: 'return signal === NO_RETURN ? undefined : signal.value',
        replace: 'return undefined',
      },
    ],
    tests,
  },
]
