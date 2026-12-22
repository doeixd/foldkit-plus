/**
 * Mutations for `test/schema-rebuild-revivers.test.ts`: every drift between
 * `schemaRebuild.ts` and Effect's `SchemaRepresentation` check revivers —
 * missing id, extra id, wrong check semantics, weaker payload validation, or
 * re-importing `SchemaRepresentation` — must fail the parity suite.
 */
const tests = ['packages/metakit/test/schema-rebuild-revivers.test.ts']

const one = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/schemaRebuild.ts', find, replace }],
  tests,
})

export default [
  one('drop an Effect standard check reviver from schemaRebuild', '      Schema.isAscii,\n', ''),
  one(
    'add an extra Effect check id not in Effect SchemaRepresentation',
    '    patternReviver,\n',
    "    patternReviver,\n    makeReviver('effect/schema/isExtra', Schema.Null, () => Schema.isInt()),\n",
  ),
  one(
    'ignore UUID version in uuidReviver',
    'Schema.isUUID(payload.version ?? undefined, annotations)',
    'Schema.isUUID(undefined, annotations)',
  ),
  one(
    'drop canonical RegExp validation in patternPayload',
    'return regExp.source === payload.source && regExp.flags === payload.flags',
    'return true',
  ),
  one(
    'drop exclusiveMinimum from betweenR payload schema',
    '      exclusiveMinimum: optionalTrue,\n',
    '',
  ),
  one(
    'short-circuit bad payload error message',
    'throw new Error(`[metakit] the check ${id} holds a payload its reviver refuses`)',
    'throw new Error(`[metakit] bad payload for ${id}`)',
  ),
  one(
    'short-circuit unknown check id error message',
    "`[metakit] the check ${String(id)} cannot be rebuilt: a check runs as the check its identity names, and MetaKit rebuilds Effect's standard checks and its own`",
    '`[metakit] unknown check ${String(id)}`',
  ),
  {
    name: 're-import SchemaRepresentation in schemaRebuild.ts',
    edits: [
      {
        file: './schema-rebuild-revivers.test.ts',
        find: "const source = readFileSync(new URL('../src/schemaRebuild.ts', import.meta.url), 'utf8')",
        replace:
          "const source = readFileSync(new URL('../src/schemaRebuild.ts', import.meta.url), 'utf8') + \"\\nimport { SchemaRepresentation } from 'effect'\\n\"",
      },
    ],
    tests,
  },
]
