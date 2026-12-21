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
    'H1: canonicalRank omits Option.isOption branch',
    'nodeOrder.ts',
    `  if (Option.isOption(value)) return 7
  return 8`,
    `  return 8`,
  ),
  mutation(
    'H1: compareValues skips Option payload comparison',
    'nodeOrder.ts',
    `  if (Option.isOption(a) && Option.isOption(b)) {
    if (Option.isNone(a)) return Option.isNone(b) ? 0 : -1
    if (Option.isNone(b)) return 1
    return compareValues(a.value, b.value, { left: a, right: b, parent })
  }`,
    `  if (Option.isOption(a) && Option.isOption(b)) return 0`,
  ),
  mutation(
    'H1: sameCanonical collapses distinct rank-8 leaves inside plain objects',
    'nodeOrder.ts',
    `  if (rank === 8) return Object.is(a, b)`,
    `  if (rank === 8) return true`,
  ),

  // H2: Rec.* preserves Schema.optional(Schema.Option(T)) via absenceOf(type).isOption
  mutation(
    'H2: fieldSpec ignores optional(Option) by using optionInner instead of absence.isOption',
    'ops/recSchema.ts',
    `  const option = absence.isOption`,
    `  const option = Option.isSome(Path.optionInner(type))`,
  ),

  // H3: Rec.* routes through HoldPlan (including multi-member unions)
  mutation(
    'H3: makeOp skips FieldHoldMeta execution',
    'ops/rec.ts',
    `      const meta = readFieldHold(spec)
      if (meta !== undefined) {
        value = meta.hold(value)
        if (Node.isRefusal(value)) return value
        entries.push([name, value])
      } else {`,
    `      const meta = readFieldHold(spec)
      if (false && meta !== undefined) {
        value = meta.hold(value)
        if (Node.isRefusal(value)) return value
        entries.push([name, value])
      } else {`,
  ),
  mutation(
    'H3: writeHoldsOf drops Set element recursion in HoldPlan.Set',
    'writeHoldsOf.ts',
    `      listLikeMembers.push(
        HoldPlan.Set({
          hold: set.value.hold,
          element: planAt(set.value.element, nextAncestors),
        }),
      )`,
    `      listLikeMembers.push(
        HoldPlan.Set({
          hold: set.value.hold,
          element: Option.none(),
        }),
      )`,
  ),

  // H4: Arr.with, arr.append, patchFold, and Path.set route through HoldPlan
  mutation(
    "H4: arr.with skips its element's hold plan",
    'ops/arrIndex.ts',
    '    const plan = writePlanOf(element.value, [])',
    '    const plan = Option.none()',
  ),
  mutation(
    'H4: arr.append skips compileNodeElementHold',
    'ops/arrOps.ts',
    `  if (nodes !== undefined && nodes.length > 0) {
    const elementHold = compileNodeElementHold(nodes[0]!)`,
    `  if (false && nodes !== undefined && nodes.length > 0) {
    const elementHold = compileNodeElementHold(nodes[0]!)`,
  ),
  mutation(
    'H4: patchFold writeFields skips Schema-driven fieldPlan',
    'ops/folds.ts',
    `    const fieldPlan = Option.flatMap(rowAst, ast => compileHoldPlan(ast, [field]))`,
    `    const fieldPlan = Option.none<never>()`,
  ),
  mutation(
    "H4: Path.set skips the Schema's writer plan",
    'path.ts',
    `    const held = Option.isSome(plan)`,
    `    const held = false`,
  ),

  // H5: rec.make hold metadata in Node.key, Equal.equals, Artifact.fingerprint, and codec
  mutation(
    'H5: litKey ignores FieldHoldDescriptor on rec.make field spec',
    'nodeKey.ts',
    `    const desc = readFieldHoldDescriptor(value)
    return desc === undefined ? body : \`\${body}#hold:\${litKey(desc)}\``,
    `    return body`,
  ),
  mutation(
    'H5: copyLiteral drops FieldHoldDescriptor on wire encode/fingerprint',
    'artifactWire.ts',
    `      const desc = readFieldHoldDescriptor(value)
      const items = yield* Effect.forEach(value, item => copyLiteral(item, depth + 1, budget))
      if (desc === undefined) return items`,
    `      const desc = undefined
      const items = yield* Effect.forEach(value, item => copyLiteral(item, depth + 1, budget))
      if (desc === undefined) return items`,
  ),
  mutation(
    'H5: artifactDecode skips restoring rec.make hold descriptors',
    'artifactDecode.ts',
    `            if (
              !Node.isForeign(resolvedOp) &&
              resolvedOp.id === 'rec.make' &&
              rebuiltArgs.length > 0
            ) {`,
    `            if (
              false &&
              !Node.isForeign(resolvedOp) &&
              resolvedOp.id === 'rec.make' &&
              rebuiltArgs.length > 0
            ) {`,
  ),

  // H6: isWhole and elementAsts treat Unknown, Any, and ObjectKeyword as not whole
  mutation(
    'H6: elementAsts ignores isOpaqueMember in unions',
    'ops/partial.ts',
    `  if (members.some(isOpaqueMember)) return () => Option.none()`,
    `  if (false && members.some(isOpaqueMember)) return () => Option.none()`,
  ),
  mutation(
    'H6: isWhole ignores isOpaqueMember in struct unions',
    'ops/partial.ts',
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
    'H10: evalNode Opaque skips normalizeRead',
    'ops/eval.ts',
    `      toLogicalValue(
        run(opaqueEnv !== undefined ? opaqueEnv(env, reads) : env, foreign, (body, at) =>
          evalRead(body, at, foreign, reads, opaqueEnv),
        ),
        'opaque',
        { allowAbsent: true },
      ),`,
    `      run(opaqueEnv !== undefined ? opaqueEnv(env, reads) : env, foreign, (body, at) =>
        evalRead(body, at, foreign, reads, opaqueEnv),
      ) ?? null,`,
  ),
  mutation(
    'H10: residualizeNode Opaque skips normalizeRead',
    'ops/residualize.ts',
    `          return Node.Lit({ value: value === undefined ? null : normalizeRead(value) })`,
    `          return Node.Lit({ value: value === undefined ? null : value })`,
  ),

  // H11: elementsOf unwraps Option.none() before null check
  mutation(
    'H11: elementsOf checks source === null before readable(source)',
    'ops/rows.ts',
    `  const unwrapped = readable(source)
  if (unwrapped === null || unwrapped === undefined) return Elements.Value({ value: null })`,
    `  if (source === null || source === undefined) return Elements.Value({ value: null })
  const unwrapped = readable(source)`,
  ),

  // H12: arr.move readShape unwraps Option and screens non-number toIndex before null
  mutation(
    'H12: arr.move readShape skips readHeld',
    'ops/arrOps.ts',
    `  const get = (k: string) => (Object.hasOwn(item, k) ? readHeld(Reflect.get(item, k)) : null)`,
    `  const get = (k: string) => (Object.hasOwn(item, k) ? Reflect.get(item, k) : undefined)`,
  ),
  mutation(
    'H12: arr.move skips screening non-number toIndex before null list',
    'ops/arrOps.ts',
    `    if (toIndex !== null && toIndex !== undefined) {
      if (typeof toIndex !== 'number') {
        return Node.illTyped('arr.move', 'an integer index', toIndex)
      }`,
    `    if (typeof toIndex === 'number') {`,
  ),

  // H13: applyForeign firstNonFinite traverses Set and HeldList
  mutation(
    'H13: firstNonFinite skips Set and HeldList',
    'ops/foreignCall.ts',
    `  const items = isHeldList(value) ? value.toArray() : value
  if (items instanceof Set || Array.isArray(items)) {`,
    `  const items = value
  if (Array.isArray(items)) {`,
  ),

  // H14: eq.in screens needle before checking Array.isArray(haystack)
  mutation(
    'H14: eq.in checks Array.isArray(haystack) before screening needle',
    'ops/eq.ts',
    `    const badNeedle = Node.refusedForEquality('eq.in', needle)
    if (badNeedle !== undefined) return badNeedle
    if (!Array.isArray(haystack)) return Node.illTyped('eq.in', 'an array of candidates', haystack)`,
    `    if (!Array.isArray(haystack)) return Node.illTyped('eq.in', 'an array of candidates', haystack)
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
