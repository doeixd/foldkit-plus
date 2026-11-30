const tests = ['packages/metakit/test/foreign.test.ts']

export default [
  {
    name: 'a foreign call renders its arguments before the lowering places them (#691)',
    edits: [
      {
        file: '../src/operationSql.ts',
        find: 'renderPieceWith(fn(...args.map(rawPiece)), raw => render(raw as A), combine),',
        replace:
          'Result.flatMap(Result.all(args.map(render)), rendered => renderPieceWith(fn(...rendered.map(rawPiece)), raw => Result.succeed(raw as S), combine)),',
      },
    ],
    tests,
  },
]
