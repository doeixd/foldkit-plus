/**
 * Mutations for correlated body reads and nested related folds across SQL text,
 * Drizzle, SQL lowering/refusal, and partial evaluation (`Expr.judge`).
 * `pnpm mutate packages/metakit-drizzle/test/relation-correlated.mutations.ts`
 */
const tests = ['packages/metakit-drizzle/test/relation-correlated.test.ts']

export default [
  {
    name: 'an outer column inside a subquery is left unqualified',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: 'row: scopes.length > 0 ? SqlRow.Outer() : SqlRow.Own()',
        replace: 'row: SqlRow.Own()',
      },
    ],
    tests,
  },
  {
    name: 'a related row is always the innermost one',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: 'const scope = scopes[scopes.length - 1 - depth]',
        replace: 'const scope = scopes[scopes.length - 1]',
      },
    ],
    tests,
  },
  {
    name: 'nested rows are joined to the outer table',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: ': scopes[scopes.length - 1 - piece.ofDepth]\n',
        replace: ': { table: root, row: SqlRow.Outer() }\n',
      },
    ],
    tests,
  },
  {
    name: 'a subquery is named after its table',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: 'const alias = freshAlias()',
        replace: "const alias = table === root ? freshAlias() : (table.name ?? '')",
      },
    ],
    tests,
  },
  {
    name: 'a nested relation’s key is looked up in the outer table',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: '[exact(target.table.table.id(',
        replace: '[exact(root.table.id(',
      },
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: 'exact(target.table.table.named(key, `${role} key`))',
        replace: 'exact(root.table.named(key, `${role} key`))',
      },
    ],
    tests,
  },
  {
    name: 'sqlLowering emits lexical depth for outer-bound Piece.Each',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: `            : Result.succeed(sourced(eachPiece(segments, scopes.length - 1 - idx), current))`,
        replace: `            : Result.succeed(sourced(eachPiece(segments, 0), current))`,
      },
    ],
    tests,
  },
  {
    name: 'sqlRelatedRows records lexical ofDepth for bound nested Rows source',
    edits: [
      {
        file: '../../metakit/src/sqlRelatedRows.ts',
        find: `          ofDepth: scopes.length - 1 - idx,`,
        replace: `          ofDepth: 'root' as const,`,
      },
    ],
    tests,
  },
  {
    name: 'sqlRefusal passes enclosing scopes to relatedRows for nested folds under absorbing ops',
    edits: [
      {
        file: '../../metakit/src/sqlRefusal.ts',
        find: `  const related = relatedRows(rows, ctx.rowPrefix, ctx.scopes ?? [])`,
        replace: `  const related = relatedRows(rows, ctx.rowPrefix, [])`,
      },
    ],
    tests,
  },
  {
    name: 'partialRows reads bound parent slot in partialEnv so Expr.judge decides nested related folds',
    edits: [
      {
        file: '../../metakit/src/ops/partialRows.ts',
        find: '          return Option.flatMap(lookup(related.of), row =>',
        replace:
          '          return Option.flatMap(related.of.bound === undefined ? lookup(related.of) : Option.none(), row =>',
      },
    ],
    tests,
  },
]
