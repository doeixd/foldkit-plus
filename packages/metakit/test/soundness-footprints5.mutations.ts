/**
 * Soundness fixes for H1–H5 of the fifth footprint soundness pass, broken in turn:
 * `pnpm mutate packages/metakit/test/soundness-footprints5.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-footprints5.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  // H1: observed replay follows the plan, never guesses over a plan-hydrated value
  edit(
    'H1: Machine.applyObserved runs rebuildHeld over plan-hydrated path/membership writes',
    '../src/transitionObserveReplay.ts',
    'const nextValue = hasPlan ? held : rebuildHeld(prior, held)',
    'const nextValue = rebuildHeld(prior, held)',
  ),
  edit(
    'H1: Machine.applyObserved runs rebuildHeld over plan-hydrated keyed-field writes',
    '../src/transitionObserveReplay.ts',
    'const revived = hasPlan ? held : rebuildHeld(prior, held)',
    'const revived = rebuildHeld(prior, held)',
  ),
  edit(
    'H1: LoweredObserved.applyObserved runs rebuildExisting over plan-hydrated path/membership writes',
    '../src/loweredObserved.ts',
    'const nextValue = hasPlan ? held : rebuildExisting(prior, held)',
    'const nextValue = rebuildExisting(prior, held)',
  ),
  edit(
    'H1: LoweredObserved.applyObserved runs rebuildExisting over plan-hydrated keyed-field writes',
    '../src/loweredObserved.ts',
    'const finalValue = hasPlan ? held : rebuildExisting(prior, held)',
    'const finalValue = rebuildExisting(prior, held)',
  ),
  edit(
    'H1: HoldPlan / observedPlanOf ignores plain array siblings in untagged unions with Sets.of',
    '../src/writeHoldsOf.ts',
    '  if (arrayMemberCount === listLikeMembers.length) {',
    '  if (true) {',
  ),
  edit(
    'H1: rebuildHeld broadcasts Set template across heterogeneous array',
    '../src/transitionObserveSchema.ts',
    'if (template instanceof Set) return prior.every(item => item instanceof Set)',
    'if (template instanceof Set) return true',
  ),
  edit(
    'H1: rebuildExisting broadcasts Set template across heterogeneous array',
    '../src/loweredObserved.ts',
    'if (template instanceof Set) return prior.every(item => item instanceof Set)',
    'if (template instanceof Set) return true',
  ),

  // H2: Pairs.idempotent checks unscreened paths and substituted post-write selection
  edit(
    'H2: steady exempts unscreened Path written into a selection-read field',
    '../src/transitionWrites.ts',
    "(!touches(read, [field]) && Node.$is('Path')(body)) || Facts.cannotRefuse(body)",
    "Node.$is('Path')(body) || Facts.cannotRefuse(body)",
  ),
  edit(
    'H2: steady skips postTestSteady substitution check for wider values in selection',
    '../src/transitionWrites.ts',
    '        postTestSteady(test, binder, set)),',
    '        true),',
  ),

  // H3: unified keyedSourceOf across Tuple, Array, Record, Option, nested rows
  edit(
    'H3: keyedSourceOf skips sourceAsts lookup on Path (breaks Record/Array keyed lists)',
    '../src/compileRows.ts',
    'const fromAst = keyedFromAsts(refuser(scope, path), sourceAsts(scope, path))',
    'const fromAst: KeyedSource = NONE_KEYED',
  ),
  {
    ...edit(
      'H3: refuseInsideKeyed skips indexSignatures on Record',
      '../src/passes/heldAsts.ts',
      'current = stepAst(refuse, current, segment)',
      'current = stepAst(refuse, current.filter(ast => !SchemaAST.isObjects(ast) || ast.indexSignatures.length === 0), segment)',
    ),
    tests: [...tests, 'packages/metakit/test/compiled-places.test.ts'],
  },
  edit(
    'H3: generic operator lowers keyed list inside Record instead of refusing',
    '../src/compileNode.ts',
    "if (args.some(arg => keyedSourceOf(scope, arg).kind !== 'none'))",
    'if (false)',
  ),

  // H4: unified in-process executeModule & Compile.expr KeyedTable reads
  edit(
    'H4: executeModule skips runtime bindings for lowered modules',
    '../src/compileJs.ts',
    'for (const imp of module.imports) root.values[imp] = runtimeBindings[imp]',
    '',
  ),
  {
    ...edit(
      'H4: sourceAsts drops path.ast fallback needed by Compile.expr',
      '../src/compileRows.ts',
      'return found.length > 0 ? found : ofPath(path)',
      'return found',
    ),
    survives:
      "every path these tests read is anchored at a root Schema the Held fact walks, so no read here reaches the fallback to the path's own Schema",
  },

  // H5: structured setAt applies row HoldPlan and refuses declared sets
  edit(
    'H5: a rebuilt page table advertises the wrong selector',
    '../src/loweredSelector.ts',
    "kind: 'selector',\n    isRefusal,\n    selector,",
    "kind: 'selector',\n    isRefusal,\n    selector: { tuple: [] },",
  ),
  edit(
    'H5: a rebuilt page table cannot pin a structured row',
    '../src/loweredSelector.ts',
    'encode: canonicalKey,',
    'encode: () => undefined,',
  ),
  edit(
    'H5: compileNode structured arr.with skips rowHoldPlanOf',
    '../src/compileNode.ts',
    'const rowHold = writtenRowHoldPlanOf(scope, listAsts, call)\n      const holdArg',
    'const rowHold = undefined\n      const holdArg',
  ),
  edit(
    'H5: loweredStructured setAt ignores holdRow callback',
    '../src/loweredStructured.ts',
    'const nextRow = holdRow === undefined ? row : holdRow(row, listAt(list, at))',
    'const nextRow = row',
  ),
]
