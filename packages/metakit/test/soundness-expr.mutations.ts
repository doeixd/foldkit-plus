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
    '  if (unwrapped instanceof Set) return canonicalSetFrom(unwrapped)',
    '  if (unwrapped instanceof Set) return Array.from(unwrapped)',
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
    `    Set: ({ hold: setHold, element }) => applySetPlan(value, setHold, element, previous, state),`,
    `    Set: () => value,`,
  ),
  mutation(
    'H6: rec.make drops Keyed rebuilding for Arr.keyed fields',
    'writeHolds.ts',
    `  const built = keyed(held.rows)`,
    `  const built = held.rows`,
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
    `    const fieldPlan = Option.flatMap(rowAst, ast => compileHoldPlan(ast, [field]))
    let stored: unknown
    if (Option.isSome(fieldPlan)) {
      const kept = fieldPlan.value.writeHolds.hold(value, held, element, !owned)
      if (Node.isRefusal(kept)) return kept
      if (owned && Object.is(held, kept)) continue
      if (!owned && kept === null) continue
      stored = kept
    } else {
      const inner = readable(held)
      if (Object.is(inner, value)) continue
      const kept =
        isHeldList(inner) && Array.isArray(value)
          ? inner.rebuild(value)`,
    `    let stored: unknown
    {
      const inner = readable(held)
      if (Object.is(inner, value)) continue
      const kept =
        isHeldList(held) && Array.isArray(value)
          ? held.rebuild(value)`,
  ),
  mutation(
    'H7: writeFields drops Set rebuilding',
    'ops/folds.ts',
    `    const fieldPlan = Option.flatMap(rowAst, ast => compileHoldPlan(ast, [field]))
    let stored: unknown
    if (Option.isSome(fieldPlan)) {
      const kept = fieldPlan.value.writeHolds.hold(value, held, element, !owned)
      if (Node.isRefusal(kept)) return kept
      if (owned && Object.is(held, kept)) continue
      if (!owned && kept === null) continue
      stored = kept
    } else {
      const inner = readable(held)
      if (Object.is(inner, value)) continue
      const kept =
        isHeldList(inner) && Array.isArray(value)
          ? inner.rebuild(value)
          : inner instanceof Set && Array.isArray(value)
            ? new Set(value)
            : value`,
    `    let stored: unknown
    {
      const inner = readable(held)
      if (Object.is(inner, value)) continue
      const kept =
        isHeldList(inner) && Array.isArray(value)
          ? inner.rebuild(value)
          : value`,
  ),
  mutation(
    'H7: writeFields assigns next[field] instead of Object.defineProperty',
    'ops/folds.ts',
    `    Object.defineProperty(next, field, {
      value: stored,
      enumerable: true,
      writable: true,
      configurable: true,
    })`,
    `    next[field] = stored`,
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
    'pathStore.ts',
    `  return Option.some(logical ? readHeld(current) : current)`,
    `  return Option.some(logical && Option.isOption(current) ? readable(current) : current)`,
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
