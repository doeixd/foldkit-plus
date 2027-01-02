/**
 * Mutation specification for Highs H1–H6 and H9–H15 of the third fresh
 * soundness pass over the expression core
 * (`docs/design/metakit/probes/soundness-expr3-2026-12-06.md`).
 *
 * Run in one command:
 *   pnpm mutate packages/metakit/test/soundness-expr3.mutations.ts
 */
const tests = ['packages/metakit/test/soundness-expr3.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  // H1: Option total canonical order & recursive equality in nodeOrder.ts
  mutation(
    'H1: an Option that holds a value has no order',
    'nodeOrder.ts',
    `  if (option?.read === 'some') return { place: 7, held: [option.held] }`,
    `  if (option?.read === 'some') return UNORDERED`,
  ),
  mutation(
    'H1: two Options are ordered without what they hold',
    'nodeOrder.ts',
    `  if (isArray(x.held) && isArray(y.held)) {
    for (let at = 0; at < min(x.held.length, y.held.length); at++) {`,
    `  if (isArray(x.held) && isArray(y.held)) {
    if (x.place === 7) return by(x.held.length, y.held.length)
    for (let at = 0; at < min(x.held.length, y.held.length); at++) {`,
  ),
  mutation(
    'H1: two values with no order are taken for one',
    'nodeOrder.ts',
    '  return NaN\n}',
    '  return 0\n}',
  ),

  // H3: Rec.* routes through HoldPlan (including multi-member unions)
  mutation(
    'H3: writeHoldsOf drops Set element recursion in HoldPlan.Set',
    'writeHoldsOf.ts',
    'element: planAt(set.value.element, nextAncestors),',
    'element: Option.none(),',
  ),

  // H4: Arr.with, arr.append, patchFold, and Path.set route through HoldPlan
  mutation(
    'H4: patchFold writeFields skips Schema-driven fieldPlan',
    'ops/folds.ts',
    `    const fieldPlan = Option.flatMap(rowAst, ast => patchPlanOf(ast, [field]))`,
    `    const fieldPlan = Option.none<never>()`,
  ),
  mutation(
    "H4: Path.set skips the Schema's writer plan",
    'path.ts',
    `    const held = Option.isSome(plan)`,
    `    const held = false`,
  ),

  // H6: isWhole and elementAsts treat Unknown, Any, and ObjectKeyword as not whole
  mutation(
    'H6: elementAsts ignores isOpaqueMember in unions',
    'ops/heldWhole.ts',
    `  if (members.some(isOpaqueMember)) return () => Option.none()`,
    `  if (false && members.some(isOpaqueMember)) return () => Option.none()`,
  ),
  mutation(
    'H6: isWhole ignores isOpaqueMember in struct unions',
    'ops/heldWhole.ts',
    `  if (members.some(isOpaqueMember)) return false`,
    `  if (false && members.some(isOpaqueMember)) return false`,
  ),

  // H9: Arr.sum checks every intermediate partial sum
  mutation(
    'H9: sumFold checks unsafe-integer only after the loop instead of per intermediate',
    'ops/folds.ts',
    `  let sum = 0
  for (const value of values) {
    sum += value
    if (!Number.isFinite(sum)) {
      return new Node.Refusal({
        reason: 'non-finite',
        at: at(rows),
        detail: 'the total is not finite',
      })
    }
    if (Number.isInteger(sum) && !Number.isSafeInteger(sum)) {
      return new Node.Refusal({
        reason: 'unsafe-integer',
        at: at(rows),
        detail: 'the total is past ±(2^53−1)',
      })
    }
  }`,
    `  const sum = values.reduce((acc, value) => acc + value, 0)
  if (Number.isInteger(sum) && !Number.isSafeInteger(sum)) {
    return new Node.Refusal({
      reason: 'unsafe-integer',
      at: at(rows),
      detail: 'the total is past ±(2^53−1)',
    })
  }`,
  ),

  // H10: -0 normalization in extreme (min/max) and Opaque (eval & residualize)
  mutation(
    'H10: extreme returns -0 without normalizing to 0',
    'ops/folds.ts',
    `    return best === 0 ? 0 : best`,
    `    return best`,
  ),
  mutation(
    'H10: a reader takes the answer of an Opaque as it is given',
    'node.ts',
    "toLogicalValue(run(held, foreign, evaluate), 'opaque', { originals })",
    'run(held, foreign, evaluate) ?? null',
  ),

  // H11: elementsOf unwraps Option.none() before null check
  {
    ...mutation(
      'H11: elementsOf checks source === null before openedInTerm(source)',
      'ops/rows.ts',
      `  const unwrapped = openedInTerm(source)
  if (unwrapped === null || unwrapped === undefined) return Elements.Value({ value: null })`,
      `  if (source === null || source === undefined) return Elements.Value({ value: null })
  const unwrapped = openedInTerm(source)`,
    ),
    survives:
      'a source is read before it is folded, and that read has opened its Option already: with no opening here at all, 578 tests of folds stay green',
  },

  // H12: arr.move selectorReader unwraps Option and screens non-number toIndex before null
  mutation(
    'H12: arr.move skips screening non-number toIndex before null list',
    'ops/arrOps.ts',
    `    if (toIndex !== null && toIndex !== undefined) {
      if (typeof toIndex !== 'number') {
        return Node.illTyped('arr.move', 'an integer index', toIndex)
      }`,
    `    if (typeof toIndex === 'number') {`,
  ),
  mutation(
    'H12: arr.move selectorReader skips readHeld',
    'ops/arrOps.ts',
    'selectorReader(selector, readHeld)',
    'selectorReader(selector)',
  ),

  // H13: applyForeign firstNonFinite traverses Set and HeldList
  mutation(
    'H13: firstNonFinite skips Set and HeldList',
    'ops/foreignCall.ts',
    '  const items = isHeldList(value) ? value.toArray() : value\n',
    '  const items = value instanceof Set || isHeldList(value) ? undefined : value\n',
  ),

  // H14: eq.in screens needle before checking isList(haystack)
  mutation(
    'H14: eq.in checks isList(haystack) before screening needle',
    'ops/eq.ts',
    `    const badNeedle = Node.refusedForEquality('eq.in', needle)
    if (badNeedle !== undefined) return badNeedle
    if (!isList(haystack)) return Node.illTyped('eq.in', 'an array of candidates', haystack)`,
    `    if (!isList(haystack)) return Node.illTyped('eq.in', 'an array of candidates', haystack)
    const badNeedle = Node.refusedForEquality('eq.in', needle)
    if (badNeedle !== undefined) return badNeedle`,
  ),

  // H15: Ord.order orderKindOf unwraps SchemaAST.Suspend
  mutation(
    'H15: orderKindOf skips SchemaAST.isSuspend unwrap',
    'ops/traits.ts',
    `  if (SchemaAST.isSuspend(ast)) {
    if (seen.has(ast)) {
      throw new Error('[metakit] Ord.order: cyclic Suspend schemas are not supported.')
    }
    const next = new Set(seen)
    next.add(ast)
    return orderKindOf(ast.thunk(), next)
  }`,
    `  if (false && SchemaAST.isSuspend(ast)) {
    return orderKindOf(ast.thunk(), seen)
  }`,
  ),
]
