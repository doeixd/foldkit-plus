const tests = ['packages/metakit-drizzle/test/foreign.test.ts']

export default [
  {
    name: 'a foreign call renders its arguments before the lowering places them (#691)',
    edits: [
      {
        file: '../../metakit/src/operationSql.ts',
        find: 'const fragment = fn(...args.map(rawPiece))\n      return parenthesized(\n        fragment,\n        renderPieceWith(fragment, raw => render(raw as A), combine),',
        replace:
          'const fragment = fn(...args.map(rawPiece))\n      return parenthesized(\n        fragment,\n        Result.flatMap(Result.all(args.map(render)), rendered => renderPieceWith(fn(...rendered.map(rawPiece)), raw => Result.succeed(raw as S), combine)),',
      },
    ],
    tests,
  },
  {
    name: 'Drizzle SQL ignores its foreign lowerings',
    edits: [
      {
        file: '../../metakit/src/sqlWriter.ts',
        find: '        foreign: options.foreign,\n        relations: options.relations,',
        replace: '        relations: options.relations,',
      },
    ],
    tests,
  },
  {
    name: 'an aggregate renders its argument before the lowering places it (#691)',
    edits: [
      {
        file: '../../metakit/src/operationSql.ts',
        find: 'const fragment = fn(rawPiece(arg))\n      return parenthesized(\n        fragment,\n        renderPieceWith(fragment, raw => render(raw as A), combine),',
        replace:
          'const fragment = fn(rawPiece(arg))\n      return parenthesized(\n        fragment,\n        Result.flatMap(render(arg), rendered => renderPieceWith(fn(rawPiece(rendered)), raw => Result.succeed(raw as S), combine)),',
      },
    ],
    tests,
  },
]
