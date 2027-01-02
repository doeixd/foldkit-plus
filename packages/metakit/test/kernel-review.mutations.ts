/**
 * Mutations verifying that `residualize-review.test.ts` and `judge-review.test.ts`
 * catch regressions of every fix from the 2026-12-06 residualize & judge reader reviews:
 *   `pnpm mutate packages/metakit/test/kernel-review.mutations.ts`
 */
const residualizeTests = ['packages/metakit/test/residualize-review.test.ts']
const judgeTests = ['packages/metakit/test/judge-review.test.ts']
const bothTests = [...residualizeTests, ...judgeTests]

const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file: `../src/${file}`, find, replace }], tests })

export default [
  // Cause 1: holdsNoNulText inspects Struct fields and index signatures (R-H2, J-H1)
  edit(
    'holdsNoNulText accepts a record, whose undeclared keys it cannot see (#788)',
    'ops/kind.ts',
    `        SchemaAST.isBoolean(member) ||
        (SchemaAST.isArrays(member) &&
          member.elements.every(element => holdsNoNulText(element, seen)) &&`,
    `        SchemaAST.isBoolean(member) ||
        SchemaAST.isObjects(member) ||
        (SchemaAST.isArrays(member) &&
          member.elements.every(element => holdsNoNulText(element, seen)) &&`,
    bothTests,
  ),
  // Cause 2: admitted inspects plain objects and Option.some for non-finite numbers (R-H3, J-H2)
  edit(
    'admitted skips plain objects for non-finite numbers',
    'ops/admitted.ts',
    `  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (!admittedInner(value[key], seen)) return false
    }
    return true
  }`,
    '  if (isPlainObject(value)) return !Node.holdsNul([value])',
    bothTests,
  ),
  edit(
    'admitted skips Option.some for non-finite numbers',
    'ops/admitted.ts',
    '  const unwrapped = openedInTerm(value)\n  if (unwrapped !== value) return admittedInner(unwrapped, seen)',
    '',
    bothTests,
  ),
  // Cause 3: holdsRead returns false for Related (R-H7, J-H8)
  edit(
    'holdsRead returns true unconditionally for Related',
    'ops/kind.ts',
    '    Related: () => false,',
    '    Related: () => true,',
    bothTests,
  ),
  // Cause 4: isWhole inspects Option, HeldList, Set, sparse arrays; relatedWhole requires whole:true; lookupPartial handles HeldList (R-H4, R-H5, R-H13, R-M1, J-H3, J-H4, J-H6, J-H7, J-L3)
  edit(
    'isWhole skips unwrapping Option.some',
    'ops/heldWhole.ts',
    '    const unwrapped = option === undefined ? openedInTerm(value) : option.held\n    if (!Object.is(unwrapped, value)) return isWhole(unwrapped, ast, open, reads)',
    '',
    bothTests,
  ),
  edit(
    'isWhole treats HeldList (Keyed) as always whole',
    'ops/heldWhole.ts',
    '  if (rows !== undefined) return listWhole(rows, ast, open, reads)',
    '  if (rows !== undefined) return true',
    bothTests,
  ),
  edit(
    'isWhole treats Set as always whole',
    'ops/heldWhole.ts',
    '    if (value instanceof Set) {\n      const elementAt = elementAsts(ast)\n      for (const element of value) {\n        if (!isWhole(element, elementAt(0), open, reads)) return false\n      }\n      return true\n    }',
    '    if (value instanceof Set) return true',
    bothTests,
  ),
  edit(
    'listWhole skips sparse array holes',
    'ops/heldWhole.ts',
    `    if (read === 'bad' || !read.present || !isWhole(read.value, elementAt(index), open, reads))
      return false`,
    `    if (read !== 'bad' && read.present && !isWhole(read.value, elementAt(index), open, reads))
      return false`,
    bothTests,
  ),
  edit(
    'relatedWhole accepts whole: false',
    'ops/heldWhole.ts',
    '      wholeRead.value !== true ||',
    "      typeof wholeRead.value !== 'boolean' ||",
    bothTests,
  ),
  edit(
    'lookupPartial omits HeldList segment handling',
    'ops/partial.ts',
    '    if (isTable(current)) {\n      // The index of a row among the known rows of a longer list is not its index.\n      if (isPart(current)) return Option.none()\n      const row = rowAtSegment(current, segment)\n      if (Option.isNone(row)) return Option.some(null)\n      current = observed(row.value)\n      if (Node.isRefusal(current)) return Option.some(current)\n      continue\n    }',
    '',
    bothTests,
  ),
  // Cause 5: whole lists become row literals. Partial sources remain open (R-H1, R-H6, J-H6).
  edit(
    'an append silently drops a repeated key on fallback',
    'loweredTable.ts',
    'appended(reader.rows(list))',
    'reader.rows(list)',
    residualizeTests,
  ),
  edit(
    'a residual retains the index of a whole list',
    'ops/residualize.ts',
    'const value = unheld(made.value, reads)',
    'const value = made.value',
    residualizeTests,
  ),
  edit(
    'a settled value retains the index of a whole list',
    'ops/judge.ts',
    'return isLeftover(answer) ? answer : unheld(answer, walk)',
    'return answer',
    residualizeTests,
  ),
  edit(
    'a settled projection reads a caller descriptor again',
    'ops/judge.ts',
    'unheld(answer, walk)',
    'unheld(answer)',
    ['packages/metakit/test/soundness-can-review.test.ts'],
  ),
  edit(
    'list projection copies a definition as data',
    'unheld.ts',
    'if (madeAs(part) !== undefined) return part',
    '',
    residualizeTests,
  ),
  edit(
    'a nested whole list stays indexed inside an Option',
    'unheld.ts',
    'const next = visit(held.held)',
    'const next = held.held',
    residualizeTests,
  ),
  edit(
    'a nested whole list stays indexed inside a Set',
    'unheld.ts',
    'const next = visit(items[at])',
    'const next = items[at]',
    residualizeTests,
  ),
  edit(
    'partialRows folds non-atomic Related rows on find/keep/patch',
    'ops/partialRows.ts',
    '    if (fromRelatedLookup && emitsRows && !isAtomic(combined)) return kept()',
    '',
    residualizeTests,
  ),
  // Cause 6: Opaque undefined normalization, untaken-branch guard, judge eq.in/among, Expr.show(Lit(undefined)) (R-H8, R-L2, J-M1)
  edit(
    'residualize Opaque leaves undefined unnormalized',
    'ops/residualize.ts',
    '          const value = runOpaque(opaque, env, foreign, reads)',
    '          const value = undefined',
    residualizeTests,
  ),
  edit(
    'coalesceOp.partial accepts undefined as a known non-null value',
    'ops/optOps.ts',
    '            first => first !== undefined,',
    '            () => true,',
    residualizeTests,
  ),
  edit(
    'residualize executes Opaque inside unresolved If/Match branches',
    'ops/residualize.ts',
    '          !inBranch &&\n          opaque.gives',
    '          opaque.gives',
    residualizeTests,
  ),
  edit(
    'judge executes Opaque inside unresolved If/Match branches',
    'ops/judge.ts',
    '          !inBranch &&\n          opaque.gives',
    '          opaque.gives',
    judgeTests,
  ),
  edit(
    'judge openCall drops eq.in/eq.among unrefused alignment with residualize',
    'ops/leftover.ts',
    `      (((op.id === 'eq.in' || op.id === 'eq.among') &&
        !isLeftover(args[1]) &&
        Array.isArray(args[1])) ||`,
    '      (false ||',
    judgeTests,
  ),
  edit(
    'Expr.show returns undefined for Lit(undefined)',
    'exprShow.ts',
    "          : value === undefined\n            ? 'null'\n            : JSON.stringify(value),",
    '          : JSON.stringify(value),',
    residualizeTests,
  ),
  // Cause 7: lawsSchema optionalKey, argsWithinSchemas own-null, rewriteForeign identity/idempotent result screen (R-H9, R-H10, R-H11, J-H5)
  edit(
    'lawsSchema ignores optionalKey absence',
    'ops/lawsSchema.ts',
    '  if (!allowNull && mayHold(source).noValue) return false',
    '  const { null: nullable, undefined: undefinable, none } = mayHold(source).heldForms\n  if (!allowNull && (nullable || undefinable || none)) return false',
    residualizeTests,
  ),
  edit(
    'argsWithinSchemas passes allowNull=true for nulls:own',
    'ops/lawsForeign.ts',
    "  args.every((arg, i) => operandWithinSchema(view, op, arg, i, op.nulls === 'strict'))",
    '  args.every((arg, i) => operandWithinSchema(view, op, arg, i, true))',
    residualizeTests,
  ),
  edit(
    'rewriteForeign omits admitsNoRefusable check on returned operand',
    'ops/lawsForeign.ts',
    '          admitsNoRefusable(source) &&\n          astWithin(\n            source,\n            op.result!.ast,\n            value => Result.isSuccess(validate(op.checkResult!, value)),\n            strict,\n          ),',
    '          astWithin(\n            source,\n            op.result!.ast,\n            value => Result.isSuccess(validate(op.checkResult!, value)),\n            strict,\n          ),',
    bothTests,
  ),
  edit(
    'rewriteForeign omits result Schema check on returned operand',
    'ops/lawsForeign.ts',
    '          admitsNoRefusable(source) &&\n          astWithin(\n            source,\n            op.result!.ast,\n            value => Result.isSuccess(validate(op.checkResult!, value)),\n            strict,\n          ),',
    '          admitsNoRefusable(source),',
    residualizeTests,
  ),
  // Cause 8: Sets.of vs raw Path.of distinction (R-H12)
  // R-L1: Interpreter.layer forwards rewritePolicy
  edit(
    'memoryBackendOf drops rewritePolicy from readerOptions',
    'interpreterBackend.ts',
    '  const reading: Expr.ReaderOptions = { foreign, rewritePolicy }',
    '  const reading: Expr.ReaderOptions = { foreign }',
    residualizeTests,
  ),
]
