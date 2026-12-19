/**
 * Mutation spec for `@doeixd/metakit/migration` (Phases 1 & 2, W12 item 11):
 * `pnpm mutate packages/metakit/test/migration.mutations.ts`.
 */
const tests = ['packages/metakit/test/migration.test.ts']

export default [
  {
    name: 'redactedFlow allows redacted reads in guards',
    edits: [
      {
        file: '../src/redactedFlow.ts',
        find: `  if (Option.isSome(hit)) {\n    throw new Error(\n      \`[metakit] \${who}: \${clause} cannot read redacted place "\${hit.value.join('.')}"\`,\n    )\n  }`,
        replace: `  void hit`,
      },
    ],
    tests,
  },
  {
    name: 'redactedFlow allows redacted-to-plain flows in transforms',
    edits: [
      {
        file: '../src/redactedFlow.ts',
        find: `  if (Option.isSome(hit)) {\n    const targetName = hit.value.target.length === 0 ? '<root>' : hit.value.target.join('.')`,
        replace: `  if (false && Option.isSome(hit)) {\n    const targetName = hit.value.target.length === 0 ? '<root>' : hit.value.target.join('.')`,
      },
    ],
    tests,
  },
  {
    name: 'stopSegmentsAtRedacted fails to truncate at redacted ancestors',
    edits: [
      {
        file: '../src/redactedFlow.ts',
        find: `    if (next.some(isRedactedBranch) || next.length === 0) return segments.slice(0, i + 1)`,
        replace: `    if (next.length === 0) return segments.slice(0, i + 1)`,
      },
    ],
    tests,
  },
  {
    name: 'Migration.carry auto-carries ambiguous optionalKey + NullOr fields',
    edits: [
      {
        file: '../src/migrationMake.ts',
        find: `      if (toAbsence.forms.omitted && toAbsence.forms.null) {`,
        replace: `      if (false && toAbsence.forms.omitted && toAbsence.forms.null) {`,
      },
    ],
    tests,
  },
  {
    name: 'Migration.compose skips intermediate Schema compatibility check',
    edits: [
      {
        file: '../src/migrationMake.ts',
        find: `  if (m1.toSchema.ast !== m2.fromSchema.ast) {\n    throw new Error('[metakit] Migration.compose: m1.toSchema must match m2.fromSchema')\n  }`,
        replace: `  void m1.toSchema.ast`,
      },
    ],
    tests,
  },
  {
    name: 'mergeSuppliedSchemas skips incompatible overlapping supplied key check',
    edits: [
      {
        file: '../src/migrationAst.ts',
        find: `        if (!sameAst(existing, prop.type)) {\n          throw new Error(\n            \`[metakit] \${who}: overlapping supplied key "\${prop.name}" has incompatible Schemas\`,\n          )\n        }`,
        replace: `        void existing`,
      },
    ],
    tests,
  },
  {
    name: 'hardenSchema skips unwalkable Schema rejection',
    edits: [
      {
        file: '../src/migrationAst.ts',
        find: `  if (Option.isSome(problem)) {\n    throw new Error(\`[metakit] Migration: the \${role} Schema \${problem.value}\`)\n  }`,
        replace: `  void problem`,
      },
    ],
    tests,
  },
  {
    name: 'Migration.machine skips exact-origin preservation on upcast',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `        if (fromOrigin !== toOrigin) {\n          throw new Error(\n            \`[metakit] Migration.machine: arm "\${fromTag}" (\${fromOrigin}) cannot map to "\${toTag}" (\${toOrigin}); origin must be preserved\`,\n          )\n        }\n        if (Option.isNone(supplied)) {`,
        replace: `        void toOrigin\n        if (Option.isNone(supplied)) {`,
      },
    ],
    tests,
  },
  {
    name: 'Migration.machine skips missing arm exhaustiveness check',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `  for (const armTag of Object.keys(config.from.transitions)) {\n    if (!dispositions.has(armTag)) {\n      throw new Error(\`[metakit] Migration.machine: missing disposition for arm "\${armTag}"\`)\n    }\n  }`,
        replace: `  void Object.keys(config.from.transitions)`,
      },
    ],
    tests,
  },
  {
    name: 'Migration.retire accepts blank reasons',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `  if (reason.trim().length === 0) {\n    throw new Error('[metakit] Migration.retire: reason must be non-empty')\n  }`,
        replace: `  void reason`,
      },
    ],
    tests,
  },
  {
    name: 'Migration.run skips toHoldPlan held-form reconstruction',
    edits: [
      {
        file: '../src/migrationRun.ts',
        find: `  if (Option.isSome(migration.keeps.toHoldPlan)) {\n    held = migration.keeps.toHoldPlan.value.hold(rawOut)\n    if (Node.isRefusal(held)) return fail(MigrationWhy.Invalid({ at: [] }))\n  }`,
        replace: `  void migration.keeps.toHoldPlan`,
      },
    ],
    tests,
  },
  {
    name: 'Migration.run allows accessor descriptor on options.foreign',
    edits: [
      {
        file: '../src/migrationRun.ts',
        find: `  return hasOwn(descriptor, 'value')\n    ? Result.succeed(descriptor.value as ForeignImplementations | undefined)\n    : fail(MigrationWhy.Supplied({ at: [] }))`,
        replace: `  return Result.succeed(descriptor.value as ForeignImplementations | undefined)`,
      },
    ],
    tests,
  },
]
