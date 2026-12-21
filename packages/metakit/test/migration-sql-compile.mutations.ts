/**
 * Mutation suite for W12 Item 11 Phase 5 (`sqlMigration.ts`,
 * `compileMigration.ts`, `migrationHash.ts`, `prove/diffDirection.ts`):
 * `pnpm mutate packages/metakit/test/migration-sql-compile.mutations.ts`.
 */
const tests = ['packages/metakit/test/migration-sql-compile.test.ts']

export default [
  {
    name: 'sqlMigration: dropping non-nullability check misses nullable-to-non-null NULLs (H6)',
    edits: [
      {
        file: '../src/sqlMigration.ts',
        find: '  for (const col of columns) {\n    if (!col.nullable) toFitParts.push(q`((${col.sql}) IS NOT NULL)`)\n  }',
        replace: '  for (const col of columns) {\n    void col\n  }',
      },
    ],
    tests,
  },
  {
    name: 'sqlMigration: dropping fromSchema checks in migrationPreflight misses invalid source rows',
    edits: [
      {
        file: '../src/sqlMigration.ts',
        find: '  if (snap.includeFromChecks) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'sqlMigration: dropping literalRules lets migrationUpdate write invalid literal tags',
    edits: [
      {
        file: '../src/sqlMigration.ts',
        find: '  const literals = literalRules(toRebuilt.ast)\n  toOmitted.push(...literals.omitted)\n  for (const [at, rule] of literals.rules) {',
        replace:
          '  const literals = literalRules(toRebuilt.ast)\n  toOmitted.push(...literals.omitted)\n  for (const [at, rule] of ([] as typeof literals.rules)) {',
      },
    ],
    tests,
  },
  {
    name: 'sqlMigration: dropping Schema.Redacted refusal allows SQL to read redacted fields (H5)',
    edits: [
      {
        file: '../src/sqlMigration.ts',
        find: '  if (Option.isSome(transformRedacted)) {\n    return Result.fail(\n      unsupportedError(\n        `${context}: transform reads redacted place "${transformRedacted.value.join(\'.\')}", which SQL refuses`,\n      ),\n    )\n  }\n  if (collectRedactedPaths(toRebuilt.ast, []).length > 0) {\n    return Result.fail(\n      unsupportedError(`${context}: target Schema contains Schema.Redacted, which SQL refuses`),\n    )\n  }',
        replace: '  void transformRedacted',
      },
      {
        file: '../src/sqlMigrationPrep.ts',
        find: '    if (isRedactedBranch(prop.type)) {\n      return Result.fail(\n        unsupportedError(\n          `${context}: Schema.Redacted field "${Path.format([...prefix, prop.name])}" cannot be lowered to SQL`,\n        ),\n      )\n    }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'sqlMigration: dropping exactCheck in migrationPreflight silently accepts unlowerable checks',
    edits: [
      {
        file: '../src/sqlMigration.ts',
        find: '...options),\n    exactCheck,',
        replace: '...options),\n    p => Result.succeed(p.sql),',
      },
    ],
    tests,
  },
  {
    name: 'sqlMigration: dropping isIdentityColumn filter sets unchanged columns in migrationUpdate',
    edits: [
      {
        file: '../src/sqlMigration.ts',
        find: '  const changed = prep.columns.filter(col => !isIdentityColumn(col))',
        replace: '  const changed = prep.columns',
      },
    ],
    tests,
  },
  {
    name: 'compileMigration: dropping when guard lets out-of-guard rows pass',
    edits: [
      {
        file: '../src/compileMigration.ts',
        find: "  const guardStage: ReadonlyArray<J.Statement> =\n    Node.$is('Lit')(whenNode) && whenNode.value === true",
        replace: '  const guardStage: ReadonlyArray<J.Statement> =\n    true',
      },
    ],
    tests,
  },
  {
    name: 'compileMigration: dropping toSchema written check returns invalid target values',
    edits: [
      {
        file: '../src/compileMigration.ts',
        find: "        J.when(J.not(J.member(J.name('checked'), 'ok')), [J.returns(J.name('checked'))]),",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'compileMigration: dropping supplied check accepts invalid supplied values',
    edits: [
      {
        file: '../src/compileMigration.ts',
        find: '  const suppliedStage: ReadonlyArray<J.Statement> = Option.match(suppliedPortable, {',
        replace:
          '  const suppliedStage: ReadonlyArray<J.Statement> = Option.match(Option.none<Option.Option<PortableCheck>>(), {',
      },
    ],
    tests,
  },
  {
    name: 'migrationHash: dropping ensures from migrationContract breaks contract hash sensitivity',
    edits: [
      {
        file: '../src/migrationHash.ts',
        find: '    return yield* hashed(domains.migrationContract, { executable, ensures })',
        replace:
          '    return yield* hashed(domains.migrationContract, { executable, ensures: null })',
      },
    ],
    tests,
  },
  {
    name: 'migrationHash: dropping commutes from machineMigrationContract breaks contract hash sensitivity',
    edits: [
      {
        file: '../src/migrationHash.ts',
        find: '    return yield* hashed(domains.machineMigrationContract, {\n      executable,\n      stateContract: stateHashes.contract,\n      commutes,\n    })',
        replace:
          '    return yield* hashed(domains.machineMigrationContract, {\n      executable,\n      stateContract: stateHashes.contract,\n      commutes: [],\n    })',
      },
    ],
    tests,
  },
  {
    name: 'diffDirection: omitting diff.affected misses Machine arm guard changes',
    edits: [
      {
        file: '../src/prove/diffDirection.ts',
        find: '    const candidateIds = [...new Set([...diff.changed, ...diff.affected])].sort(byCodeUnits)',
        replace: '    const candidateIds = [...diff.changed].sort(byCodeUnits)',
      },
    ],
    tests,
  },
  {
    name: 'compileMigration: a migration run in this process builds a plain Some',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: '  if (effect !== undefined) {\n    const out: object = create(effect.someProto)',
        replace:
          '  if (effect !== undefined && false) {\n    const out: object = create(effect.someProto)',
      },
    ],
    tests,
  },
  {
    name: 'compileMigration: a migration run in this process builds a plain None',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: "  effect !== undefined ? create(effect.noneProto) : { _tag: 'None' }",
        replace: "  effect === null ? create(effect) : { _tag: 'None' }",
      },
    ],
    tests,
  },
]
