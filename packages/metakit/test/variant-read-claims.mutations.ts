const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests: ['packages/metakit/test/variant-read-claims.test.ts'],
})

export default [
  edit(
    'lose presence when the read is the matched field itself',
    'caseNarrowing.ts',
    'prefix.length > segments.length',
    'prefix.length >= segments.length',
  ),
  edit(
    'trust the tag of an extra field to prove its contents',
    'caseNarrowing.ts',
    "if (parent.kind !== 'described' || parent.excess) return 'open'",
    '',
  ),
  edit(
    'refuse an unused ambiguous binder before the fold body runs',
    'path.ts',
    'if (element === undefined && ambiguity !== undefined)',
    'if (ambiguity !== undefined)',
  ),
  edit(
    'read an ambiguous binder inside a fold',
    'path.ts',
    'if (ambiguity !== undefined) throw new Error',
    'if (false) throw new Error',
  ),
  edit(
    'join an Option and an indistinguishable plain value across variants',
    'pathSchema.ts',
    'const ambiguity = optionAmbiguity(choices)',
    'const ambiguity = undefined',
  ),
  edit(
    'open an ambiguous root through an accessor',
    'pathSchema.ts',
    'ambiguity: optionAmbiguity([ast])',
    'ambiguity: undefined',
  ),
  edit(
    'accept an ambiguous root at the receiver',
    'pathSchema.ts',
    'const rootIssue = optionAmbiguity([root])',
    'const rootIssue = undefined',
  ),
  edit(
    'refuse even disjoint text and Option alternatives',
    'pathSchema.ts',
    'const ambiguity = optionAmbiguity(choices)',
    "const ambiguity = optionAmbiguity(choices) ?? 'mixed'",
  ),
  edit(
    'assume an extra key of another variant is missing',
    'pathSchema.ts',
    "if (hasOwn(first, 'name')) continue\n        } else excess = true",
    "if (hasOwn(first, 'name')) continue\n        }",
  ),
  edit(
    'allow an open path to prove a nullable artifact result',
    'artifactDecode.ts',
    "if (reach === 'open') return Option.none()",
    "if (reach === 'open') return Option.some(oneOfAsts([ast, Schema.Null.ast]))",
  ),
  edit(
    'refuse open reads even when the operation supplies the result type',
    'artifactDecode.ts',
    'const reach = readReach(scope.narrowed, binder, segments, wideAt)',
    `const reach = readReach(scope.narrowed, binder, segments, wideAt)
            if (reach === 'open') return yield* new ArtifactDecodeError({ phase: 'type', path: at, detail: 'open read' })`,
  ),
  edit(
    'ignore case narrowing when proving the result of a read',
    'artifactDecode.ts',
    'const reach = readReach(scope.narrowed, binder, segments, wideAt)',
    'const reach = readReach([], binder, segments, wideAt)',
  ),
]
