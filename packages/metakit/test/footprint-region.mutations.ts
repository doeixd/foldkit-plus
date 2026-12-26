/**
 * Mutations of keyed-list region extraction, order independence, write
 * footprints, and tri-valued apartness (`W12 Item 57` Phases 1 & 2).
 * `pnpm mutate packages/metakit/test/footprint-region.mutations.ts`.
 */
const tests = ['packages/metakit/test/footprint-region.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'region admits non-key row field',
    '../src/keyedRegion.ts',
    'const ok = segments.length >= 1 && keyFieldSet.has(segments[0]!)',
    'const ok = segments.length >= 1',
  ),
  mutation(
    'conjunction extracts region despite refusing other conjunct',
    '../src/keyedRegion.ts',
    'if (keyConjuncts.length === 0 || !otherConjuncts.every(safeConjunct)) return Option.none()',
    'if (keyConjuncts.length === 0) return Option.none()',
  ),
  mutation(
    'every extracts a region',
    '../src/keyedRegion.ts',
    "rows.fold.id === 'every' ||",
    'false ||',
  ),
  mutation(
    'foreign call admitted into region',
    '../src/keyedRegion.ts',
    'Node.isForeign(op)\n        ? { ok: false, usesKey: false }',
    'false\n        ? { ok: false, usesKey: false }',
  ),
  mutation(
    'disjunction or negation admitted into region',
    '../src/keyedRegion.ts',
    "(node.op.id === 'bool.or' || node.op.id === 'bool.not')",
    'false',
  ),
  mutation(
    'mixed If admitted into region',
    '../src/keyedRegion.ts',
    "return Node.$is('Lit')(test.otherwise) && test.otherwise.value === false",
    'return true',
  ),
  mutation(
    'orderIndependent treats non-integral sum as order-independent',
    '../src/keyedRegion.ts',
    'v => cannotRefuse(v) && (isIntegerTerm(v) || isIntegerLiteral(v)) && isSafeValueTerm(v),',
    'v => cannotRefuse(v),',
  ),
  mutation(
    'insert emits no row write',
    '../src/footprintWrites.ts',
    'if (Option.isSome(key)) return { must: [], may: [[...target, key.value]] }',
    'if (Option.isSome(key)) return { must: [], may: [] }',
  ),
  mutation(
    'key-changing patch omits new key write',
    '../src/footprintWrites.ts',
    '          [...target, oldKey.value],\n          [...target, newKey.value],',
    '          [...target, oldKey.value],',
  ),
  mutation(
    'decideFalse treats null or refusal as apart',
    '../src/footprintApart.ts',
    "          : unknownImprecise('null or refusal'),",
    '          : concreteTrue,',
  ),
  mutation(
    'disjoint treats Unknown as apart',
    '../src/footprintApart.ts',
    "): boolean => Verdict.isTrue(apartFor('Graph.disjoint', writes, reads, options).verdict)",
    "): boolean => !Verdict.isFalse(apartFor('Graph.disjoint', writes, reads, options).verdict)",
  ),
  mutation(
    'consults a source before it accepts the fresh slice',
    '../src/footprintApart.ts',
    'const fast = decideFalse(conj)',
    'const fast = decideFalse(conj, facts)',
  ),
  mutation(
    'region binder ignores free slices in the predicates',
    '../src/footprintApart.ts',
    '  see(left)\n  see(right)',
    '  void left\n  void right',
  ),
  mutation(
    'withSlice ignores slice prefix collision',
    '../src/abstract/factSource.ts',
    'if (len > 0 && at.slice(0, len).every((seg, i) => info.segments[i] === seg)) {',
    'if (false && len > 0 && at.slice(0, len).every((seg, i) => info.segments[i] === seg)) {',
  ),
]
