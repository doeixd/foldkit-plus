/**
 * Mutation suite for Codex SQL & Drizzle soundness audit fixes (H1, H2, H3, M1, M2, M3, L1):
 * `pnpm mutate packages/metakit/test/soundness-sql-audit.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-sql-audit.test.ts']

export default [
  {
    name: 'H1: sqlBoolText emits TRUE/FALSE on SQLite instead of 1/0',
    edits: [
      {
        file: '../src/sqlPieces.ts',
        find: "  dialect === 'sqlite' ? (value ? '1' : '0') : value ? 'TRUE' : 'FALSE'",
        replace: "  value ? 'TRUE' : 'FALSE'",
      },
    ],
    tests,
  },
  {
    name: 'H1: sqlIsTrue emits IS TRUE on SQLite instead of IS 1',
    edits: [
      {
        file: '../src/sqlPieces.ts',
        find: "export const sqlIsBoolText = (dialect: SqlDialect, value: boolean, negated = false): string =>\n  ` IS ${negated ? 'NOT ' : ''}${sqlBoolText(dialect, value)}`",
        replace:
          "export const sqlIsBoolText = (_dialect: SqlDialect, value: boolean, negated = false): string =>\n  ` IS ${negated ? 'NOT ' : ''}${value ? 'TRUE' : 'FALSE'}`",
      },
    ],
    tests,
  },
  {
    name: 'H1: inlineLiteral ignores dialect and emits TRUE/FALSE on SQLite',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "  if (typeof value === 'boolean') return Result.succeed(sqlBoolText(dialect, value))",
        replace:
          "  if (typeof value === 'boolean') return Result.succeed(value ? 'TRUE' : 'FALSE')",
      },
    ],
    tests,
  },
  {
    name: 'H2: identKey skips ASCII case folding on SQLite',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "export const identKey = (name: string, dialect: SqlDialect): string =>\n  dialect === 'sqlite' ? foldAscii(name) : name",
        replace: 'export const identKey = (name: string, _dialect: SqlDialect): string => name',
      },
    ],
    tests,
  },
  {
    name: 'H2: selfAliases drops dialect argument from taken set',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: '  const taken = new Set(Array.from(tables, table => identKey(table, dialect)))',
        replace: '  const taken = new Set(tables)',
      },
    ],
    tests,
  },
  {
    name: 'H3: SqlStored.toUpdate drops hasWhereId from evidenceKey assumptions',
    edits: [
      {
        file: '../src/sqlStoredCompile.ts',
        find: "              hasWhereId: Option.isSome(whereIdField),\n              whereIdField: Option.getOrElse(whereIdField, () => ''),",
        replace: "              whereIdField: Option.getOrElse(whereIdField, () => ''),",
      },
    ],
    tests,
  },
  {
    name: 'M1: SqlStored.toWhere re-reads options.table during lowering instead of using snapshot',
    edits: [
      {
        file: '../src/sqlStoredCompile.ts',
        find: '            table: request.table,',
        replace: '            table: options?.table,',
      },
    ],
    tests,
  },
  {
    name: 'M1: snapshotRelations returns input without snapshotting table/foreignKey getters',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: '        const { table, foreignKey, key } = def\n        return [\n          rel,\n          {\n            table,\n            foreignKey: Array.isArray(foreignKey) ? [...foreignKey] : foreignKey,\n            ...(key === undefined ? {} : { key: Array.isArray(key) ? [...key] : key }),\n          },\n        ] as const',
        replace: '        return [rel, def] as const',
      },
    ],
    tests,
  },
  {
    name: 'M2: Drizzle aliasedCol falls back to sql.raw with column key instead of aliasedTableColumn',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: '  const aliasedCol = (col: SQLChunk, alias: string): SQLChunk =>\n    is(col, Column) ? aliasedTableColumn(col, alias) : col',
        replace:
          '  const aliasedCol = (col: SQLChunk, alias: string): SQLChunk =>\n    is(col, Column) ? sql.raw(`"${alias}"."${col.name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}"`) : col',
      },
    ],
    tests,
  },
  {
    name: 'M2: Drizzle root correlation uses aliasedCol with outerName dropping PG schema',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: "                            const right =\n                              piece.ofDepth === 'root'\n                                ? ownCols[i]!\n                                : aliasedCol(ownCols[i]!, targetAlias)",
        replace: '                            const right = aliasedCol(ownCols[i]!, targetAlias)',
      },
    ],
    tests,
  },
  {
    name: 'M3: quoteIdentFor allows embedded NUL in identifiers',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: '  if (hasNul(name)) {\n    return unsupported(\n      `${role} ${JSON.stringify(name)} holds a NUL character, which ${dialect} cannot represent as an identifier`,\n    )\n  }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'M3: quoteIdentFor allows lone surrogates in identifiers',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: '  if (holdsLoneSurrogate(name)) {\n    return unsupported(\n      `${role} ${JSON.stringify(name)} holds a lone surrogate, which ${dialect} drivers rewrite to U+FFFD`,\n    )\n  }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'M3: quoteIdentFor allows empty identifiers on Postgres',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: "  if (dialect === 'postgres' && name.length === 0) {\n    return unsupported(`${role} is empty, which Postgres rejects as a zero-length identifier`)\n  }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'L1: kindCheckPredicate drops finite range check',
    edits: [
      {
        file: '../src/sqlCheckExact.ts',
        find: "    case 'finite':\n      return Option.some(q`(${value} BETWEEN -${LARGEST} AND ${LARGEST})`)",
        replace: "    case 'finite':\n      return Option.none()",
      },
    ],
    tests,
  },
  {
    name: 'H1 follow-up: aggregatesSql emits IS TRUE / IS NOT TRUE on SQLite',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: "{ domain: 'boolean', settles: x => (postgres ? `(${x}) IS NOT TRUE` : `(${x}) IS NOT 1`) },",
        replace: "{ domain: 'boolean', settles: x => `(${x}) IS NOT TRUE` },",
      },
      {
        file: '../src/aggregatesSql.ts',
        find: "{ domain: 'boolean', settles: x => (postgres ? `(${x}) IS TRUE` : `(${x}) IS 1`) },",
        replace: "{ domain: 'boolean', settles: x => `(${x}) IS TRUE` },",
      },
    ],
    tests,
  },
]
