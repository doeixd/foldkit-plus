/**
 * Reading a Schema into a `Check` (`valueCheck.ts`), once, when a transition
 * is built: what `Schema.is` tests, written as plain data the step reads with
 * `admits`. A part the vocabulary cannot state keeps the test `Schema.is`
 * makes of it, held as `Check.Tested`, so the step imports no Schema either way.
 */
import { Exit, Option, Schema, SchemaAST, SchemaParser } from 'effect'
import { optionInner } from './absenceShape.js'
import {
  isKeyedCheckId,
  keyedListOf,
  ownValue,
  SET_ANNOTATION_KEY,
  setListOf,
} from './pathSchema.js'
import { flatChecks } from './flatChecks.js'
import {
  NumericCheck,
  readNumericCheck,
  readTextCheck,
  TextCheck,
  WELL_FORMED_ID,
} from './schemaNumericChecks.js'
import { rebuiltType } from './schemaRebuild.js'
import { Check, Rule } from './valueCheck.js'
import { precedes } from './wholeCheckPath.js'

type Kind = 'number' | 'text' | 'list'

/** The `id` of a check's own `representation` annotation, read by own keys only. */
const representationId = (check: SchemaAST.Check<unknown>): unknown =>
  ownValue(ownValue(check.annotations, 'representation'), 'id')

/** The rules one identified check states for a value of `kind`; none where it has no identity this vocabulary reads. */
const rulesOfCheck = (
  check: SchemaAST.Check<unknown>,
  kind: Kind,
): Option.Option<ReadonlyArray<Rule>> => {
  if (kind === 'number') {
    return Option.flatMap(readNumericCheck(check), numeric =>
      NumericCheck.$match(numeric, {
        Kind: ({ kind: sort }) => Option.some([sort === 'int' ? Rule.Int() : Rule.Finite()]),
        Bound: ({ comparison, value }) =>
          Option.some([
            comparison === '>' || comparison === '>='
              ? Rule.Min({ bound: value, exclusive: comparison === '>' })
              : Rule.Max({ bound: value, exclusive: comparison === '<' }),
          ]),
        Between: ({ min, max, exclusiveMin, exclusiveMax }) =>
          Option.some([
            Rule.Min({ bound: min, exclusive: exclusiveMin }),
            Rule.Max({ bound: max, exclusive: exclusiveMax }),
          ]),
        Refused: () => Option.none(),
      }),
    )
  }
  if (kind === 'text' && representationId(check) === WELL_FORMED_ID) {
    // Unicode mode treats a valid surrogate pair as one code point.
    return Option.some([Rule.Pattern({ source: String.raw`^[^\uD800-\uDFFF]*$`, flags: 'u' })])
  }
  return Option.flatMap(readTextCheck(check), text =>
    TextCheck.$match(text, {
      Length: ({ min, max }) =>
        Option.some([
          ...Option.toArray(Option.map(min, length => Rule.MinLength({ length }))),
          ...Option.toArray(Option.map(max, length => Rule.MaxLength({ length }))),
        ]),
      Pattern: ({ source, flags }) =>
        kind === 'list' ? Option.none() : Option.some([Rule.Pattern({ source, flags })]),
      NoNul: () => (kind === 'list' ? Option.none() : Option.some([Rule.NoNul()])),
    }),
  )
}

/** Every rule `checks` state for a value of `kind`; none where one of them has no identity this vocabulary reads. */
const rulesOf = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  kind: Kind,
): Option.Option<ReadonlyArray<Rule>> =>
  Option.map(Option.all(flatChecks(checks).map(check => rulesOfCheck(check, kind))), rules =>
    rules.flat(),
  )

/** Effect's default parse options with no prototype, so no key on `Object.prototype` is read as one. */
const parseOptions: SchemaAST.ParseOptions = Object.freeze(Object.create(null)) // at load

/** A check with no plain form: Effect's type-side parse of the value, as `Schema.is` asks, with `parseOptions`. */
const tested = (ast: SchemaAST.AST): Check => {
  // cast: a type side asks no service; one that does fails its parse, which refuses the value
  const parse = SchemaParser.decodeUnknownExit(
    Schema.make(ast) as Schema.ConstraintDecoder<unknown, never>,
    parseOptions,
  )
  return Check.Tested({ test: value => Exit.isSuccess(parse(value)) })
}

const unchecked = (ast: SchemaAST.AST, check: () => Check): Check =>
  flatChecks(ast.checks).length === 0 ? check() : tested(ast)

const byName = (a: SchemaAST.PropertySignature, b: SchemaAST.PropertySignature): number =>
  precedes(a.name, b.name) ? -1 : precedes(b.name, a.name) ? 1 : 0

const read = (ast: SchemaAST.AST): Check => {
  const known = memo.get(ast)
  if (known !== undefined) return known
  const made = readNew(ast)
  memo.set(ast, made)
  return made
}

/**
 * A list as a `Check.List`; `keyed` names the key field of a keyed list's list, whose uniqueness
 * check the `Keyed` holds by construction and which therefore states no rule.
 */
const readList = (
  ast: SchemaAST.Arrays,
  keyed: Option.Option<{ readonly field: string; readonly selected: boolean }>,
): Check => {
  if (ast.rest.some(SchemaAST.isOptional)) return tested(ast)
  const checks = flatChecks(ast.checks).filter(check => !isKeyedCheckId(representationId(check)))
  return Option.match(rulesOf(checks, 'list'), {
    onNone: () => tested(ast),
    onSome: rules =>
      Check.List({
        ...Option.match(keyed, {
          onNone: () => ({}),
          onSome: ({ field, selected }) =>
            selected ? { keyed: field, selected: true as const } : { keyed: field },
        }),
        elements: ast.elements.map(element => ({
          check: read(element),
          optional: SchemaAST.isOptional(element),
        })),
        rest: ast.rest.map(read),
        rules,
      }),
  })
}

const readNew = (ast: SchemaAST.AST): Check => {
  if (SchemaAST.isDeclaration(ast)) {
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) return readList(keyed.value.list, keyed)
    // Asked only of a `Sets.of` declaration: `setListOf` refuses a raw `Schema.ReadonlySet`, which stays a test.
    const set =
      ownValue(ast.annotations, SET_ANNOTATION_KEY) === undefined ? Option.none() : setListOf(ast)
    if (Option.isSome(set)) {
      // Effect's parse of a `Schema.ReadonlySet` takes a `Set` whose elements parse as the element's list.
      const element = set.value.element
      return unchecked(ast, () => Check.Set({ element: read(SchemaAST.toType(element)) }))
    }
    return Option.match(optionInner(ast), {
      onNone: () => tested(ast),
      onSome: inner => unchecked(ast, () => Check.Option({ value: read(inner) })),
    })
  }
  if (SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)) {
    return unchecked(ast, () => Check.Anything())
  }
  if (SchemaAST.isNever(ast)) return Check.Union({ members: [] })
  if (SchemaAST.isNull(ast)) return unchecked(ast, () => Check.Literals({ values: [null] }))
  if (SchemaAST.isUndefined(ast))
    return unchecked(ast, () => Check.Literals({ values: [undefined] }))
  if (SchemaAST.isBoolean(ast))
    return unchecked(ast, () => Check.Literals({ values: [true, false] }))
  if (SchemaAST.isLiteral(ast))
    return unchecked(ast, () => Check.Literals({ values: [ast.literal] }))
  if (SchemaAST.isEnum(ast)) {
    return unchecked(ast, () => Check.Literals({ values: ast.enums.map(([, value]) => value) }))
  }
  if (SchemaAST.isNumber(ast)) {
    return Option.match(rulesOf(ast.checks, 'number'), {
      onNone: () => tested(ast),
      onSome: rules => Check.Number({ rules }),
    })
  }
  if (SchemaAST.isString(ast)) {
    return Option.match(rulesOf(ast.checks, 'text'), {
      onNone: () => tested(ast),
      onSome: rules => Check.Text({ rules }),
    })
  }
  if (SchemaAST.isObjects(ast)) {
    const names = ast.propertySignatures.map(property => property.name)
    if (ast.indexSignatures.length > 0 || names.some(name => typeof name !== 'string')) {
      return tested(ast)
    }
    return unchecked(ast, () =>
      Check.Struct({
        // By name in code-unit order, so a reader that reports a struct's first failing field
        // reports its least, whatever order the fields were declared in, which no hash reads.
        fields: [...ast.propertySignatures].sort(byName).map(property => ({
          name: String(property.name),
          check: read(property.type),
          optional: SchemaAST.isOptional(property.type),
        })),
      }),
    )
  }
  if (SchemaAST.isArrays(ast)) return readList(ast, Option.none())
  if (SchemaAST.isUnion(ast) && ast.options?.mode !== 'oneOf') {
    return unchecked(ast, () => Check.Union({ members: ast.types.map(read) }))
  }
  return tested(ast)
}

const memo = new WeakMap<SchemaAST.AST, Check>() // state: one AST's check, kept once read (an AST never changes); it dies with the AST

/**
 * What `schema`'s decoded side admits, as a `Check`: `admits(checkOf(S), v)`
 * is `Schema.is(S)(v)` with each identified check the one its identity names
 * (`schemaRebuild.ts`), as the Schema's interface reads it, so a filter that
 * claims an identity it does not test is read, and tested, as the one it
 * claims. Throws, naming the id, for a check MetaKit cannot rebuild.
 */
export const checkOf = (schema: Schema.Top): Check => read(rebuiltType(schema.ast))
