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
  {
    name: 'Drizzle SQL ignores its foreign lowerings',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: '  const foreign = options.foreign ?? lowerings()',
        replace: '  const foreign = lowerings()',
      },
    ],
    tests,
  },
  {
    name: 'an aggregate renders its argument before the lowering places it (#691)',
    edits: [
      {
        file: '../src/operationSql.ts',
        find: 'renderPieceWith(fn(rawPiece(arg)), raw => render(raw as A), combine),',
        replace:
          'Result.flatMap(render(arg), rendered => renderPieceWith(fn(rawPiece(rendered)), raw => Result.succeed(raw as S), combine)),',
      },
    ],
    tests,
  },
]
