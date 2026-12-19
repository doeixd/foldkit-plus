/**
 * Mutations of one writer per part of the model (`Machine.make` refusing a
 * parent's write inside a placed child's part).
 *   `pnpm mutate packages/metakit/test/one-writer.mutations.ts`
 */
const tests = ['packages/metakit/test/one-writer.test.ts']
const file = '../src/machineMake.ts'

export default [
  {
    name: "a parent's write inside a child is not refused",
    edits: [
      {
        file,
        find: '  const places = oneWriter(arms, stateSchema.ast, config.places)\n',
        replace: '  const places = config.places ?? []\n',
      },
    ],
    tests,
  },
  {
    name: 'resetting a child to its start is refused as a write inside it',
    edits: [
      {
        file,
        find: '        if (write.target.length > place.at.length) return true',
        replace: '        if (write.target.length >= place.at.length && !place.each) return true',
      },
    ],
    tests,
  },
  {
    name: "a patch of a row machine's rows is the parent's",
    edits: [
      {
        file,
        find: "!keepAllRows &&\n      rows.fold.id === 'keep' &&",
        replace: "!keepAllRows &&\n      (rows.fold.id === 'keep' || rows.fold.id === 'patch') &&",
      },
    ],
    tests,
  },
  {
    name: 'adding or removing rows is refused as a write inside them',
    edits: [
      {
        file,
        find: "!keepAllRows &&\n      rows.fold.id === 'keep' &&",
        replace: '!keepAllRows &&\n      false &&',
      },
    ],
    tests,
  },
  {
    name: "a child's own arm is refused at its own place",
    edits: [
      {
        file,
        find: 'Option.exists(own, mine => samePlacement(mine, place)) ||',
        replace: 'false ||',
      },
    ],
    tests,
  },
  {
    name: 'one machine placed at one part under two names is one writer',
    edits: [
      {
        file,
        find: 'placedBy.find(([by, earlier]) => by !== name && samePlacement(earlier, place))',
        replace: 'placedBy.find(() => false)',
      },
    ],
    tests,
  },
]
