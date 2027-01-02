/**
 * #776's redaction of a machine start broken in turn:
 * `pnpm mutate packages/metakit/test/redacted-start.mutations.ts` checks that
 * a test fails for every one.
 */
const tests = ['packages/metakit/test/redacted-start.test.ts']

export default [
  {
    name: 'the start is written through Effect’s own JSON codec',
    edits: [
      {
        file: '../src/definitionHash.ts',
        find: 'Schema.encodeUnknownResult(redactedJson(machine.stateSchema))(start)',
        replace:
          'Schema.encodeUnknownResult(Schema.toCodecJson(Schema.toType(machine.stateSchema)))(start) as never',
      },
    ],
    tests,
  },
  {
    name: 'the marker writes the plain value',
    edits: [
      {
        file: '../src/redactedJson.ts',
        find: 'import { type Redacted, Schema',
        replace: 'import { Redacted, Schema',
      },
      {
        file: '../src/redactedJson.ts',
        find: 'const markerLink = Schema.link<Redacted.Redacted<unknown>>()(Marker, {',
        replace:
          'const markerLink = Schema.link<Redacted.Redacted<unknown>>()(Schema.Unknown as never, {',
      },
      {
        file: '../src/redactedJson.ts',
        find: 'encode: SchemaGetter.transform(() => REDACTED_MARKER),',
        replace: 'encode: SchemaGetter.transform(Redacted.value as never),',
      },
    ],
    tests,
  },
  {
    name: 'no node is recognised as redacted',
    edits: [
      {
        file: '../src/wholeCheckForms.ts',
        find: "representationOf(ast) === 'effect/schema/Redacted'",
        replace: "representationOf(ast) === 'effect/schema/Redacted!'",
      },
    ],
    tests,
  },
  {
    name: 'only a redacted root is marked',
    edits: [
      {
        file: '../src/redactedJson.ts',
        find: "'recur' in ast ? (ast as unknown as Recurs).recur(mark) : ast,",
        replace: 'ast,',
      },
    ],
    tests,
  },
  {
    name: 'every declaration is marked',
    edits: [
      {
        file: '../src/redactedJson.ts',
        find: 'const made: SchemaAST.AST = isRedactedForm(ast)',
        replace: 'const made: SchemaAST.AST = SchemaAST.isDeclaration(ast)',
      },
    ],
    tests,
  },
]
