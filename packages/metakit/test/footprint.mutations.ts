/**
 * Mutations of what a footprint classes each read and write as, each killed
 * by the unit tests or by the agreement of footprints with steps.
 * `pnpm mutate packages/metakit/test/footprint.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/footprint.test.ts',
  'packages/metakit/test/footprint-agreement.test.ts',
  'packages/metakit/test/transition-lists.test.ts',
  'packages/metakit/test/arr-index.test.ts',
  'packages/metakit/test/supplied.test.ts',
  'packages/metakit/test/core.test.ts',
  'packages/metakit/test/union-tag-write-715.test.ts',
]

const mutation = (name: string, find: string, replace: string, file = '../src/footprint.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

const walkMutation = (name: string, find: string, replace: string) =>
  mutation(name, find, replace, '../src/footprintWalk.ts')

export default [
  walkMutation(
    'a branch is read on every evaluation',
    'visit(then, false)\n        visit(otherwise, false)',
    'visit(then, must)\n        visit(otherwise, must)',
  ),
  walkMutation(
    'a case of a match is read on every evaluation',
    'for (const [, arm] of cases) visit(arm, false)',
    'for (const [, arm] of cases) visit(arm, must)',
  ),
  walkMutation(
    'a literal condition’s branch is read on some evaluations only',
    'if (isLit(cond, true)) visit(then, must)',
    'if (isLit(cond, true)) visit(then, false)',
  ),
  walkMutation(
    'an opaque term that declares no reads reads nothing',
    'unknown()\n        return',
    'return',
  ),
  walkMutation(
    'what an opaque term declares is read on every evaluation',
    'for (const segments of reads.value) out({ place: segments, must: false })',
    'for (const segments of reads.value) out({ place: segments, must: true })',
  ),
  walkMutation(
    'a fold that stops at an answer asks every element',
    'const scans = Option.isNone(key) && Option.isNone(region) && scansEvery.has(rows.fold.id)',
    'const scans = Option.isNone(key) && Option.isNone(region)',
  ),
  walkMutation(
    'a fold’s test never finds a row by its key',
    'const key = declared === undefined ? Option.none<KeyPlace>() : keyOf(rows, declared, root)',
    'const key = Option.none<KeyPlace>()',
  ),
  walkMutation(
    'a key finds a row of a list not declared keyed',
    'const key = declared === undefined ? Option.none<KeyPlace>() : keyOf(rows, declared, root)',
    'const key = keyOf(rows, declared, root)',
  ),
  walkMutation(
    'which row holds a key reads no key',
    'out({ place: [...place, EVERY, keyField], must: false })',
    'void keyField',
  ),
  walkMutation(
    'a body’s read outside its element is read on every evaluation',
    'out({ place: segments, must: must && !inBody })',
    'out({ place: segments, must })',
  ),
  walkMutation(
    'an element of a fold that stops is read on every evaluation',
    'out({ place: [...base, ...segments], must: must && element.must })',
    'out({ place: [...base, ...segments], must })',
  ),
  walkMutation(
    'an enclosing element is read in an inner body on every evaluation',
    'Array.from(scope, ([binder, bound]) => [binder, { ...bound, must: false }])',
    'Array.from(scope, ([binder, bound]) => [binder, bound])',
  ),
  walkMutation(
    'a body that reads no element reads no list',
    '  if (!readsElement) {',
    '  if (false && !readsElement) {',
  ),
  mutation(
    'a guard’s branch beside a false arm is read on some steps only',
    'if (notTrue(node.otherwise) || notTrue(node.then)) {',
    'if (false as boolean) {',
  ),
  mutation(
    'a guard’s taken branch is the one beside the true arm',
    'admitted(notTrue(node.otherwise) ? node.then : node.otherwise)',
    'admitted(notTrue(node.otherwise) ? node.otherwise : node.then)',
  ),
  mutation(
    'a record’s fields are read whatever its condition',
    'for (const [, field] of entry.fields) visit(field, Option.isNone(entry.when))',
    'for (const [, field] of entry.fields) visit(field, true)',
  ),
  mutation(
    'a union’s tag is read on some steps only',
    'for (const segments of variantReads(transition)) found.out({ place: segments, must: true })',
    'for (const segments of variantReads(transition)) found.out({ place: segments, must: false })',
  ),
  mutation(
    'the check of a step’s input reads nothing',
    'fields.map(field => ({ place: [slice, field.name], must: !field.optional })),',
    '[],',
  ),
  mutation(
    'a patch writes every row',
    'const pinned = keyOf(node, declared, Root.Env)',
    'const pinned = Option.none<KeyPlace>()',
    '../src/footprintWrites.ts',
  ),
  mutation(
    'a patch writes on every step',
    'return { must: [], may: node.set.map(([field]) => [...target, element, field]) }',
    'return { must: node.set.map(([field]) => [...target, element, field]), may: [] }',
    '../src/footprintWrites.ts',
  ),
  mutation(
    'an element written at an index is the whole list',
    ': { must: [[...target, Dynamic.At({ index: node.args[1]! })]], may: [] }',
    ': { must: [target], may: [] }',
    '../src/footprintWrites.ts',
  ),
  mutation(
    'two keys known and unequal name one row',
    'if (pairs.some(([a, b]) => litIs(a, b, false))) return concreteTrue',
    'if (pairs.some(([a, b]) => litIs(a, b, false))) return meetsFalse',
    '../src/footprintApart.ts',
  ),
  mutation(
    'unknown reads are apart from every write',
    "  if (Option.isNone(reads.may)) {\n    return {\n      verdict: Verdict.Unknown(\n        'unknown read footprint',\n        Option.some({ kind: 'opaque', detail: 'unbounded opaque read' }),\n      ),\n      receipt: emptyReceipt,\n    }\n  }",
    '  if (Option.isNone(reads.may)) return concreteTrue',
    '../src/footprintApart.ts',
  ),
  mutation(
    'a place read on every step is told as read on some',
    'if (reads.must.some(place => meetAccess(place, target))) return Access.Must()',
    '',
  ),
  mutation(
    'every segment meets every other',
    "if (typeof read === 'string') return read === target || read === EVERY || target === EVERY",
    "if (typeof read === 'string') return true",
  ),
  mutation(
    'the state paths a transition writes keep the state root',
    'return writePaths({ root: Root.State, must: under(writes.must), may: under(writes.may) })',
    'return writePaths(writes)',
  ),
]
