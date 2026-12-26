/**
 * Mutations for the fourth footprint soundness pass fixes (2026-12-06, H1 & H3).
 * `pnpm mutate packages/metakit/test/soundness-footprints4.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-footprints4.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  // H1: keyFields.ts, footprintWalk.ts & ops/reads.ts (Arr.with key-field reads and inner key-changing patches)
  edit(
    'H1: listProvenance skips emitKeyReads for arr.with',
    '../src/footprintWalk.ts',
    '        emitKeyReads(lists, out)',
    '        void emitKeyReads',
  ),
  edit(
    'H1: emitKeyReads skips whole-list fallback when keyFields is none',
    '../src/footprintWalk.ts',
    '    if (Option.isNone(keyFields)) {\n      out({ place, must: false })\n    }',
    '    if (false && Option.isNone(keyFields)) {\n      out({ place, must: false })\n    }',
  ),
  edit(
    'H1: keyFieldsOfAst drops union member key fields',
    '../src/keyFields.ts',
    '  if (SchemaAST.isUnion(current)) {',
    '  if (false && SchemaAST.isUnion(current)) {',
  ),
  edit(
    'H1: keyFieldsOfAst drops Option inner key fields',
    '../src/keyFields.ts',
    '  if (Option.isSome(inner)) return keyFieldsOfAst(inner.value, nextSeen)',
    '  if (false && Option.isSome(inner)) return keyFieldsOfAst(inner.value, nextSeen)',
  ),
  edit(
    'H1: keyFieldsOfAst drops structured key parts',
    '../src/keyFields.ts',
    '    return Option.some(declared.structured?.fields ?? [declared.field])',
    '    return Option.some([declared.field])',
  ),
  edit(
    'H1: walkRows omits key-field reads for inner key-changing patch over mixed source',
    '../src/footprintWalk.ts',
    '      } else if (rows.set.some(([field]) => keyFields.value.includes(field))) {',
    '      } else if (false && rows.set.some(([field]) => keyFields.value.includes(field))) {',
  ),
  edit(
    'H1: ops/reads.ts omits key-field reads for inner key-changing Rows(patch)',
    '../src/ops/reads.ts',
    "    if (rows.fold.id === 'patch' && !returnsRows && Node.RowsOver.$is('List')(rows.over)) {",
    "    if (false && rows.fold.id === 'patch' && !returnsRows && Node.RowsOver.$is('List')(rows.over)) {",
  ),

  // H3: writeHolds.ts & transitionWrites.ts (containsKeyedOrSet over every HoldPlan position & union outer key rename)
  edit(
    'H3: containsKeyedOrSet ignores Fields rest (Schema.Record and index signatures)',
    '../src/writeHolds.ts',
    '    Fields: ({ fields, rest }) =>\n      fields.some(([, inner]) => containsKeyedOrSet(inner)) ||\n      rest.signatures.some(({ plan }) => Option.exists(plan, containsKeyedOrSet)),',
    '    Fields: ({ fields }) => fields.some(([, inner]) => containsKeyedOrSet(inner)),',
  ),
  edit(
    'H3: containsKeyedOrSet ignores Option inner keyed holds',
    '../src/writeHolds.ts',
    '    Option: ({ inner }) => Option.exists(inner, containsKeyedOrSet),',
    '    Option: () => false,',
  ),
  edit(
    'H3: containsKeyedOrSet ignores Array/Tuple keyed holds',
    '../src/writeHolds.ts',
    '    Array: ({ elements, rest }) =>\n      elements.some(el => Option.exists(el, containsKeyedOrSet)) ||\n      Option.exists(rest, containsKeyedOrSet),',
    '    Array: () => false,',
  ),
  edit(
    'H3: containsKeyedOrSet ignores Variants keyed holds',
    '../src/writeHolds.ts',
    '    Variants: ({ members }) => members.some(([, inner]) => containsKeyedOrSet(inner)),',
    '    Variants: () => false,',
  ),
  edit(
    'H3: directKeyedOf ignores nested keyed holds inside row plan',
    '../src/transitionWrites.ts',
    '    Keyed: entry => (Option.exists(entry.row, containsKeyedOrSet) ? undefined : entry),',
    '    Keyed: entry => entry,',
  ),
  edit(
    'H3: steady ignores changesAnyKey for union lists containing a keyed member',
    '../src/transitionWrites.ts',
    '    if (declared === undefined && changesAnyKey(node, Node.rowsSource(node.over))) return false',
    '    void changesAnyKey',
  ),
]
