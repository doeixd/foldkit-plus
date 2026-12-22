/**
 * The input of a transition `Machine.each` places: the child's input with the
 * row's key beside its fields, or, where the child's input already declares a
 * field named like the key (whether its own or from an inner `Machine.each`),
 * the key beside the child's whole input under `input`, so both stay
 * independently addressable and every field check is kept. `machineEach.ts`
 * lifts the rest.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { admittedBy } from './acceptedBy.js'
import { checkOf } from './checkOf.js'
import { handedAsHeld } from './handedOver.js'
import type { Keyed, KeyedBy } from './keyedList.js'
import * as Node from './node.js'
import { makeOp } from './ops/rec.js'
import * as Path from './path.js'
import { readForms } from './pathSchema.js'
import { Segment } from './storedPath.js'
import type { RecordedValueAdmission } from './transitionRecorded.js'
import type { Accepts, Keeps } from './transitionShape.js'
import { Check } from './valueCheck.js'
import { checkerOf, type WholeCheck, WholeFailure } from './wholeCheck.js'

/** What `Machine.each` accepts as its list: a path to a keyed list in a parent state, or a keyed list Schema for a state member. */
export type EachTarget = Path.Path<never, ReadonlyArray<unknown>> | Schema.Top

/** The key a list Schema declares with `Arr.keyed`, or `never` for a list that declares none. */
type KeyOfList<L extends Schema.Top> = L['Type'] extends Keyed<unknown, infer K> ? K : never

/** The row of a list Schema. */
type RowOfList<L extends Schema.Top> =
  L['Type'] extends Keyed<infer Row, string>
    ? Row
    : L['Type'] extends ReadonlyArray<infer Row>
      ? Row
      : never

/** The key a list (Path or Schema) declares with `Arr.keyed`, or `never` where it declares none. */
export type KeyOfTarget<L extends EachTarget> =
  L extends Path.Path<never, infer A>
    ? typeof KeyedBy extends keyof A
      ? Exclude<A[typeof KeyedBy], undefined> extends infer K extends string
        ? string extends K
          ? never
          : K
        : never
      : never
    : L extends Schema.Top
      ? KeyOfList<L>
      : never

/** The row of a list (Path or Schema). */
export type RowOfTarget<L extends EachTarget> =
  L extends Path.Path<never, ReadonlyArray<infer Row>>
    ? Row
    : L extends Schema.Top
      ? RowOfList<L>
      : never

/** The outer state a list Path reads from. */
export type OuterOfPath<L> = L extends Path.Path<infer Outer, unknown> ? Outer : never

/** What a list with no declared key is told where `Machine.each` is called: the brand names the fix. */
export type KeyedList<K> = [K] extends [never]
  ? { readonly 'Machine.each places a machine over a list declared with Arr.keyed': never }
  : unknown

/** Flatten an intersection of plain object types so hover and declarations show one object type. */
type Flat<T> = T extends unknown ? { [K in keyof T]: T[K] } : never

/**
 * A placed transition's input, for a child transition `T` taking `Input`:
 * the child's input with the row's key beside its fields, or, where `Input`
 * already declares a field named `KeyField` (from an inner `Machine.each` at
 * any depth or from the child's own input), the key beside the child's whole
 * input under `input`.
 */
export type KeyedInput<T, Input, KeyField extends string, KeyValue> = [Input] extends [never]
  ? Flat<Input & { readonly [P in KeyField]: KeyValue }>
  : [KeyField] extends [keyof Input]
    ? Flat<{ readonly [P in KeyField]: KeyValue } & { readonly input: Input }>
    : Flat<Input & { readonly [P in KeyField]: KeyValue }>

const unwrapStruct = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  for (;;) {
    if (SchemaAST.isSuspend(current)) {
      current = current.thunk()
      continue
    }
    if (SchemaAST.isUnion(current) && current.types.length === 1) {
      current = current.types[0]!
      continue
    }
    return current
  }
}

/** The property `key` of the struct (or single-member union) `ast`, where it has one. */
export const keyPropertyOf = (
  ast: SchemaAST.AST,
  key: string,
): Option.Option<SchemaAST.PropertySignature> => {
  const unwrapped = unwrapStruct(ast)
  if (!SchemaAST.isObjects(unwrapped)) return Option.none()
  const found = unwrapped.propertySignatures.find(property => property.name === key)
  return found === undefined ? Option.none() : Option.some(found)
}

const sortFields = <F extends { readonly name: string }>(
  fields: ReadonlyArray<F>,
): ReadonlyArray<F> => [...fields].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

const guideSchemaOf = (check: Check): Schema.Top => {
  switch (check._tag) {
    case 'Struct':
      return Schema.Struct(
        Object.fromEntries(
          check.fields.map(field => [
            field.name,
            field.optional
              ? Schema.optionalKey(guideSchemaOf(field.check))
              : guideSchemaOf(field.check),
          ]),
        ),
      )
    case 'Anything':
    case 'Literals':
    case 'Number':
    case 'Text':
    case 'List':
    case 'Union':
    case 'Option':
    case 'Set':
    case 'Tested':
      return Schema.Unknown
    default:
      return check satisfies never
  }
}

const underField = (name: string, failure: WholeFailure): WholeFailure =>
  WholeFailure.$match(failure, {
    Invalid: ({ at }) => WholeFailure.Invalid({ at: [Segment.Field({ name }), ...at] }),
    Unreadable: ({ at, kind }) =>
      WholeFailure.Unreadable({ at: [Segment.Field({ name }), ...at], kind }),
    Unavailable: () => failure,
  })

const isStruct = (check: Check): check is Extract<Check, { readonly _tag: 'Struct' }> =>
  check._tag === 'Struct'

/** Whether `check` reads a field `key` of a record. */
const namesField = (check: Check, key: string): boolean => {
  if (Check.$is('Struct')(check)) return check.fields.some(field => field.name === key)
  return Check.$is('Union')(check) && check.members.some(member => namesField(member, key))
}

/** A child's recorded check, which names no field `key`, as it reads the child's input with `key` beside its fields: only a test of the whole value sees the key. */
const besideKey = (check: Check, key: string): Check => {
  if (Check.$is('Tested')(check))
    return Check.Tested({ test: value => check.test(stripKey(value, key)) })
  return Check.$is('Union')(check)
    ? Check.Union({ members: check.members.map(member => besideKey(member, key)) })
    : check
}

const projectRecordedInput = (
  rec: RecordedValueAdmission,
  key: string,
  nested: boolean,
): RecordedValueAdmission =>
  Object.freeze({
    accepts: rec.accepts.map(check =>
      nested
        ? Check.Struct({ fields: [{ name: 'input', check, optional: false }] })
        : besideKey(check, key),
    ),
    keeps: Option.some<WholeCheck>(value => {
      const innerVal = nested ? childInputOf(value) : stripKey(value, key)
      const checked = Option.isSome(rec.keeps)
        ? rec.keeps.value(innerVal)
        : Result.succeed(innerVal)
      if (Result.isFailure(checked)) {
        return Result.fail(nested ? underField('input', checked.failure) : checked.failure)
      }
      if (!admittedBy(rec.accepts, checked.success)) {
        return Result.fail(
          nested
            ? WholeFailure.Invalid({ at: [Segment.Field({ name: 'input' })] })
            : WholeFailure.Invalid({ at: [] }),
        )
      }
      return Result.succeed(value)
    }),
  })

/**
 * The child's input with the key field added: every field and every check of
 * the child's input struct kept, and the key checked by the element's Schema.
 * A child input that is not a plain struct (a transformation, a class) has
 * no fields to add the key beside, and is refused where `each` is called.
 * Where the child's input already declares a field named `key`, the key goes
 * beside the child's whole input, under `input` (`nested`), so neither field
 * overwrites the other (`KeyedInput`). Where the child carries recorded input
 * admission without a live Schema (a loaded transition), the placed admission
 * is projected onto the keyed input and read once, keeping `schema: None` so
 * later binding or lifting preserves the recorded checks.
 */
export const placedInputSchema = (
  transition: {
    readonly inputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
    readonly accepts: Accepts
    readonly keeps: Keeps
  },
  key: string,
  keyAst: SchemaAST.AST,
  tag: string,
): {
  readonly schema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  readonly nested: boolean
  readonly recorded?: RecordedValueAdmission
} => {
  const keyField = Schema.make<Schema.Top>(keyAst)
  const { inputSchema } = transition
  if (Option.isNone(inputSchema)) {
    const childInput = transition.accepts.input
    if (childInput.length === 0 && Option.isNone(transition.keeps.input)) {
      return {
        schema: Option.some(
          Schema.Struct({ [key]: keyField }) as Schema.Codec<unknown, unknown, unknown, unknown>,
        ),
        nested: false,
      }
    }
    if (childInput.length === 0 || !childInput.every(isStruct)) {
      throw new Error(
        `[metakit] Machine.each: the input of transition "${tag}" is not a plain struct, so the key "${key}" cannot be added beside its fields; give it a Schema.Struct input, with any checks on the struct.`,
      )
    }
    const keyCheck = checkOf(keyField)
    const nested = childInput.some(check => namesField(check, key))
    const childFields = childInput.flatMap(({ fields }) => fields)
    const childGuideFields: Record<string, Schema.Top> = Object.fromEntries(
      childFields.map(field => [
        field.name,
        childFields.every(each => each.name !== field.name || each.optional)
          ? Schema.optionalKey(guideSchemaOf(field.check))
          : guideSchemaOf(field.check),
      ]),
    )
    if (nested) {
      const outerChecker = checkerOf(
        Schema.Struct({ [key]: keyField, input: Schema.Struct(childGuideFields) }),
      )
      const placedAccepts = childInput.map(check =>
        Check.Struct({
          fields: sortFields([
            { name: key, check: keyCheck, optional: false },
            { name: 'input', check, optional: false },
          ]),
        }),
      )
      const placedKeeps: Option.Option<WholeCheck> = Option.some(value => {
        const outer = outerChecker(value)
        if (Result.isFailure(outer)) return outer
        if (Option.isNone(transition.keeps.input)) return outer
        const copied = outer.success as Readonly<Record<string, unknown>>
        const inner = transition.keeps.input.value(copied.input)
        if (Result.isFailure(inner)) return Result.fail(underField('input', inner.failure))
        return inner.success === copied.input
          ? outer
          : Result.succeed({ ...copied, input: inner.success })
      })
      return {
        schema: Option.none(),
        nested: true,
        recorded: Object.freeze({ accepts: placedAccepts, keeps: placedKeeps }),
      }
    }
    const outerChecker = checkerOf(Schema.Struct({ ...childGuideFields, [key]: keyField }))
    const placedAccepts = childInput.map(({ fields }) =>
      Check.Struct({
        fields: sortFields([...fields, { name: key, check: keyCheck, optional: false }]),
      }),
    )
    const placedKeeps: Option.Option<WholeCheck> = Option.some(value => {
      const outer = outerChecker(value)
      if (Result.isFailure(outer)) return outer
      if (Option.isNone(transition.keeps.input)) return outer
      const inner = transition.keeps.input.value(stripKey(outer.success, key))
      if (Result.isFailure(inner)) return inner
      return outer
    })
    return {
      schema: Option.none(),
      nested: false,
      recorded: Object.freeze({ accepts: placedAccepts, keeps: placedKeeps }),
    }
  }
  const childSchema = inputSchema.value
  if (
    !SchemaAST.isObjects(childSchema.ast) ||
    childSchema.ast.encoding !== undefined ||
    !('mapFields' in childSchema)
  ) {
    throw new Error(
      `[metakit] Machine.each: the input of transition "${tag}" is not a plain struct, so the key "${key}" cannot be added beside its fields; give it a Schema.Struct input, with any checks on the struct.`,
    )
  }
  const nested =
    Option.isSome(keyPropertyOf(childSchema.ast, key)) ||
    Option.exists(transition.keeps.recorded.input, rec =>
      rec.accepts.some(check => namesField(check, key)),
    )
  const projectedRecorded = Option.getOrUndefined(
    Option.map(transition.keeps.recorded.input, rec => projectRecordedInput(rec, key, nested)),
  )
  if (nested) {
    return {
      schema: Option.some(
        Schema.Struct({ [key]: keyField, input: childSchema }) as Schema.Codec<
          unknown,
          unknown,
          unknown,
          unknown
        >,
      ),
      nested: true,
      ...(projectedRecorded === undefined ? {} : { recorded: projectedRecorded }),
    }
  }
  // cast: an Objects AST with no encoding and a `mapFields` is a Struct's
  const struct = childSchema as unknown as Schema.Struct<Schema.Struct.Fields>
  // The child's checks read its own fields, which the key leaves as they were.
  return {
    schema: Option.some(
      struct.mapFields(fields => ({ ...fields, [key]: keyField }), {
        unsafePreserveChecks: true,
      }) as Schema.Codec<unknown, unknown, unknown, unknown>,
    ),
    nested: false,
    ...(projectedRecorded === undefined ? {} : { recorded: projectedRecorded }),
  }
}

/**
 * A place the child reads, as the placed transition reads it: the child's
 * state as every row of the list, and its input under `input` where the
 * placed input holds it there.
 */
export const placedRead =
  (listSegments: ReadonlyArray<string>, nested: boolean) =>
  (segs: ReadonlyArray<string>): ReadonlyArray<string> =>
    segs[0] === 'state'
      ? ['state', ...listSegments, Path.EVERY, ...segs.slice(1)]
      : nested && segs[0] === 'input'
        ? ['input', ...segs]
        : segs

/** The child's input, where the placed input holds it under `input`. */
export const childInputOf = (input: unknown): unknown =>
  // cast: the placed input Schema, which the step decoded the input by, holds the child's under `input`
  (input as { readonly input: unknown }).input

/** `input` without the injected outer `key` field, for an opaque child whose own input does not declare `key`. */
export const stripKey = (input: unknown, key: string): unknown => {
  if (input === null || typeof input !== 'object' || !Object.hasOwn(input, key)) return input
  const { [key]: _removed, ...rest } = input as Readonly<Record<string, unknown>>
  return rest
}

const hasLossyOption = (ast: SchemaAST.AST): boolean => {
  const unwrapped = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const inner = Path.optionInner(unwrapped)
  if (Option.isSome(inner)) return absenceOf(inner.value).mayBeAbsent
  if (SchemaAST.isUnion(unwrapped)) {
    return unwrapped.types.some(
      member => Option.isSome(Path.optionInner(member)) || hasLossyOption(member),
    )
  }
  return false
}

/** Node yielding the child's own input record without the injected outer `key` (used when `!nested`). */
export const childInputNodeOf = (
  inputSchema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>,
  key: string,
): Node.Node => {
  const fallback = () =>
    Node.Opaque({
      name: 'Machine.each.input',
      gives: 'term',
      reads: Option.some([['input']]),
      run: handedAsHeld(env => stripKey((env as { readonly input: unknown }).input, key)),
    })
  if (Option.isNone(inputSchema)) return fallback()
  const ast = inputSchema.value.ast
  if (!SchemaAST.isObjects(ast) || ast.indexSignatures.length > 0) return fallback()
  const spec: Array<readonly [string, boolean]> = []
  const values: Array<Node.Node> = []
  for (const property of ast.propertySignatures) {
    if (typeof property.name !== 'string') return fallback()
    const abs = absenceOf(property.type)
    if (abs.forms.omitted || abs.forms.undefined || hasLossyOption(property.type)) {
      return fallback()
    }
    spec.push([property.name, Option.isSome(Path.optionInner(property.type))])
    const segments = ['input', property.name]
    const ast = Option.some(property.type)
    values.push(Node.Path({ segments, ast, ...readForms(segments, ast) }))
  }
  return Node.Call({ op: makeOp, args: [Node.Lit({ value: spec }), ...values] })
}

/** Rewrite a child's read footprint paths for a `Machine.each` placement. */
export const rewriteFootprintReads = (
  reads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>,
  listSegments: ReadonlyArray<string>,
  key: string,
  nested: boolean,
): Option.Option<ReadonlyArray<ReadonlyArray<string>>> =>
  Option.map(reads, paths => [
    ['state', ...listSegments],
    ['input', key],
    ...paths.map(placedRead(listSegments, nested)),
  ])
