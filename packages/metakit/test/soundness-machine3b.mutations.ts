/**
 * Soundness fixes for H4, H8, H9, H10, and H11 of the third machine-core
 * soundness pass (`soundness-machine3-2026-12-06.md`), broken in turn:
 * `pnpm mutate packages/metakit/test/soundness-machine3b.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-machine3b.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  // H4: scalar keyed writes always run Lowered.hold (enforcing keying & duplicate-key refusal on plain arrays)
  edit(
    'H4: compileLower skips hold on scalar keyed writes',
    '../src/compileLower.ts',
    "        const alreadyHeldStructured =\n          holdPlan._tag === 'Keyed' &&\n          holdPlan.structured === true &&",
    "        const alreadyHeldStructured =\n          holdPlan._tag === 'Keyed' &&",
  ),

  // H8: observed replay follows the plan, never sniffs `{ _id: 'Option' }`, and escapes plain user records
  edit(
    'H8: prepareObserved does not escape plain user records matching isJsonEffectOption',
    '../src/transitionObservePrepare.ts',
    '(isWireSentinelId(encoded._id) || isJsonEffectOption(encoded))',
    'isWireSentinelId(encoded._id)',
  ),
  edit(
    'H8: transitionObserveSchema decodeWire sniffs Option shapes even with plan',
    '../src/transitionObserveSchema.ts',
    'export const decodeWire = (value: unknown): unknown => decodeWireValue(value, false)',
    'export const decodeWire = (value: unknown): unknown => decodeWireValue(value, true)',
  ),
  edit(
    'H8: loweredObservedTable decodeWire sniffs Option shapes even with plan',
    '../src/loweredObservedTable.ts',
    'export const decodeWire = (value: unknown): unknown => decodeWireValue(value, false)',
    'export const decodeWire = (value: unknown): unknown => decodeWireValue(value, true)',
  ),
  edit(
    'H8: loweredObserved deleteAt blocks deleting optionalKey on plain user record shaped like Option even with plan',
    '../src/loweredObserved.ts',
    'isEffectOption(value) || (!hasPlan && isJsonEffectOption(value))',
    'isEffectOption(value) || isJsonEffectOption(value)',
  ),
  edit(
    'H8: loweredObserved treats explicit { plan: undefined } as planless',
    '../src/loweredObserved.ts',
    "const hasPlan = options !== undefined && Object.hasOwn(options, 'plan')",
    'const hasPlan = plan !== undefined',
  ),

  // H9: lowered/observed unwraps Option-typed key fields on plain arrays
  edit(
    'H9: loweredObservedTable scalarFieldKey does not unwrap plain Option key fields',
    '../src/loweredObservedTable.ts',
    '  if (unwrapPlainOption) {',
    '  if (false && unwrapPlainOption) {',
  ),
  edit(
    'H9: loweredObserved replayKeyedRowUpdate ignores rowScalarKey on plain arrays',
    '../src/loweredObserved.ts',
    'Object.is(rowScalarKey(row, targetKey.field, rowPlan, hasPlan), key),',
    'Object.is(scalarLookupKey(readOwn(row, targetKey.field)), key),',
  ),
  edit(
    'H9: loweredObserved replayKeyedMembership ignores rowScalarKey on plain array lookup',
    '../src/loweredObserved.ts',
    'Object.is(rowScalarKey(row, write.key.field, rowPlan, hasPlan), key),',
    'Object.is(scalarLookupKey(readOwn(row, write.key.field)), key),',
  ),
  edit(
    'H9: loweredObserved replayKeyedMembership ignores rowScalarKey on inserted row',
    '../src/loweredObserved.ts',
    '!Object.is(rowScalarKey(insertedValue, write.key.field, rowPlan, hasPlan), key)',
    '!Object.is(scalarLookupKey(readOwn(insertedValue, write.key.field)), key)',
  ),

  // H10: observedPlanOf derives from HoldPlan (untagged struct unions + multi-discriminant tagged unions)
  edit(
    'H10: writeHoldsOf drops untagged struct union fields',
    '../src/writeHoldsOf.ts',
    '      if (fields.length > 0) parts.push(HoldPlan.Fields({ fields, rest: Option.none(), known }))',
    '      if (false && fields.length > 0) parts.push(HoldPlan.Fields({ fields, rest: Option.none(), known }))',
  ),
  edit(
    'H10: transitionObservePlan drops Variants projection from HoldPlan',
    '../src/transitionObservePlan.ts',
    "      return outMembers.length === 0 ? undefined : { _tag: 'Variants', tag, members: outMembers }",
    '      return undefined',
  ),

  // H11: Union([Keyed, Array(Number)]) and open union fallbackOnIllTyped
  edit(
    'H11: writeHoldsOf ignores plain array siblings in Union([Keyed, Array(Number)])',
    '../src/writeHoldsOf.ts',
    '  if (arrayMemberCount === listLikeMembers.length) {',
    '  if (true) {',
  ),
  edit(
    'H11: holdInterpKeyed throws instead of falling back on ill-typed in open union',
    '../src/transitionObservePlan.ts',
    "  if (Array.isArray(value)) {\n    const made = build(rowPlan === undefined ? value : holdInterpArray(value, rowPlan))\n    if (isRefusal(made)) {\n      if (fallbackOnIllTyped === true && made.reason === 'ill-typed') return value",
    "  if (Array.isArray(value)) {\n    const made = build(rowPlan === undefined ? value : holdInterpArray(value, rowPlan))\n    if (isRefusal(made)) {\n      if (false && fallbackOnIllTyped === true && made.reason === 'ill-typed') return value",
  ),
  edit(
    'H11: loweredObservedTable holdKeyed throws instead of falling back on ill-typed in open union',
    '../src/loweredObservedTable.ts',
    "      if (error instanceof Refusal && error.reason === 'ill-typed') return value",
    "      if (false && error instanceof Refusal && error.reason === 'ill-typed') return value",
  ),
]
