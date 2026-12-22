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
const core = '../src/ops/core.ts'
const evalFile = '../src/ops/eval.ts'
const foreign = '../src/ops/foreignCall.ts'
const strFile = '../src/ops/str.ts'

export default [
  edit(
    'logicalDomain: skips lone-surrogate replacement on strings',
    logical,
    "  if (typeof value === 'string') return wellFormed(value)\n  if (typeof value === 'number') {\n    if (!isFiniteNumber(value)) {\n      return options.allowNonFinite ? value : nonFinite(at, value)\n    }\n    return same(value, -0) ? 0 : value\n  }\n  if (typeof value === 'symbol') {\n    return unsupported(at, 'a symbol is outside the logical domain')\n  }\n  if (typeof value !== 'object') {\n    return unsupported(at, `a ${typeof value} is outside the logical domain`)\n  }\n  if (isRefusal",
    "  if (typeof value === 'string') return value\n  if (typeof value === 'number') {\n    if (!isFiniteNumber(value)) {\n      return options.allowNonFinite ? value : nonFinite(at, value)\n    }\n    return same(value, -0) ? 0 : value\n  }\n  if (typeof value === 'symbol') {\n    return unsupported(at, 'a symbol is outside the logical domain')\n  }\n  if (typeof value !== 'object') {\n    return unsupported(at, `a ${typeof value} is outside the logical domain`)\n  }\n  if (isRefusal",
  ),
  edit(
    'logicalDomain: silently overwrites colliding well-formed record keys',
    logical,
    "        if (normalizedKeys.has(cleanKey)) {\n          return unsupported(\n            at,\n            'a record with distinct keys that normalize to the same well-formed text',",
    "        if (false && normalizedKeys.has(cleanKey)) {\n          return unsupported(\n            at,\n            'a record with distinct keys that normalize to the same well-formed text',",
  ),
  edit(
    'logicalDomain: accepts non-enumerable own record property',
    logical,
    "        if (desc === undefined || !desc.enumerable) {\n          return unsupported(at, 'a record with a non-enumerable own property')",
    "        if (desc === undefined) {\n          return unsupported(at, 'a record with a non-enumerable own property')",
  ),
  edit(
    'logicalDomain: accepts symbol-keyed own record property',
    logical,
    "        if (typeof key === 'symbol') {\n          return unsupported(at, 'a record with a symbol-keyed own property')",
    "        if (typeof key === 'symbol') {\n          continue",
  ),
  edit(
    'logicalDomain: accepts non-enumerable own array element',
    logical,
    "        if (desc === undefined || !desc.enumerable) {\n          return unsupported(at, 'an array with a non-enumerable own element')",
    "        if (desc === undefined) {\n          return unsupported(at, 'an array with a non-enumerable own element')",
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
    '    if (!isEffectDateTimeUtc(value)) {',
    '    if (false && !isEffectDateTimeUtc(value)) {',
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
    "      if (!hasOwn(value, i)) return unsupported(at, 'a sparse array is outside the logical domain')",
    '      void i',
  ),
  edit(
    'logicalDomain: accepts extra own properties on arrays',
    logical,
    '        if (!isCanonicalArrayIndex(key, len)) {',
    '        if (false && !isCanonicalArrayIndex(key, len)) {',
  ),
  edit(
    'logicalDomain: accepts non-finite numbers',
    logical,
    "  if (typeof value === 'number') {\n    if (!isFiniteNumber(value)) {\n      return options.allowNonFinite ? value : nonFinite(at, value)\n    }\n    return same(value, -0) ? 0 : value\n  }\n  if (typeof value === 'symbol') {\n    return unsupported(at, 'a symbol is outside the logical domain')\n  }\n  if (typeof value !== 'object') {\n    return unsupported(at, `a ${typeof value} is outside the logical domain`)\n  }\n  try {",
    "  if (typeof value === 'number') {\n    return same(value, -0) ? 0 : value\n  }\n  if (typeof value === 'symbol') {\n    return unsupported(at, 'a symbol is outside the logical domain')\n  }\n  if (typeof value !== 'object') {\n    return unsupported(at, `a ${typeof value} is outside the logical domain`)\n  }\n  try {",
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
    core,
    "descriptor?.enumerable && 'value' in descriptor ?",
    "descriptor !== undefined && 'value' in descriptor ?",
  ),
  edit(
    'ops/core: literal() accepts colliding well-formed record keys',
    core,
    '      if (names.has(name))',
    '      if (false && names.has(name))',
  ),
  edit(
    'ops/core: literal() accepts extra own property on array',
    core,
    "if (key !== (at === value.length ? 'length' : `${at}`)) worst = 1",
    '',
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
