/**
 * Mutations of the claims table and of the one reader history and temporal share.
 *   `pnpm mutate packages/metakit/test/refusal-claims.mutations.ts`
 */
const tests = ['packages/metakit/test/refusal-claims.test.ts']
const table = '../src/refusalClaims.ts'
const claim = '../src/historyStateClaim.ts'

export default [
  {
    name: 'an Invalid result breaks no claim of a transition',
    edits: [
      {
        file: table,
        find: '    Invalid: true,\n    Unreadable: false,\n    Unavailable: false,\n    Unobservable: false,\n  },\n  /** A migration',
        replace:
          '    Invalid: false,\n    Unreadable: false,\n    Unavailable: false,\n    Unobservable: false,\n  },\n  /** A migration',
      },
    ],
    tests,
  },
  {
    name: 'a check that could not finish breaks every claim',
    edits: [
      {
        file: table,
        find: '=> broken[claim][why._tag] === true',
        replace: "=> why._tag === 'Unavailable' || broken[claim][why._tag] === true",
      },
    ],
    tests,
  },
  {
    name: 'a claim stands for a refusal at another place',
    edits: [{ file: claim, find: ' && sameSegments(at, claim.at)', replace: '' }],
    tests,
  },
  {
    name: 'a claim stands for a refusal another write owes',
    edits: [{ file: claim, find: 'origin === claim.origin && ', replace: '' }],
    tests,
  },
]
