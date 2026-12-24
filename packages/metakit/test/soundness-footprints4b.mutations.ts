/**
 * Mutations for H2 and H4 of the fourth footprint soundness pass (2026-12-06).
 * `pnpm mutate packages/metakit/test/soundness-footprints4b.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-footprints4b.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'a record with duplicate keys loses its optional fields and rows',
    '../src/loweredRows.ts',
    'reject => index.build(rows, reject),\n          () => rows,',
    'reject => index.build(rows, reject),\n          () => [],',
  ),
  // H2: passes/held.ts (HoldPlan-driven Option-keyed list refusal)
  edit(
    'H2: printableHoldPlan ignores planFieldIsOption on Keyed HoldPlan row',
    '../src/passes/held.ts',
    'if (\n        keyedByOptionField(refuse, asts, field) ||\n        Option.exists(row, r => planFieldIsOption(r, field))\n      ) {',
    'if (keyedByOptionField(refuse, asts, field)) {',
  ),

  // H2: compileRows.ts (structural sourceAsts walker)
  edit(
    'H2: sourceAsts drops If branches',
    '../src/compileRows.ts',
    'If: ({ then, otherwise }) => [...sourceAsts(scope, then), ...sourceAsts(scope, otherwise)],',
    'If: () => [],',
  ),
  edit(
    'H2: sourceAsts drops Match arms',
    '../src/compileRows.ts',
    `    Match: ({ cases, otherwise }) => [
      ...cases.flatMap(([, arm]) => sourceAsts(scope, arm)),
      ...Option.match(otherwise, {
        onNone: () => [],
        onSome: arm => sourceAsts(scope, arm),
      }),
    ],`,
    '    Match: () => [],',
  ),
  edit(
    'H2: sourceAsts drops null.coalesce',
    '../src/compileRows.ts',
    "if (op.id === 'null.coalesce') return args.flatMap(arg => sourceAsts(scope, arg))",
    "if (op.id === 'null.coalesce') return []",
  ),
  edit(
    'H2: sourceAsts drops arr.append/arr.move/arr.with',
    '../src/compileRows.ts',
    `      if (
        (op.id === 'arr.append' || op.id === 'arr.move' || op.id === 'arr.with') &&
        args.length > 0
      ) {
        return sourceAsts(scope, args[0]!)
      }`,
    '      if (false) {}',
  ),
  edit(
    'H2: sourceAsts drops Rows keep/patch',
    '../src/compileRows.ts',
    `      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return sourceAsts(scope, Node.rowsSource(rows.over))
      }`,
    `      if (rows.fold.id === 'keep' || rows.fold.id === 'patch') {
        return []
      }`,
  ),
  edit(
    'H2: sourceAsts drops Rows find value projection',
    '../src/compileRows.ts',
    `      if (rows.fold.id === 'find') {
        const rowAsts = listElementAsts(sourceAsts(scope, Node.rowsSource(rows.over)))`,
    `      if (rows.fold.id === 'find') {
        return []
        const rowAsts = listElementAsts(sourceAsts(scope, Node.rowsSource(rows.over)))`,
  ),

  // H2: compileNode.ts (recursive Option-key and Set checks on Rec.make)
  edit(
    'H2: lowerRecordValues skips nodeHasOptionKey on non-Path literal/constructed rows',
    '../src/compileNode.ts',
    `      holdMeta.field !== undefined &&
      (keyedByOptionField(refuser(scope, arg), argAsts, holdMeta.field) ||
        nodeHasOptionKey(scope, arg, holdMeta.field))`,
    `      holdMeta.field !== undefined && keyedByOptionField(refuser(scope, arg), argAsts, holdMeta.field)`,
  ),
  edit(
    'H2: nodeHasOptionKey skips rowNodeHasOptionField for arr.append element',
    '../src/compileNode.ts',
    'return rowNodeHasOptionField(scope, args[1]!, field)',
    'return false',
  ),

  // H4: transitionObserveSchema.ts (plain-array template rebuilding and Option revival)
  edit(
    'H4: rebuildHeld skips length-changing plain-array template rebuilding',
    '../src/transitionObserveSchema.ts',
    `      if (prior.length > 0) {
        const templates = heldTemplatesOfRows(prior)`,
    `      if (false) {
        const templates = heldTemplatesOfRows(prior)`,
  ),
  edit(
    'H4: rebuildHeld skips same-length tagged-variant template fallback',
    '../src/transitionObserveSchema.ts',
    `            templates ??= heldTemplatesOfRows(prior)
            for (const template of templates) {
              if (sameTagTemplate(template, rebuilt)) {
                rebuilt = rebuildHeld(template, rebuilt, depth + 1, ancestors)
              }
            }`,
    '          void templates',
  ),
  edit(
    'H4: reviveAgainst skips length-changing plain-array Option revival',
    '../src/transitionObserveSchema.ts',
    `      if (priorItems.length > 0) {
        const templates = templatesByKey(priorItems, optionShapeKey)`,
    `      if (false) {
        const templates = templatesByKey(priorItems, optionShapeKey)`,
  ),

  // H4: loweredObserved.ts (cold-page plain-array template rebuilding)
  edit(
    'H4: rebuildExisting skips length-changing plain-array template rebuilding',
    '../src/loweredObserved.ts',
    `    if (prior.length > 0) {
      const templates = tableTemplatesOfRows(prior)`,
    `    if (false) {
      const templates = tableTemplatesOfRows(prior)`,
  ),
  edit(
    'H4: rebuildExisting skips same-length tagged-variant template fallback',
    '../src/loweredObserved.ts',
    `          templates ??= tableTemplatesOfRows(prior)
          for (const template of templates) {
            if (sameTagTemplate(template, rebuilt)) rebuilt = rebuildExisting(template, rebuilt)
          }`,
    '          void templates',
  ),
]
