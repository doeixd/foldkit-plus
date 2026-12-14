/**
 * Mutation spec for `targetTable.ts` and `hostLaw.ts`:
 * `pnpm mutate packages/metakit/test/target-table-host-law.mutations.ts`.
 */
const tests = ['packages/metakit/test/target-table-host-law.test.ts']

export default [
  {
    name: 'Table.add skips duplicate key runtime guard',
    edits: [
      {
        file: '../src/targetTableBuilder.ts',
        find: `    if (Object.hasOwn(merged, key)) {\n      throw new Error(\`[metakit/targetTable] Table.add: duplicate key "\${key}"\`)`,
        replace: `    if (false && Object.hasOwn(merged, key)) {\n      throw new Error(\`[metakit/targetTable] Table.add: duplicate key "\${key}"\`)`,
      },
    ],
    tests,
  },
  {
    name: 'Table.seal skips missing key runtime guard',
    edits: [
      {
        file: '../src/targetTableBuilder.ts',
        find: `      if (missing.length > 0) {\n        missing.sort(byCodeUnits)`,
        replace: `      if (false && missing.length > 0) {\n        missing.sort(byCodeUnits)`,
      },
    ],
    tests,
  },
  {
    name: 'Table.seal does not sort keys canonically',
    edits: [
      {
        file: '../src/targetTableBuilder.ts',
        find: `    const keys = Object.freeze(Object.keys(acc).sort(byCodeUnits) as Array<Allowed>)`,
        replace: `    const keys = Object.freeze(Object.keys(acc) as Array<Allowed>)`,
      },
    ],
    tests,
  },
  {
    name: 'supportMatrix marks refused rows as supported',
    edits: [
      {
        file: '../src/targetTable.ts',
        find: `        refused.push(Object.freeze({ key, reason, fix }))\n        Object.defineProperty(byKey, key, {\n          value: 'refused',`,
        replace: `        refused.push(Object.freeze({ key, reason, fix }))\n        Object.defineProperty(byKey, key, {\n          value: 'supported',`,
      },
    ],
    tests,
  },
  {
    name: 'tableIdentity omits Lower row identity from digest payload',
    edits: [
      {
        file: '../src/targetTable.ts',
        find: `          identity: Option.isSome(identity) ? identity.value : null,`,
        replace: `          identity: null,`,
      },
    ],
    tests,
  },
  {
    name: 'tableIdentity omits Refuse row reason from digest payload',
    edits: [
      {
        file: '../src/targetTable.ts',
        find: `        payload.push({ key, kind: 'refuse', reason })`,
        replace: `        payload.push({ key, kind: 'refuse', reason: '' })`,
      },
    ],
    tests,
  },
  {
    name: 'hostedLaw ignores answer divergence and marks all calls agreed',
    edits: [
      {
        file: '../src/hostLaw.ts',
        find: `          if (answersAgree(expected, entry.answer)) {\n            agreed.push(entry.id)`,
        replace: `          if (true || answersAgree(expected, entry.answer)) {\n            agreed.push(entry.id)`,
      },
    ],
    tests,
  },
  {
    name: 'hostedLaw treats unexpected Unloadable as ok',
    edits: [
      {
        file: '../src/hostLaw.ts',
        find: `          ok: allowed && withinCeiling,`,
        replace: `          ok: true,`,
      },
    ],
    tests,
  },
  {
    name: 'hostedLaw skips missing call id check',
    edits: [
      {
        file: '../src/hostLaw.ts',
        find: `        for (const id of expectedById.keys()) {\n          if (!seen.has(id)) {\n            protocolIssues.push(Object.freeze({ _tag: 'MissingId', id }))\n          }\n        }`,
        replace: `        for (const id of expectedById.keys()) {\n          if (false && !seen.has(id)) {\n            protocolIssues.push(Object.freeze({ _tag: 'MissingId', id }))\n          }\n        }`,
      },
    ],
    tests,
  },
  {
    name: 'hostedLaw skips duplicate call id check',
    edits: [
      {
        file: '../src/hostLaw.ts',
        find: `          if (seen.has(entry.id)) {\n            protocolIssues.push(Object.freeze({ _tag: 'DuplicateId', id: entry.id }))\n            continue\n          }`,
        replace: `          if (false && seen.has(entry.id)) {\n            protocolIssues.push(Object.freeze({ _tag: 'DuplicateId', id: entry.id }))\n            continue\n          }`,
      },
    ],
    tests,
  },
]
