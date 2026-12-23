/**
 * Mutations for Row 296 (`#904`), Step 2: the logical domain at ingress &
 * well-formed text (`logicalDomain.ts`, `ops/core.ts`, `ops/recGet.ts`,
 * `ops/eval.ts`, `ops/foreignCall.ts`, `ops/str.ts`).
 *
 * `pnpm mutate packages/metakit/test/row296-step2-ingress.mutations.ts`
 */
const ingressTests = ['packages/metakit/test/row296-step2-ingress.test.ts']
const censusTests = ['packages/metakit/test/str-surrogate-census.test.ts']

const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string> = ingressTests,
) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

const logical = '../src/logicalDomain.ts'
const literal = '../src/literalValue.ts'
const evalFile = '../src/ops/eval.ts'
const foreign = '../src/ops/foreignCall.ts'
const strFile = '../src/ops/str.ts'

export default [
  edit(
    'logicalDomain: skips lone-surrogate replacement on strings',
    logical,
    "    case 'string':\n      return wellFormed(value)",
    "    case 'string':\n      return value",
  ),
  edit(
    'logicalDomain: silently overwrites colliding well-formed record keys',
    logical,
    '    if (hasOwn(out, name)) {',
    '    if (false && hasOwn(out, name)) {',
  ),
  edit(
    'logicalDomain: accepts non-enumerable own record property',
    logical,
    'descriptor === undefined || !descriptor.enumerable',
    'descriptor === undefined || (list && !descriptor.enumerable)',
  ),
  edit(
    'logicalDomain: accepts symbol-keyed own record property',
    logical,
    "    if (typeof key === 'symbol') {\n",
    "    if (!list && typeof key === 'symbol') continue\n    if (typeof key === 'symbol') {\n",
  ),
  edit(
    'logicalDomain: accepts non-enumerable own array element',
    logical,
    'descriptor === undefined || !descriptor.enumerable',
    'descriptor === undefined || (!list && !descriptor.enumerable)',
  ),
  edit(
    'logicalDomain: fails to unwrap genuine Effect Option',
    logical,
    '  const option = effectOption(value)',
    '  const option = undefined',
  ),
  edit(
    'logicalDomain: fails to canonicalize JS Set',
    logical,
    '  if (proto === setProto) {',
    '  if (false && proto === setProto) {',
  ),
  edit(
    'logicalDomain: accepts DateTime.Zoned',
    logical,
    '  if (time && heldBy(',
    '  if (false && heldBy(',
  ),
  edit(
    'logicalDomain: accepts arbitrary class instances',
    logical,
    '  return unsupported(at, `a value outside the logical domain (class instance: ${ctorLabel(value)})`)',
    '  return value',
  ),
  edit(
    'logicalDomain: accepts sparse arrays',
    logical,
    '    if (!hasOwn(value, index)) {',
    '    if (false && !hasOwn(value, index)) {',
  ),
  edit(
    'logicalDomain: accepts extra own properties on arrays',
    logical,
    '    if (list && !(matches(ARRAY_INDEX, key) && +key < length)) {',
    '    if (false && !(matches(ARRAY_INDEX, key) && +key < length)) {',
  ),
  edit(
    'logicalDomain: accepts non-finite numbers',
    logical,
    '      if (!isFiniteNumber(value)) {',
    '      if (false && !isFiniteNumber(value)) {',
  ),
  edit(
    'logicalDomain: reads a value that holds itself for ever',
    logical,
    "  if (ancestors.has(value)) return unsupported(at, 'a value that holds itself')\n",
    '',
  ),
  edit(
    'logicalDomain: calls one value held twice a cycle',
    logical,
    '    ancestors.delete(value)\n',
    '    void ancestors\n',
  ),
  edit(
    'logicalDomain: reads an accessor of a record',
    logical,
    "    if (!hasOwn(descriptor, 'value')) return accessor(at)\n",
    '',
  ),
  edit(
    'logicalDomain: keeps a held list whose rows changed',
    logical,
    '  if (next === rows) return value\n',
    '  return value\n',
  ),
  edit(
    'logicalDomain: readOwnEnumerableField reads non-enumerable own property',
    logical,
    '      if (desc === undefined || !desc.enumerable) return { ok: true, value: null }',
    '      if (desc === undefined) return { ok: true, value: null }',
  ),
  edit(
    'logicalDomain: readOwnEnumerableField skips wellFormed key normalization',
    logical,
    '    const targetKey = wellFormed(fieldName)',
    '    const targetKey = fieldName',
  ),
  edit(
    'logicalDomain: readOwnEnumerableField silently picks first of colliding keys',
    logical,
    '      if (matched) {',
    '      if (false && matched) {',
  ),
  edit(
    'ops/core: literal() accepts non-enumerable own property',
    literal,
    'read?.enumerable !== true ||',
    'read === undefined ||',
  ),
  edit(
    'ops/core: literal() accepts colliding well-formed record keys',
    literal,
    '.size < keys.length)',
    '.size < 0)',
  ),
  edit(
    'ops/core: literal() accepts extra own property on array',
    literal,
    "    if (list && key === 'length' && at === keys.length - 1 && read?.value === at) continue",
    "    if (list && (key === 'length' || Number.isNaN(Number(String(key))))) continue",
  ),
  edit(
    'ops/eval: Schema-free Path skips logical ingress',
    evalFile,
    '  forms === undefined\n    ? toLogicalValue(',
    '  false\n    ? toLogicalValue(',
  ),
  edit(
    'ops/opaqueView: Opaque skips logical ingress',
    '../src/ops/opaqueView.ts',
    `    toLogicalValue(
      run(view, foreign, (body, at) => evalNode(body, at, foreign, walk, runOpaque)),
      'opaque',
    ),`,
    '    run(view, foreign, (body, at) => evalNode(body, at, foreign, walk, runOpaque)),',
  ),
  edit(
    'ops/foreignCall: undeclared ForeignOp skips logical ingress',
    foreign,
    '    if (op.result === undefined) {',
    '    if (false && op.result === undefined) {',
  ),
  edit(
    'ops/foreignCall: declared ForeignOp text skips wellFormed',
    foreign,
    "    if (typeof result === 'string') result = wellFormed(result)",
    '    void result',
  ),
  edit(
    'ops/str: str.* skips wellFormed normalization on inputs',
    strFile,
    '    return decide((args as ReadonlyArray<string>).map(wellFormed))',
    '    return decide(args as ReadonlyArray<string>)',
    censusTests,
  ),
]
