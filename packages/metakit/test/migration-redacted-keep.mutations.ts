/**
 * Mutation spec for `Migration.keep` redacted-flow preservation:
 * `pnpm mutate packages/metakit/test/migration-redacted-keep.mutations.ts`.
 */
const tests = ['packages/metakit/test/migration-redacted-keep.test.ts']

export default [
  {
    name: 'assertIdentityRedactedPreserved skips check completely',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `  if (Option.isNone(fromSchema) || Option.isNone(toSchema)) return\n  const fromAst = SchemaAST.toType(fromSchema.value.ast)`,
        replace: `  if (true || Option.isNone(fromSchema) || Option.isNone(toSchema)) return\n  const fromAst = SchemaAST.toType(fromSchema.value.ast)`,
      },
    ],
    tests,
  },
  {
    name: 'assertIdentityRedactedPreserved allows redacted field to flow into plain target',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `    if (!isRedactedTarget(toAst, targetPath)) {`,
        replace: `    if (false && !isRedactedTarget(toAst, targetPath)) {`,
      },
    ],
    tests,
  },
  {
    name: 'assertIdentityRedactedPreserved forgets to strip root segment before checking targetPath',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `    const targetPath = sourcePath.slice(1)`,
        replace: `    const targetPath = sourcePath`,
      },
    ],
    tests,
  },
  {
    name: 'assertIdentityRedactedPreserved drops identical-AST fast path for wildcard redacted places',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `  if (areSame(fromAst, toAst)) return`,
        replace: `  if (false && areSame(fromAst, toAst)) return`,
      },
    ],
    tests,
  },
  {
    name: 'assertIdentityRedactedPreserved always reports <root> instead of targetPath',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `      const targetName = targetPath.length === 0 ? '<root>' : targetPath.join('.')`,
        replace: `      const targetName = '<root>'`,
      },
    ],
    tests,
  },
]
