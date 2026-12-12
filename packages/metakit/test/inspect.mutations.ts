/**
 * Mutations proving the `Inspect` tests catch loose bounds, lost examples,
 * dropped domain annotations, schema-position rewrites, struct-level bound
 * tightening, dropped `$defs`, and unstripped `undefined`:
 *   `pnpm mutate packages/metakit/test/inspect.mutations.ts`
 */
const inspect = '../src/inspect.ts'
const inspectTests = ['packages/metakit/test/inspect.test.ts']

const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: inspect, find, replace }],
  tests: inspectTests,
})

export default [
  mutation(
    'an exclusive lower bound is overwritten, not tightened',
    'exclusiveMin: tighter(bounds.exclusiveMin, value, Math.max)',
    'exclusiveMin: Option.some(value)',
  ),
  mutation(
    'an exclusive upper bound is overwritten, not tightened',
    'exclusiveMax: tighter(bounds.exclusiveMax, value, Math.min)',
    'exclusiveMax: Option.some(value)',
  ),
  mutation(
    'an inclusive and an exclusive bound on one side are both kept',
    'const bounds = tightest(boundsAt(',
    'const bounds = (boundsAt(',
  ),
  mutation(
    "a NullOr member's own checks are not read",
    'const bounds = tightest(boundsAt(boundsAt(unbounded, ownRules, []), rules, at))',
    'const bounds = tightest(boundsAt(unbounded, rules, at))',
  ),
  mutation(
    'undefined stays a member of an optional field',
    'current.types.filter(t => !SchemaAST.isNull(t) && !SchemaAST.isUndefined(t))',
    'current.types.filter(t => !SchemaAST.isNull(t))',
  ),
  mutation(
    'empty examples array is surfaced as Option.some([]) instead of Option.none()',
    'return Array.isArray(direct) && direct.length > 0 ? Option.some(direct) : Option.none()',
    'return Array.isArray(direct) ? Option.some(direct) : Option.none()',
  ),
  mutation(
    'examples on check annotations are ignored',
    'if (Array.isArray(value) && value.length > 0) return Option.some(value)',
    'if (false && Array.isArray(value) && value.length > 0) return Option.some(value)',
  ),
  mutation(
    'metakit/domain is not normalized to x-metakit-domain',
    'if (!hasExplicitDomain) setOwn(out, JSON_SCHEMA_DOMAIN_KEY, entry)',
    'if (!hasExplicitDomain) setOwn(out, key, entry)',
  ),
  mutation(
    'allOf domain metadata is not surfaced on the field schema',
    "if (!Object.hasOwn(out, JSON_SCHEMA_DOMAIN_KEY) && Array.isArray(out['allOf'])) {",
    'if (false) {',
  ),
  mutation(
    'properties map keys are rewritten as schema annotations instead of preserved verbatim',
    'setOwn(out, key, normalizeSchemaMap(entry))',
    'setOwn(out, key, normalizeSchemaNode(entry))',
  ),
  mutation(
    'struct-level Expr.refine bounds are not merged onto property schemas',
    'if (rules.length > 0) applyStructBounds(root, schema.ast, rules, [])',
    'if (false && rules.length > 0) applyStructBounds(root, schema.ast, rules, [])',
  ),
  mutation(
    '$defs definitions are dropped from the JSON Schema output',
    'if (Object.keys(doc.definitions).length > 0) {',
    'if (false) {',
  ),
]
