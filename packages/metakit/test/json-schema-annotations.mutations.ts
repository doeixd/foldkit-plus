/**
 * Mutations proving `json-schema-annotations.test.ts` catches any dropped
 * `toJsonSchema` callback, scalar bound, approximation flag, or domain metadata:
 *   `pnpm mutate packages/metakit/test/json-schema-annotations.mutations.ts`
 */
const tests = ['packages/metakit/test/json-schema-annotations.test.ts']

const mut = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mut(
    'Expr.refine omits toJsonSchema callback',
    '../src/exprRefine.ts',
    '    const annotations: Record<string, unknown> = {\n      [REFINEMENT_ANNOTATION_KEY]: exprNode,\n      toJsonSchema: jsonSchemaForRefine(exprNode),\n    }',
    '    const annotations: Record<string, unknown> = {\n      [REFINEMENT_ANNOTATION_KEY]: exprNode,\n    }',
  ),
  mut(
    'Expr.refine drops ord.gte minimum bound',
    '../src/exprRules.ts',
    "    if (opId === 'ord.gte') return ['minimum', value]",
    "    if (opId === 'ord.gte') return undefined",
  ),
  mut(
    'Expr.refine drops ord.lt exclusiveMaximum bound',
    '../src/exprRules.ts',
    "    if (opId === 'ord.lt') return ['exclusiveMaximum', value]",
    "    if (opId === 'ord.lt') return undefined",
  ),
  mut(
    'Expr.refine ignores flipped literal-on-left bounds',
    '../src/exprRules.ts',
    "    if (opId === 'ord.lte') return ['minimum', value]",
    "    if (opId === 'ord.lte') return undefined",
  ),
  mut(
    'Expr.refine fails to tighten lower bounds when both minimum and exclusiveMinimum exist',
    '../src/exprRules.ts',
    '    if (exclusiveMinimum >= minimum) minimum = undefined',
    '    if (exclusiveMinimum >= minimum) exclusiveMinimum = undefined',
  ),
  mut(
    'Expr.refine marks mixed non-bound conjunction as exact instead of approximate',
    '../src/exprRules.ts',
    '    if (bound === undefined) {\n      exact = false\n      continue\n    }',
    '    if (bound === undefined) {\n      continue\n    }',
  ),
  mut(
    'Id.make omits toJsonSchema callback',
    '../src/domain/id.ts',
    '      expected: `${entity} identifier`,\n      toJsonSchema: () => [{}, true],',
    '      expected: `${entity} identifier`,',
  ),
  mut(
    'Text.schema omits toJsonSchema callback',
    '../src/domain/text.ts',
    "      expected: 'text without a NUL character',\n      toJsonSchema: () => [{}, true],",
    "      expected: 'text without a NUL character',",
  ),
  mut(
    'Ordinal.schema omits toJsonSchema callback',
    '../src/domain/ordinal.ts',
    "      expected: 'base-62 ordinal key',\n      toJsonSchema: () => ({ pattern: '^[0-9A-Za-z]+$' }),",
    "      expected: 'base-62 ordinal key',",
  ),
]
