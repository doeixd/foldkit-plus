/**
 * Mutation specification for W2 review findings 2, 9, and 11:
 * - Finding 2: opaque evidence brand check, claim-snapshot comparison,
 *   derived dependency binding check, and frozen operation claims
 * - Finding 9: deterministic null combinations in `total` check pools
 * - Finding 11: `Language.restrict` reads default SQL lowerings from the
 *   language value itself rather than a side WeakMap keyed by original identity
 */
const evidenceTests = ['packages/metakit/test/w2-r3-evidence.test.ts']
const totalNullTests = ['packages/metakit/test/w2-r3-total-nulls.test.ts']
const languageDefaultTests = ['packages/metakit/test/w2-r3-language-defaults.test.ts']

export default [
  {
    name: 'evidence accepted without the brand check',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: '      if (entry === undefined) continue',
        replace:
          '      if (entry === undefined) { if (raw.descriptor === op && raw.implementation === boundImpl && raw.claims.has(claim) && ASSURANCE_RANK[raw.assurance] >= minRank) return Option.some({ assurance: raw.assurance, evidence: Option.some(raw) }); continue }',
      },
    ],
    tests: evidenceTests,
  },
  {
    name: 'evidence accepted without the claim-snapshot comparison',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: '        sameClaimValue(currentClaim, entry.claimSnapshots.get(claim)) &&',
        replace: '        true &&',
      },
    ],
    tests: evidenceTests,
  },
  {
    name: 'evidence accepted without the dependency check',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: '        dependenciesMatch(entry.dependencies, foreign)',
        replace: '        true',
      },
    ],
    tests: evidenceTests,
  },
  {
    name: 'claims not frozen on Operation.define / derived',
    edits: [
      {
        file: '../src/operationDefine.ts',
        find: "identity: Object.freeze({\n            value: claimedValue(identity.value, 'identity', id, argumentAt(identity.side)),\n            side: identity.side,\n          }),",
        replace: 'identity,',
      },
      {
        file: '../src/operationDefine.ts',
        find: '  return Object.freeze({\n    ...(identity',
        replace: '  return ({\n    ...(identity',
      },
    ],
    tests: evidenceTests,
  },
  {
    name: 'null combinations dropped from the total pools',
    edits: [
      {
        file: '../src/operationChecks.ts',
        find: "if (desc.nulls === 'own') yield* ownNullCombinations(base)",
        replace: '',
      },
    ],
    tests: totalNullTests,
  },
  {
    name: 'restrict reads defaults from the original object only',
    edits: [
      {
        file: '../src/language.ts',
        find: "type LoweringEntries = Pick<ForeignLowerings, 'entries'>",
        replace:
          "type LoweringEntries = Pick<ForeignLowerings, 'entries'>\nconst originalDefaults = new WeakMap<object, LoweringEntries>()",
      },
      {
        file: '../src/language.ts',
        find: '  }\n\n  return {\n    families,',
        replace: '  }\n\n  const language = {\n    families,',
      },
      {
        file: '../src/language.ts',
        find: '    ...(defaults === undefined ? {} : { lowerings: { entries: defaults.entries } }),\n  }\n}',
        replace:
          '    ...(defaults === undefined ? {} : { lowerings: { entries: defaults.entries } }),\n  }\n  if (defaults !== undefined) originalDefaults.set(language, defaults)\n  return language\n}',
      },
      {
        file: '../src/language.ts',
        find: '  const defaults = language.lowerings',
        replace: '  const defaults = originalDefaults.get(language)',
      },
    ],
    tests: languageDefaultTests,
  },
]
