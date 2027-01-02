/**
 * Mutations for a key's functions and an address (identity laws 1 to 7 and
 * 12): `pnpm mutate packages/metakit/test/key.mutations.ts`
 */
const laws = ['packages/metakit/test/key-laws.test.ts']
const codec = ['packages/metakit/test/key-codec.test.ts']
const address = ['packages/metakit/test/address-stability.test.ts']

export default [
  // Law 1: admission is total and named.
  {
    name: 'admission takes text that may hold a lone surrogate',
    edits: [
      {
        file: '../src/keyAdmission.ts',
        find: '    if (!(ast.checks ?? []).some(refusesLoneSurrogate)) {',
        replace: '    if (false) {',
      },
    ],
    tests: laws,
  },
  {
    name: 'admission takes a finite number that may be a fraction',
    edits: [
      {
        file: '../src/keyAdmission.ts',
        find: '    if (!isInteger(ast)) {',
        replace: '    if (false) {',
      },
    ],
    tests: laws,
  },
  {
    name: 'admission takes Redacted',
    edits: [
      {
        file: '../src/keyAdmission.ts',
        find: "    if (id === 'effect/schema/Redacted') {",
        replace: "    if (id === 'effect/schema/Redacted' && false) {",
      },
    ],
    tests: laws,
  },
  {
    name: 'admission takes a union of kinds',
    edits: [
      {
        file: '../src/keyAdmission.ts',
        find: '    if (ast.types.length === 0 || kinds.size !== 1 || kinds.has(undefined)) {',
        replace: '    if (ast.types.length === 0 || kinds.has(undefined)) {',
      },
    ],
    tests: laws,
  },
  {
    name: 'admission takes a part that may be absent (null, an Option, an optional field)',
    edits: [
      {
        file: '../src/keyAdmission.ts',
        find: '  if (absenceOf(ast).declaresAbsence || SchemaAST.isVoid(ast)) {',
        replace: '  if (SchemaAST.isVoid(ast)) {',
      },
    ],
    tests: laws,
  },
  {
    name: 'Text.wellFormed lets a lone surrogate through',
    edits: [
      {
        file: '../src/domain/wellFormed.ts',
        find: "(holdsLoneSurrogate(text) ? 'text holding a lone surrogate' : undefined)",
        replace: 'undefined',
      },
    ],
    tests: codec,
  },
  // Law 2: equality is the reference's.
  {
    name: 'equality ignores every part of a tuple but the first',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: 'same(readOrThrow(schema.ast, a), readOrThrow(schema.ast, b))',
        replace:
          'Array.isArray(a) && Array.isArray(b) ? same(a[0], b[0]) : same(readOrThrow(schema.ast, a), readOrThrow(schema.ast, b))',
      },
    ],
    tests: laws,
  },
  // Law 3: hash follows equality.
  {
    name: 'the hash reads only the first part of a tuple',
    edits: [
      {
        file: '../src/key.ts',
        find: '  return key => Hash.string(text(key))',
        replace: '  return key => Hash.string(JSON.stringify(Array.isArray(key) ? key[0] : key))',
      },
    ],
    tests: laws,
  },
  // Law 4: the encoding is injective.
  {
    name: 'the encoding joins a tuple’s parts by a separator',
    edits: [
      {
        file: '../src/keyCodec.ts',
        find: '    return encoded.success as Json',
        replace:
          "    return (Array.isArray(encoded.success) ? encoded.success.join(',') : encoded.success) as Json",
      },
    ],
    tests: codec,
  },
  {
    name: 'the encoding keeps -0 apart from 0',
    edits: [
      {
        file: '../src/keyCodec.ts',
        find: "  if (typeof value === 'number') return value + 0",
        replace: "  if (typeof value === 'number') return value",
      },
    ],
    tests: codec,
  },
  // Law 5: one key has one text.
  {
    name: 'the text decoder accepts a text the encoder would not write',
    edits: [
      {
        file: '../src/keyCodec.ts',
        find: '    return canonicalOnly(fromJson(parsed), input, text, (a, b) => a === b)',
        replace: '    return fromJson(parsed)',
      },
    ],
    tests: codec,
  },
  {
    name: 'the segments decoder accepts segments the encoder would not write',
    edits: [
      {
        file: '../src/keyCodec.ts',
        find: '      (written, given) => written.every((segment, i) => segment === given[i]),',
        replace: '      () => true,',
      },
    ],
    tests: codec,
  },
  {
    name: 'the segments decoder accepts a count that is not the Schema’s',
    edits: [
      {
        file: '../src/keyCodec.ts',
        find: '    if (read !== segments.length) {',
        replace: '    if (read > segments.length) {',
      },
    ],
    tests: codec,
  },
  {
    name: 'the JSON decoder ignores a field the Schema lacks',
    edits: [
      {
        file: '../src/keyCodec.ts',
        find: "const strict = { onExcessProperty: 'error' } as const",
        replace: "const strict = { onExcessProperty: 'ignore' } as const",
      },
      {
        file: '../src/keyCodec.ts',
        find: '          (a, b) => a === b,\n        ),\n      ),\n    )\n}',
        replace: '          () => true,\n        ),\n      ),\n    )\n}',
      },
    ],
    tests: codec,
  },
  // Law 7: order is total, agrees with equality, and is by part.
  {
    name: 'the order compares text by code unit',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: 'byCodePoint(Node.wellFormed(a), Node.wellFormed(b))',
        replace: 'a < b ? -1 : a > b ? 1 : 0',
      },
    ],
    tests: laws,
  },
  {
    name: 'the order compares the parts last to first',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '    for (const [at, compare] of parts) {',
        replace: '    for (const [at, compare] of [...parts].reverse()) {',
      },
    ],
    tests: laws,
  },
  // Laws 6 and 12: names separate, and the two kinds of identity stay apart.
  {
    name: 'an address writes a key as a field would be written',
    edits: [
      {
        file: '../src/address.ts',
        find: "typeof step === 'string' ? step : { key: jsonKeys[next++]! }",
        replace: "typeof step === 'string' ? step : jsonKeys[next++]!",
      },
    ],
    tests: address,
  },
  {
    name: 'an address leaves out its root',
    edits: [
      {
        file: '../src/address.ts',
        find: '  const json: Array<Json> = [shape.root]',
        replace: '  const json: Array<Json> = []',
      },
    ],
    tests: address,
  },
  {
    name: 'an address decoder accepts a text the encoder would not write',
    edits: [
      {
        file: '../src/address.ts',
        find: '    return address.text === input',
        replace: '    return true',
      },
    ],
    tests: address,
  },
  {
    name: 'a structured id leaves its entity out of the interface hash',
    edits: [
      {
        file: '../src/domain/id.ts',
        find: "        [DOMAIN_ANNOTATION_KEY]: { kind: 'id', entity },\n        representation: { id: 'metakit/id', payload: { entity } },\n        expected: `${entity} identifier`,",
        replace:
          "        [DOMAIN_ANNOTATION_KEY]: { kind: 'id', entity: 'Stock' },\n        representation: { id: 'metakit/id', payload: { entity: 'Stock' } },\n        expected: 'Stock identifier',",
      },
    ],
    tests: address,
  },
]
