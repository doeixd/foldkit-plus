/**
 * Mutation specification for Highs H5–H15 of the 2026-12-06 expression
 * core soundness pass (`docs/design/metakit/probes/soundness-expr-2026-12-06.md`).
 * Run in one command:
 *   pnpm mutate packages/metakit/test/soundness-expr.mutations.ts
 */
const tests = ['packages/metakit/test/soundness-expr.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  // H5: readHeld and textIdentity canonicalize Sets directly without hook registration
  mutation(
    'H5: readHeld falls back to Array.from instead of canonicalSetFrom',
    'nodeText.ts',
    '  if (value instanceof Set) return canonicalSetFrom(value)',
    '  if (value instanceof Set) return Array.from(value)',
  ),
  mutation(
    'H5: textIdentityInner skips canonicalSetFrom on Set',
    'nodeText.ts',
    `  if (value instanceof Set) {
    return canonicalSetFrom(value, seen, memo)
  }`,
    `  if (value instanceof Set) {
    return Array.from(value, item => textIdentityInner(item, seen, memo))
  }`,
  ),
  // H6: Rec.make / Rec.with / Rec.pick / Rec.omit / Rec.merge preserve Sets.of and Arr.keyed
  mutation(
    'H6: rec.make drops Set rebuilding for Sets.of fields',
    'writeHolds.ts',
    'applySetPlan(value, setHold, element, before, state)',
    'value',
  ),
  mutation(
    'H6: rec.make drops Keyed rebuilding for Arr.keyed fields',
    'writeHolds.ts',
    '  const built = keyed(held)',
    '  const built: unknown = held',
  ),
  mutation(
    'H6: rec.make swallows duplicate-key refusal from keyed builder',
    'ops/rec.ts',
    `        value = meta.hold(value)
        if (Node.isRefusal(value)) return value`,
    `        value = meta.hold(value)`,
  ),
  // H7: patchFold (writeFields) preserves Set, Option<Set>, Option<Keyed>, and own __proto__
  mutation(
    'H7: writeFields skips readable unwrap and HoldPlan before isHeldList check',
    'ops/folds.ts',
    '    if (Option.isSome(fieldPlan)) {',
    '    if (Option.isSome(fieldPlan) && !Option.isOption(element[field])) {',
  ),
  mutation(
    'H7: writeFields drops Set rebuilding',
    'ops/folds.ts',
    '    if (Option.isSome(fieldPlan)) {',
    '    if (Option.isSome(fieldPlan) && !(element[field] instanceof Set)) {',
  ),
  mutation(
    'H7: putField assigns next[field] instead of Object.defineProperty',
    'putField.ts',
    `  Object.defineProperty(next, field, {
    value: kept,
    enumerable: true,
    writable: true,
    configurable: true,
  })`,
    `  next[field] = kept`,
  ),
  // H8: pinOf / structuredPin require boolean kind on unpinned bool.and conjuncts
  mutation(
    'H8: safeConjunct omits kindOf === boolean check',
    'keyedPin.ts',
    `const safeConjunct = (node: Node.Node): boolean =>
  cannotRefuse(node) && Option.exists(kindOf(node), kind => kind === 'boolean')`,
    `const safeConjunct = (node: Node.Node): boolean => cannotRefuse(node)`,
  ),
  mutation(
    'H8: structured.pin receives raw cannotRefuse instead of safeConjunct',
    'keyedPin.ts',
    `        : structured.pin(subject, rows.binder, safeConjunct)`,
    `        : structured.pin(subject, rows.binder, cannotRefuse)`,
  ),
  // H9: Key.order unwraps Schema.suspend inside Schema.Union
  mutation(
    'H9: Key.order calls orderOf directly without unwrapping suspended unions',
    'key.ts',
    `  orderForAst(admitted(schema).ast) as unknown as Order.Order<S['Type']>`,
    `  orderOf(admitted(schema))`,
  ),
  // H10: Key.encodeSegments passes strict ({ onExcessProperty: 'error' })
  mutation(
    'H10: segmentsEncoder omits strict excess-property check',
    'keyCodec.ts',
    `    const tree = encode(normalized(value), strict)`,
    `    const tree = encode(normalized(value))`,
  ),
  // H11: arr.has unwraps Option elements via readHeld
  mutation(
    'H11: arr.has reads raw elements instead of readHeld',
    'ops/arrOps.ts',
    `      const item = readHeld(rawItem)`,
    `      const item = rawItem === undefined ? null : rawItem`,
  ),
  // H12: Path.get routes logical reads through readHeld
  mutation(
    'H12: readAt skips readHeld on logical reads',
    'path.ts',
    `  return Option.some(readHeld(current))`,
    `  return Option.some(Option.isOption(current) ? Option.getOrNull(current) : current)`,
  ),
  // H13: eq.in treats sparse array holes as null
  mutation(
    'H13: eq.in uses haystack.some which skips sparse array holes',
    'ops/eq.ts',
    `    for (let i = 0; i < haystack.length; i++) {
      const item = haystack[i]
      if (sameValue(needle, item === undefined ? null : item)) return true
    }
    return false`,
    `    return haystack.some(item => sameValue(needle, item === undefined ? null : item))`,
  ),
  // H14: arr.move screens fractional toIndex before null
  mutation(
    'H14: arr.move skips pre-null fractional toIndex check',
    'ops/arrOps.ts',
    `      if (!Number.isInteger(toIndex)) {
        return Node.illTyped('arr.move', 'an integer index', toIndex)
      }`,
    ``,
  ),
  // H15: Path.forEnv defines __proto__ as own property without mutating prototype
  mutation(
    'H15: Path.forEnv assigns result[key] instead of Object.fromEntries',
    'path.ts',
    `  Object.fromEntries(
    Object.entries(shape).map(([key, schema]) => [key, accessor([key], Option.some(schema.ast))]),
  ) as {`,
    `  (() => {
    const result: Record<string, unknown> = {}
    for (const [key, schema] of Object.entries(shape)) {
      result[key] = accessor([key], Option.some(schema.ast))
    }
    return result
  })() as {`,
  ),
]
