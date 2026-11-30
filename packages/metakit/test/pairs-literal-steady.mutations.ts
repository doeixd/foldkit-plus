const tests = ['packages/metakit/test/pairs-literal-steady.test.ts']

export default [
  {
    name: 'steady: a literal set is trusted though evaluation would refuse it',
    edits: [
      {
        file: '../src/transitionWrites.ts',
        find: "setBodies(set).every(body => Node.$is('Path')(body) || Facts.cannotRefuse(body))",
        replace:
          "setBodies(set).every(body => Node.$is('Path')(body) || Node.$is('Lit')(body) || Facts.cannotRefuse(body))",
      },
    ],
    tests,
  },
]
