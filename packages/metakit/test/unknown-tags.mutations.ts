/**
 * Mutations proving `unknown-tags.test.ts` catches a tag from outside that is
 * asked of a plain table, or dropped:
 *   `pnpm mutate packages/metakit/test/unknown-tags.mutations.ts`
 */
const tests = ['packages/metakit/test/unknown-tags.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    'a tag is any name the table answers to',
    'malformed.ts',
    "typeof tag !== 'string' || !hasOwn(table, tag)",
    "typeof tag !== 'string' || !(tag in table)",
  ),
  one(
    'a tag that is no string is read as one',
    'malformed.ts',
    "typeof tag !== 'string' || !hasOwn(table, tag)",
    '!hasOwn(table, String(tag))',
  ),
  one(
    'an unknown check is taken as it is',
    'listedChecks.ts',
    "throw unknownTag(tag, 'check', [...at, '_tag'])",
    'return check',
  ),
  one(
    'an unknown rule is taken as it is',
    'listedChecks.ts',
    "      entryOf(ruleKinds, copy._tag, 'rule of a check', [...at, 'rules', index, '_tag'])\n",
    '',
  ),
  one(
    'a node is built by whatever its tag finds',
    'interpreterLoad.ts',
    "entryOf(builders, entry._tag, 'entry of the table of nodes', tagAt)",
    'builders[entry._tag]',
  ),
  one(
    'an unknown requirement of a write is dropped',
    'interpreterLoad.ts',
    "    entryOf(requirements, copy._tag, 'requirement of a write', [...at, index, '_tag'])\n",
    '',
  ),
  one(
    'an unknown way to write an absence is taken',
    'interpreterLoad.ts',
    'if (!isAbsentWrite(write))',
    'if (false)',
  ),
  one(
    'an unknown form of absence is dropped',
    'interpreterLoad.ts',
    'if (unknown >= 0)',
    'if (false)',
  ),
  one(
    'an operator reference is read by whatever its tag finds',
    'artifactOpRef.ts',
    "entryOf(refNames, ref._tag, 'operator reference', [...at, '_tag'])",
    'refNames[ref._tag]',
  ),
  one(
    'load throws what it should answer',
    'malformed.ts',
    'if (error instanceof MalformedDefinition) return Result.fail(error)\n',
    '',
  ),
  {
    name: 'the reference runner takes an inherited member for an arm',
    edits: [
      {
        file: '../src/historyRunner.ts',
        find: `Object.hasOwn(machine.transitions, tag) ? machine.transitions[tag] : undefined
        ) as Transition<unknown, unknown, unknown, unknown> | undefined
        if (arm === undefined) continue
        const hashed`,
        replace: `machine.transitions[tag]
        ) as Transition<unknown, unknown, unknown, unknown> | undefined
        if (arm === undefined) continue
        const hashed`,
      },
    ],
    tests,
  },
  {
    name: 'the runner of a host takes an inherited member for an arm',
    edits: [
      {
        file: '../src/historyRunner.ts',
        find: `Object.hasOwn(machine.transitions, tag) ? machine.transitions[tag] : undefined
        ) as Transition<unknown, unknown, unknown, unknown> | undefined
        if (arm === undefined) continue
        const inputRedacted`,
        replace: `machine.transitions[tag]
        ) as Transition<unknown, unknown, unknown, unknown> | undefined
        if (arm === undefined) continue
        const inputRedacted`,
      },
    ],
    tests,
  },
]
