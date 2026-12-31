/** Run: `pnpm mutate packages/metakit/test/hold-by-key.mutations.ts`. */
const tests = ['packages/metakit/test/hold-by-key.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'ignore named symbol plans',
    'writeHoldsShape.ts',
    'for (const name of [...known.names, ...known.symbols]) {\n    const inner =',
    'for (const name of known.names) {\n    const inner =',
  ),
  mutation(
    'drop symbol plans when combining two declarations',
    'writeHoldsShape.ts',
    'for (const name of [...known.names, ...known.symbols]) {\n    const a = left.get(name)',
    'for (const name of known.names) {\n    const a = left.get(name)',
  ),
  mutation(
    'visit a named symbol before an indexed text key',
    'storedOrder.ts',
    "return typeof b === 'symbol' ||",
    "return typeof b !== 'symbol' &&",
  ),
  mutation(
    'compare symbol keys without their child plans',
    'writeHolds.ts',
    'const right = b.plans.get(key)',
    'const right = left',
  ),
  mutation(
    'compare symbol children by plan identity',
    'writeHolds.ts',
    'Option.isSome(agreedHoldPlan([Option.some(left), Option.some(right)]))',
    'false',
  ),
  mutation(
    'publish an observed plan without its symbol keys',
    'transitionObservePlan.ts',
    'if (known.symbols.length > 0) refuseSymbol?.()',
    '',
  ),
  mutation(
    'print symbol projections when no conversion is needed',
    'passes/heldPrinted.ts',
    "if (known.symbols.length > 0) return refuse('a write to a record with a symbol key')",
    '',
  ),
  mutation(
    'visit indexed keys in insertion order',
    'storedOrder.ts',
    'if (keys !== undefined) sort(keys, compare)',
    '',
  ),
  mutation(
    'a recorded plan uses placement order for its hash',
    'writeHolds.ts',
    'fields: known.names.flatMap(name => {',
    'fields: fields.map(entry => entry[0]).flatMap(name => {',
  ),
  mutation(
    'a projection loses every plain index signature',
    'writeHoldsShape.ts',
    'if (!closes && Option.isNone(plan)) return []',
    'if (Option.isNone(plan)) return []',
  ),
  mutation(
    'a replacement of an indexed record retains every unmatched key',
    'writeHolds.ts',
    'if (closed) omit(key)',
    'if (closed && rest.signatures.length === 0) omit(key)',
  ),
  mutation(
    'only names are projected, leaving unmatched symbols in a replaced record',
    'writeHolds.ts',
    'for (const key of ownKeys(record)) {',
    'for (const key of Object.keys(record)) {',
  ),
  mutation(
    'a tagged record ignores the declaring variant',
    'variantTags.ts',
    'if (first === undefined || structs.length < 2)',
    'if (first === undefined || structs.length < 2 || structs.some(s => s.indexSignatures.length > 0))',
  ),
  mutation(
    'an untagged record loses the shared rest',
    'writeHoldsShape.ts',
    "HoldPlan.$is('Fields')(common.value)",
    'false',
  ),
  mutation(
    'a direct write misses signatures on union arms',
    'writeHoldsOf.ts',
    'declaredAt(member, field).length > 0',
    'false',
  ),
  mutation(
    'a declaration that takes any value says how one is held',
    'writeHoldsShape.ts',
    '  return saying.length > 0 ? saying : declared',
    '  return declared',
  ),
  mutation(
    'a signature takes every key',
    'writeHoldsShape.ts',
    'takes: key => indexKeys({ [key]: true }, parameter).length > 0,',
    'takes: () => true,',
  ),
  mutation(
    'a field is held as its own declaration alone says',
    'writeHoldsShape.ts',
    'const declarations = sayingHow(declaredAt(member, key))',
    'const declarations = declaredAt(member, key).slice(0, 1)',
  ),
  mutation(
    'two plans of different forms are taken as the first',
    'writeHoldsShape.ts',
    '  if (Option.isSome(first) && Option.isNone(inner)) return Option.none()',
    '  if (Option.isSome(first) && Option.isNone(inner)) return Option.some(one)',
  ),
  mutation(
    'two different forms of absence are taken as the first',
    'writeHoldsShape.ts',
    "    ? Option.some(withAbsence('refused', forms, inner))\n    : Option.none()",
    "    ? Option.some(withAbsence('refused', forms, inner))\n    : Option.some(one)",
  ),
  mutation(
    'a signature asks for the key a field may leave out',
    'writeHoldsShape.ts',
    'a.forms.omitted || b.forms.omitted',
    'a.forms.omitted && b.forms.omitted',
  ),
  mutation(
    'a form of absence only one admits is stored',
    'writeHoldsShape.ts',
    'null: a.forms.null && b.forms.null,',
    'null: a.forms.null || b.forms.null,',
  ),
  mutation(
    'any two signatures may take one key',
    'writeHoldsShape.ts',
    'start.startsWith(otherStart) || otherStart.startsWith(start)',
    'start.length + otherStart.length >= 0',
  ),
  mutation(
    'the ends of two signatures are not compared',
    'writeHoldsShape.ts',
    '    (end.endsWith(otherEnd) || otherEnd.endsWith(end))',
    '    true',
  ),
  mutation(
    'two signatures are taken never to share a key',
    'writeHoldsShape.ts',
    '        mayShareKey(one.parameter, other.parameter) &&',
    '        false &&',
  ),
  mutation(
    'the portable plan forgets a key-dependent form',
    'transitionObservePlan.ts',
    'return signatures.length === 0 ? undefined : indexed(rest, signatures)',
    'return undefined',
  ),
  mutation(
    'skip an unresolved explicit field when printing a record plan',
    'passes/heldAsts.ts',
    'return refuse(`cannot resolve "${segment}" through ${place.detail}`)',
    'continue',
  ),
  mutation(
    'a compiled step takes such a record as holding no form',
    'passes/heldPrinted.ts',
    'if (rest.signatures.length > 0 && Option.isNone(every)) {',
    'if (false) {',
  ),
  mutation(
    'a field that says more than its name is taken from an artifact',
    'artifactWire.ts',
    'isFieldList(listed.value)',
    'true',
  ),
]
