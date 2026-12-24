/** `pnpm mutate packages/metakit/test/secret-lookalikes.mutations.ts`. */
const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/secret-lookalikes.test.ts'],
})

export default [
  each(
    'foreign objects pass through the wire reader',
    'historyEscape',
    "return envelope('expected a plain wire object')",
    'return Result.succeed(value)',
  ),
  each(
    'an extra hidden field is lost before recognizing an escaped marker',
    'historyEscape',
    'isRedactedMarker(inner) &&',
    '',
  ),
  each(
    'a record beside a secret takes one',
    'historyRedact',
    'const made = takesAnything(ast) ? takingNoSecret(recurred) : recurred',
    'const made = recurred',
  ),
  each(
    'a struct of no key is asked of itself alone',
    'historyHidden',
    '(keyless ? placesIn(u, isSecret).length === 0 : !isSecret(u))',
    '(void keyless, !isSecret(u))',
  ),
  each(
    'a record with the id of an envelope is written as it is',
    'historyEscape',
    "if (Object.hasOwn(value, '_id') && isMetakitId(value._id)) {",
    "if (false && Object.hasOwn(value, '_id')) {",
  ),
  each(
    'a marker is a hidden secret where no Schema reads it',
    'historyEscape',
    "return marker === 'refused'",
    'return (void marker, false)',
  ),
  each(
    'a secret or null in a union is taken apart',
    'journalRedactNormalize',
    'if (SchemaAST.isUnion(current) && Option.isNone(isNullOrRedacted(current))) {',
    'if (SchemaAST.isUnion(current)) {',
  ),
  each(
    'an Option of a write is written out before its Schema is asked',
    'historyEntryEncode',
    'value: sanitizeValue(w.value, { preserveOption: true })',
    'value: sanitizeValue(w.value, { preserveOption: false })',
  ),
  each(
    'a copy of the marker in a write is a secret',
    'historyEntryEncode',
    'value === REDACTED_MARKER) return SECRET_STAND_IN',
    'JSON.stringify(value) === JSON.stringify(REDACTED_MARKER)) return SECRET_STAND_IN',
  ),
  each(
    'a secret an older version wrote as data is refused',
    'historyHidden',
    'if (rejected.size === 0) return Result.fail(MISFIT)',
    'return Result.fail(MISFIT)',
  ),
  each(
    'one rejected marker turns its data sibling into a secret',
    'historyHidden',
    'if (rejected.has(plain)) return HIDDEN',
    'if (typeof plain === "object" && plain !== null && "_id" in plain && plain._id === "metakit/Redacted") return HIDDEN',
  ),
  each(
    'the legacy decoder combines rejected positions from different union members',
    'historyHidden',
    "if (issue._tag === 'AnyOf' && issue.issues.length > 1 && !escaped.has(issue.input)) return",
    '',
  ),
  each(
    'the row of a keyed list is held to the secret as declared',
    'historyRedact',
    'Object.assign(create(protoOf(rebuilt)), rebuilt, {',
    'Object.assign(create(protoOf(rebuilt)), ast, {',
  ),
  each(
    'a secret whose absence is no value is written',
    'historyHidden',
    'if (Result.isFailure(absent)) return Result.fail(MISFIT)',
    'void absent',
  ),
]
