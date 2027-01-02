const tests = ['packages/metakit/test/place-guide-data.test.ts']
const data = '../src/placeGuideData.ts'

export default [
  {
    name: 'a set check asks a proxy for its prototype outside the snapshot',
    edits: [
      {
        file: '../src/valueAdmits.ts',
        find: 'const { prototypeOf } = shape',
        replace: 'const { prototypeOf } = directShape',
      },
    ],
    tests,
  },
  {
    name: 'the data lets a place that mixes an Option and a record like one be read',
    edits: [{ file: data, find: 'if (mixed !== undefined) {', replace: 'if (false) {' }],
    tests,
  },
  {
    name: 'an Option’s place is read as what stands beside it',
    edits: [
      {
        file: data,
        find: "return { _tag: 'Option', inner: refOf(parts.inner) }",
        replace: "return { _tag: 'Scalar' }",
      },
    ],
    tests,
  },
  {
    name: 'the last elements of a tuple are read as its middle ones',
    edits: [{ file: data, find: 'after: after.map(refOf),', replace: 'after: [],' }],
    tests,
  },
  {
    name: 'every key of a record of several dictionaries falls under the first',
    edits: [
      {
        file: data,
        find: '  key: keyCheckOf,',
        replace: '  key: () => Option.some(null),',
      },
    ],
    tests,
  },
  {
    name: 'a class is sent as data, and its instance is not asked for',
    edits: [
      { file: data, find: 'if (entry.admits !== undefined) return Option.none()', replace: '' },
    ],
    tests,
  },
]
