/** `pnpm mutate packages/metakit/test/journal-redact-union.mutations.ts`. */
const tests = ['packages/metakit/test/journal-redact-union.test.ts']
const file = '../src/journalRedactNormalize.ts'

export default [
  {
    name: 'a member whose optional literal is left out does not match',
    edits: [
      {
        file,
        find: 'if (Object.hasOwn(value, key) && value[key] !== lit) return false',
        replace: 'if (!Object.hasOwn(value, key) || value[key] !== lit) return false',
      },
    ],
    tests,
  },
  {
    name: 'only the first member that matches takes its secrets out',
    edits: [
      {
        file,
        find: 'if (matchesUnionMember(current, member)) current = normalizeValue(current, member.plan)',
        replace:
          'if (matchesUnionMember(current, member)) return normalizeValue(current, member.plan)',
      },
    ],
    tests,
  },
]
