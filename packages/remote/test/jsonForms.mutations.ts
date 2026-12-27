/**
 * The JSON form of Remote's Schemas, broken in turn:
 * `pnpm mutate packages/remote/test/jsonForms.mutations.ts`.
 */
const tests = ['packages/remote/test/jsonForms.test.ts']
const one = (name: string, file: string, find: string, replace: string, against = tests) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: against,
})

export default [
  one(
    "a row's values may hold anything",
    'runtimeJson.ts',
    'export const rowValues = Schema.JsonObject.pipe(',
    'export const rowValues = Values.pipe(',
  ),
  one(
    'a runtime value may be stored as anything',
    'runtimeJson.ts',
    'export const runtimeJson = Schema.Json.pipe(',
    'export const runtimeJson = Schema.Unknown.pipe(',
  ),
  one(
    'what is carried may be anything',
    'runtimeJson.ts',
    'export const carriedJson = SentJson.pipe(',
    'export const carriedJson = Schema.Unknown.pipe(',
  ),
  one(
    "a live event's Message has no form",
    'model.ts',
    'event: runtimeSchema',
    'event: Schema.Unknown',
  ),
  one("a list's page has no form", 'model.ts', 'page: runtimeSchema', 'page: Schema.Unknown'),
  one(
    'a refusal has no form',
    'wire.ts',
    'refusal: Schema.optional(carriedJson)',
    'refusal: Schema.optional(Schema.Unknown)',
  ),
  one(
    'a key left as undefined is refused as it arrives',
    'runtimeJson.ts',
    'export const carriedJson = SentJson.pipe(',
    'export const carriedJson = Schema.Json.pipe(',
  ),
  one(
    'a key left as undefined is sent as it is',
    'runtimeJson.ts',
    'if (held !== undefined) put(record',
    'put(record',
  ),
  one(
    'a walk has no JSON to draw',
    'walk.ts',
    'SchemaAST.isAny(ast) || isJson(ast)',
    'SchemaAST.isAny(ast)',
    ['packages/remote/test/walkStates.test.ts'],
  ),
]
