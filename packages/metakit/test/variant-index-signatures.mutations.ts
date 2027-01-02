const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/variantWrite.ts', find, replace }],
  tests: ['packages/metakit/test/variant-index-signatures.test.ts'],
})

export default [
  change(
    'skip an untagged member that does not match a key',
    'if (declaring.length < members.length) {',
    'if (false) {',
  ),
  change(
    'let the first matching declaration decide a variant write',
    'const declarations = declaredAt(only, field)',
    'const declarations = declaredAt(only, field).slice(0, 1)',
  ),
  change(
    'lose tag writes under matching declarations',
    'if (Option.isSome(inner.tagWrite)) tagWrite = inner.tagWrite',
    '',
  ),
  change(
    'admit every variant that the first signature permits',
    'prior.allowed.filter(tag => check.allowed.some(other => matchesTag(tag, other)))',
    'prior.allowed',
  ),
  change(
    'treat a tag excluded by another signature as a possible conflicting variant',
    'prior.allTags.filter(tag => check.allTags.some(other => matchesTag(tag, other)))',
    'prior.allTags',
  ),
  change(
    'combine checks for different discriminants',
    'checks.findIndex(known => samePlaceAndTag(known, check))',
    'checks.findIndex(() => true)',
  ),
  change(
    'ignore a variant refusal under an overlapping declaration',
    'if (Result.isFailure(branch)) return branch',
    'if (Result.isFailure(branch)) continue',
  ),
  change(
    'consult only the first declaration in an untagged union member',
    'walkDeclarations(declarations, target, index + 1, true)',
    'walkDeclarations(declarations.slice(0, 1), target, index + 1, true)',
  ),
]
