/**
 * Mutations for the third footprint soundness pass fixes (2026-12-06, H1-H4).
 * `pnpm mutate packages/metakit/test/soundness-footprints3.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-footprints3.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  // H1: machineEachFold.ts & footprint.ts (writeChecks packed into rows.value)
  edit(
    'H1: packEachPatch skips packing writeCheckReadNodes into rows.value',
    '../src/machineEachFold.ts',
    'packedNodes.push(...writeCheckReadNodes(writeChecks, rowAst, binder))',
    'void writeCheckReadNodes',
  ),
  edit(
    'H1: writeCheckReadNodes drops uncertainAncestorPrefixes',
    '../src/machineEachFold.ts',
    '    for (const prefix of uncertainAncestorPrefixes(rowAst, check.target)) {\n      add(prefix)\n    }',
    '    void uncertainAncestorPrefixes',
  ),
  edit(
    'H1: writeCheckReadNodes omits bound binder on packed check Path nodes',
    '../src/machineEachFold.ts',
    'nodes.push(Node.Path({ segments, ast: Option.none(), bound: binder }))',
    'nodes.push(Node.Path({ segments, ast: Option.none() }))',
  ),

  // H2: compileNode.ts & loweredRows.ts (Rec.make KeyedHoldKey lowering)
  edit(
    'H2: lowerRecordValues skips keyedHoldOfSpec check on Rec.make',
    '../src/compileNode.ts',
    'const keyed = entry === undefined ? undefined : keyedHoldOfSpec(entry)',
    'const keyed = undefined',
  ),
  edit(
    'H2: lowerRecordValues stops refusing structured keyed Rec.make fields',
    '../src/compileNode.ts',
    "      if (keyed.structured) {\n        return refuse(scope, 'rec.make with a structured keyed list field')\n      }",
    '      if (false) {}',
  ),
  edit(
    'H2: lowerRecordValues stops refusing Option-keyed Rec.make fields',
    '../src/compileNode.ts',
    '      if (keyedByOptionField(argAsts, keyed.field) || litHasOptionKey(arg, keyed.field)) {\n        return refuse(scope, `rec.make with a keyed list keyed by an Option field "${keyed.field}"`)\n      }',
    '      if (false) {}',
  ),
  edit(
    'H2: Lowered.hold skips re-keying a KeyedTable keyed by a different field',
    '../src/loweredRows.ts',
    '      return Array.isArray(value)\n        ? buildKeyed(plan.field, value)\n        : isTable(value) && value.keyField !== plan.field\n          ? buildKeyed(plan.field, value.toArray())\n          : value',
    '      return Array.isArray(value) ? buildKeyed(plan.field, value) : value',
  ),

  // H3: transitionObserveSchema.ts, transitionObserveReplay.ts, loweredObserved.ts (Set rebuild on new/renamed rows)
  edit(
    'H3: rebuildHeldListRows skips absent post-step keys in interpreter applyObserved',
    '../src/transitionObserveSchema.ts',
    '    } else if (prior.size > 0) {',
    '    } else if (false) {',
  ),
  edit(
    'H3: rebuildHeldListRows skips heldTemplatesOf fallback for appended/variant rows',
    '../src/transitionObserveSchema.ts',
    '      templates ??= heldTemplatesOf(prior)\n      for (const template of templates) {\n        current = rebuildHeld(template, current)\n      }',
    '      void templates',
  ),
  edit(
    'H3: rebuildHeldRowFromList skips list template fallback on standalone keyed-insert',
    '../src/transitionObserveSchema.ts',
    '  if (priorRow === undefined && isHeldList(list) && list.size > 0) {',
    '  if (false) {',
  ),
  edit(
    'H3: rebuildTableRows skips absent post-step keys in loweredObserved',
    '../src/loweredObserved.ts',
    '    } else if (prior.size > 0) {',
    '    } else if (false) {',
  ),
  edit(
    'H3: rebuildTableRows skips tableTemplatesOf fallback for appended/variant rows',
    '../src/loweredObserved.ts',
    '      templates ??= tableTemplatesOf(prior)\n      for (const template of templates) {\n        current = rebuildExisting(template, current)\n      }',
    '      void templates',
  ),
  edit(
    'H3: rebuildRowFromTable skips list template fallback on standalone keyed-insert',
    '../src/loweredObserved.ts',
    '  if (priorRow === undefined && isTable(list) && list.size > 0) {',
    '  if (false) {',
  ),

  // H4: transitionWrites.ts (steady checks nested keyed fields and outer key renames)
  edit(
    'H4: steady skips fieldWriteSteady check on patch fields',
    '../src/transitionWrites.ts',
    '      set.every(([field, body]) => fieldWriteSteady(write, field, body))',
    '      true',
  ),
  edit(
    'H4: fieldWriteSteady ignores nested Keyed holds on target row field',
    '../src/transitionWrites.ts',
    '  if (Option.isNone(compiled) || !containsKeyed(compiled.value.plan)) return true',
    '  return true',
  ),
  edit(
    'H4: fieldWriteSteady trusts any Path into a keyed row field without matching keyField',
    '../src/transitionWrites.ts',
    'decl !== undefined && decl.field === direct.field && decl.structured === direct.structuredRef',
    'decl !== undefined',
  ),
  edit(
    'H4: steady allows outer keyed list key rename beside removeWhere',
    '../src/transitionWrites.ts',
    '      if (declared !== undefined && changesKey(node, declared)) return false',
    '      void declared',
  ),
]
