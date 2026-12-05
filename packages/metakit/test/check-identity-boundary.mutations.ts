/**
 * Mutation specification for `test/check-identity-boundary.test.ts`.
 *
 * The test reads `src` with `readFileSync`, which the mutation plugin never sees, so each
 * mutation edits the test's own read to append the offending line to one source file: it
 * proves the boundary reports the line, not that the file holds it.
 */
const tests = ['packages/metakit/test/check-identity-boundary.test.ts']
const find = 'const reads = outside.flatMap(file => identityReads(file, read(file, srcDir)))'
const reading = (appended: string, target: string) =>
  `const reads = outside.flatMap(file =>
    identityReads(file, read(file, srcDir) + (file === '${target}' ? ${JSON.stringify(appended)} : '')),
  )`

export default [
  {
    name: "check identity: a reader names an Effect check's identity",
    edits: [
      {
        file: './check-identity-boundary.test.ts',
        find,
        replace: reading("\nexport const id = 'effect/schema/isInt'\n", 'checkOf.ts'),
      },
    ],
    tests,
  },
  {
    name: "check identity: a reader names a MetaKit check's identity",
    edits: [
      {
        file: './check-identity-boundary.test.ts',
        find,
        replace: reading("\nexport const id = 'metakit/text/noNul'\n", 'ops/textChecks.ts'),
      },
    ],
    tests,
  },
  {
    name: 'check identity: a reader compares against the constant that holds an identity',
    edits: [
      {
        file: './check-identity-boundary.test.ts',
        find,
        replace: reading(
          '\nexport const same = (id: string) => id === KEYED_ANNOTATION_KEY\n',
          'fnGuardPlan.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'check identity: a reader switches on the constant that holds an identity',
    edits: [
      {
        file: './check-identity-boundary.test.ts',
        find,
        replace: reading(
          '\nexport const sorted = (id: string) => { switch (id) { case INTEGER_CHECK_ID: return 1 } return 0 }\n',
          'prove/shape.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'check identity: a module is let hold identities that it does not',
    edits: [
      {
        file: './check-identity-boundary.test.ts',
        find: "  'domain/id.ts': 'defines the check it names (`Id.make`)',",
        replace:
          "  'domain/id.ts': 'defines the check it names (`Id.make`)',\n  'absence.ts': 'listed with no reason it holds one',",
      },
    ],
    tests,
  },
]
