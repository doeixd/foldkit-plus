/**
 * A bundle's slots and writes, read against the root Schema: which paths a
 * host supplies and what each write states and requires. Its encoder and
 * decoder both run these checks, so each refuses what the other does.
 */
import { Match, Option, Result, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { absenceKinds } from './absenceWrite.js'
import { kindOfAst } from './artifactKinds.js'
import { resolveAstSegments } from './schemaAt.js'
import { declaresNoNul } from './build.js'
import type {
  BundleWrite,
  PortableAbsence,
  PortableSlot,
  Refusal,
  WriteRequirement,
} from './bundleSchema.js'
import { inadmissibleText, readiness, type ReadinessProfile } from './languageReadiness.js'
import * as Node from './node.js'
import { nodeOf } from './term.js'
import { wrap } from './ops/core.js'
import { format as formatPath, optionInner, type Expr } from './path.js'
import { wayMayMiss } from './pathSchema.js'
import { isIntCheck } from './intCheck.js'
import { mayHold } from './mayHold.js'
import { astOperandKind, joinKinds, ofValue, type OperandKind } from './passes/shapeKind.js'
import { wayOfTerm, type TransitionPart, type TransitionTerms } from './transitionHash.js'
import type { VariantWrite } from './transitionShape.js'
import { taggedUnion } from './variantWrite.js'
import { HoldPlan } from './writeHolds.js'
import { nullPlanOf } from './writeHoldsOf.js'

/** Whether a field may read as null: null, undefined or a key left out. A stored `Option` does not count, which a slot refuses whole. */
const mayHoldNoValue = (ast: SchemaAST.AST): boolean => {
  const { heldForms } = mayHold(ast)
  return heldForms.null || heldForms.undefined || heldForms.omitted
}
const checksOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Check<unknown>> => ast.checks ?? []
const onlyChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
  admits: (check: SchemaAST.Check<unknown>) => boolean,
): boolean =>
  checks.every(check =>
    Match.valueTags(check, {
      FilterGroup: group => onlyChecks(group.checks, admits),
      Filter: admits,
    }),
  )
const isIntFilter = (check: SchemaAST.Check<unknown>): boolean =>
  check._tag === 'Filter' && isIntCheck(check)

const describeAst = (ast: SchemaAST.AST): string =>
  Option.isSome(optionInner(ast))
    ? 'an Option'
    : (
        {
          object: 'a struct read whole',
          array: 'a list',
          number: 'a number',
          boolean: 'a boolean',
          text: 'text',
          null: 'always null',
          mixed: 'a union of kinds',
          unknown: 'a value of no slot kind',
        } as const
      )[kindOfAst(ast)]

/**
 * The slot `segments` is against `root`, or why it cannot be one. Nullable
 * where the field or any field on the way to it can be null or left out
 * (`NullOr`, `optional`, `optionalKey`, a field only some union members have).
 */
const slotOf = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): Result.Result<PortableSlot, string> => {
  const where = formatPath(segments)
  const refuse = (why: string) => Result.fail(`${where === '' ? 'the root' : where} is ${why}`)
  let ast: SchemaAST.AST = root
  for (let i = 1; i <= segments.length; i++) {
    const at = resolveAstSegments(root, segments.slice(0, i))
    if (Option.isNone(at)) return refuse(`not a field of the Schema`)
    if (i < segments.length && Option.isSome(optionInner(at.value))) {
      return refuse(`read through an Option at ${formatPath(segments.slice(0, i))}`)
    }
    ast = at.value
  }
  const { forms, present } = absenceOf(ast)
  if (forms.none) return refuse(describeAst(ast))
  const nullable = mayHold(ast).noValue || wayMayMiss(root, segments)
  const texts = present.flatMap(member =>
    SchemaAST.isLiteral(member) &&
    typeof member.literal === 'string' &&
    checksOf(member).length === 0
      ? [member.literal]
      : [],
  )
  if (present.length > 0 && texts.length === present.length) {
    const literals = [...new Set(texts)].sort(byCodeUnits)
    const bad = literals.map(inadmissibleText).find(problem => problem !== undefined)
    if (bad !== undefined) return refuse(`a literal set whose ${bad}`)
    return Result.succeed({ path: segments, kind: 'text', nullable, literals })
  }
  const [only] = present
  if (present.length !== 1 || only === undefined) {
    return refuse(describeAst(ast))
  }
  if (SchemaAST.isLiteral(only)) return refuse('a literal that is not text')
  const checks = checksOf(only)
  if (SchemaAST.isNumber(only)) {
    if (!checks.some(isIntCheck)) return refuse('a number without the integer check')
    return onlyChecks(checks, isIntFilter)
      ? Result.succeed({ path: segments, kind: 'int', nullable })
      : refuse('an integer with a check a slot cannot carry')
  }
  if (SchemaAST.isBoolean(only) && checks.length === 0) {
    return Result.succeed({ path: segments, kind: 'bool', nullable })
  }
  if (SchemaAST.isString(only)) {
    return onlyChecks(checks, declaresNoNul)
      ? Result.succeed({ path: segments, kind: 'text', nullable })
      : refuse('text with a check a slot cannot carry')
  }
  return refuse(checks.length > 0 ? 'a value with a check a slot cannot carry' : describeAst(only))
}

/** An expression of a bundle, the label its refusals carry, and the Schema its paths are read against. */
export interface Part extends TransitionPart {
  readonly root: SchemaAST.AST
}

const pathKey = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)
const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Each distinct path the parts read, with the root of the first part that reads it. */
const pathsOf = (
  parts: ReadonlyArray<Part>,
  extra: ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]>,
): ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]> => {
  const found = new Map<string, readonly [ReadonlyArray<string>, SchemaAST.AST]>(
    extra.map(entry => [pathKey(entry[0]), entry]),
  )
  const seen = new Set<Node.Node>()
  for (const { node, root } of parts) {
    const visit = (at: Node.Node): void => {
      if (seen.has(at)) return
      seen.add(at)
      Node.$match(at, {
        Lit: () => {},
        Path: ({ segments }) => {
          const key = pathKey(segments)
          if (!found.has(key)) found.set(key, [segments, root])
        },
        Call: ({ args }) => args.forEach(visit),
        If: ({ cond, then: t, otherwise }) => [cond, t, otherwise].forEach(visit),
        Match: ({ on, cases, otherwise }) => {
          visit(on)
          cases.forEach(([, branch]) => visit(branch))
          Option.map(otherwise, visit)
        },
        // Outside every profile, and refused by `readiness`: their reads are not slots.
        Opaque: () => {},
        Rows: () => {},
      })
    }
    seen.clear()
    visit(node)
  }
  return [...found.entries()].sort(([a], [b]) => byCodeUnits(a, b)).map(([, entry]) => entry)
}

const readinessRefusals = (
  parts: ReadonlyArray<Part>,
  profile: ReadinessProfile,
): ReadonlyArray<Refusal> =>
  parts.flatMap(({ label, node }) =>
    readiness(wrap<never, unknown>(node), profile).unsupportedNodes.map(
      ({ path, kind, detail }): Refusal => ({
        at: label === '' ? path : `${label}:${path}`,
        reason: kind,
        detail,
      }),
    ),
  )

export interface Checked {
  readonly slots: ReadonlyArray<PortableSlot>
  readonly refusals: ReadonlyArray<Refusal>
}

/**
 * The build's checks on the parts: the profile, then each path as a slot,
 * with `extra`, the paths a write's requirements read. Encode and decode both run these.
 */
export const checkParts = (
  parts: ReadonlyArray<Part>,
  profile: ReadinessProfile,
  extra: ReadonlyArray<readonly [ReadonlyArray<string>, SchemaAST.AST]> = [],
): Checked => {
  const refusals: Array<Refusal> = [...readinessRefusals(parts, profile)]
  const slots: Array<PortableSlot> = []
  for (const [segments, root] of pathsOf(parts, extra)) {
    Result.match(slotOf(root, segments), {
      onSuccess: slot => slots.push(slot),
      onFailure: detail => refusals.push({ at: formatPath(segments), reason: 'slot', detail }),
    })
  }
  return { slots, refusals }
}

export interface WriteTerm {
  readonly target: ReadonlyArray<string>
  readonly value: TransitionTerms['writes'][number]['value']
  /** What the state must hold for the write to go (`TransitionWrite.variant`). */
  readonly variant: Result.Result<VariantWrite, string>
}

/**
 * A path under the record at `at` that a slot reads and that holds a value
 * wherever the record does: a tagged union's tag, or a field of a struct that
 * is never null itself (searched in order, into records that are never null).
 */
const presenceOf = (
  root: SchemaAST.AST,
  at: ReadonlyArray<string>,
): Option.Option<ReadonlyArray<string>> =>
  Option.flatMap(resolveAstSegments(root, at), ast => {
    const { forms, present } = absenceOf(ast)
    if (forms.none) return Option.none()
    const tagged = taggedUnion(present)
    if (Option.isSome(tagged)) return Option.some([...at, tagged.value.tag])
    const [only] = present
    if (present.length !== 1 || only === undefined || !SchemaAST.isObjects(only)) {
      return Option.none()
    }
    for (const field of only.propertySignatures) {
      if (typeof field.name !== 'string' || mayHoldNoValue(field.type)) continue
      const path = [...at, field.name]
      if (Result.isSuccess(slotOf(root, path))) return Option.some(path)
      const inner = presenceOf(root, path)
      if (Option.isSome(inner)) return inner
    }
    return Option.none()
  })

/**
 * What the state before the step must hold for a write to `target` to go,
 * each read from a slot, as `Transition.run` checks it: each record above the
 * target holds a value, each union it passes through holds a variant that
 * declares the field written, and a union's tag written alone keeps the tag
 * held (the write's `variant` record). Fails, with why, where a slot cannot tell.
 */
const requirementsOf = (
  root: SchemaAST.AST,
  { target, variant: walked }: Omit<WriteTerm, 'value'>,
): Result.Result<ReadonlyArray<WriteRequirement>, string> => {
  if (Result.isFailure(walked)) return Result.fail(`"${formatPath(target)}" ${walked.failure}`)
  const { checks, tagWrite } = walked.success
  const required: Array<WriteRequirement> = []
  for (let i = 1; i < target.length; i++) {
    const at = target.slice(0, i)
    // A variant that lacks the record is refused by the `Variant` requirement below.
    if (!Option.exists(resolveAstSegments(root, ['state', ...at]), mayHoldNoValue)) continue
    const slot = presenceOf(root, ['state', ...at])
    if (Option.isNone(slot)) {
      return Result.fail(
        `"${formatPath(at)}" may hold no value, which refuses the step, and no field under it that a slot reads holds a value wherever it does`,
      )
    }
    required.push({ _tag: 'Present', slot: slot.value })
  }
  for (const { at, tag, allowed } of checks) {
    // A tag that is not text is no slot's: `slotOf` refuses the requirement's slot.
    const tags = allowed.filter(each => typeof each === 'string')
    required.push({ _tag: 'Variant', slot: ['state', ...at, tag], allowed: tags })
  }
  for (const { at, tag } of Option.toArray(tagWrite)) {
    required.push({ _tag: 'KeepsTag', slot: ['state', ...at, tag] })
  }
  return Result.succeed(required)
}

const kindOfSlot = { int: 'number', bool: 'boolean', text: 'text' } as const

/** The kind of value `node` gives, each path's read from its slot's Schema under `root`. */
const kindOf = (root: SchemaAST.AST, node: Node.Node): OperandKind => {
  const memo = new Map<Node.Node, OperandKind>()
  const visit = (at: Node.Node): OperandKind => {
    const known = memo.get(at)
    if (known !== undefined) return known
    const kind: OperandKind = Node.$match(at, {
      Lit: ({ value }) => ofValue(value),
      Path: ({ segments }) =>
        Option.match(resolveAstSegments(root, segments), {
          onNone: (): OperandKind => 'unknown',
          onSome: astOperandKind,
        }),
      Call: ({ op, args }) =>
        op.returns === 'operand'
          ? joinKinds(args.map(visit))
          : op.returns === 'object'
            ? 'unknown'
            : op.returns,
      If: ({ then: t, otherwise }) => joinKinds([visit(t), visit(otherwise)]),
      Match: ({ cases, otherwise }) =>
        joinKinds([
          ...cases.map(([, arm]) => visit(arm)),
          ...Option.toArray(Option.map(otherwise, visit)),
        ]),
      // Outside every profile, which `readiness` refuses first.
      Opaque: (): OperandKind => 'unknown',
      Rows: (): OperandKind => 'unknown',
    })
    memo.set(at, kind)
    return kind
  }
  return visit(node)
}

/**
 * Why `node` may give a value outside a slot of `kind` (null only where
 * `nullable`); none where every value it gives is of that kind. A step writes
 * and tests what its terms give unchecked, so a bundle states only terms of
 * the kind they are used as.
 */
const kindProblem = (
  root: SchemaAST.AST,
  node: Node.Node,
  kind: PortableSlot['kind'],
  nullable: boolean,
): Option.Option<string> => {
  const given = kindOf(root, node)
  if (given === kindOfSlot[kind] || (given === 'null' && nullable)) return Option.none()
  return Option.some(
    given === 'unknown'
      ? `its term gives no single kind of value; the use takes ${nullable ? 'a nullable ' : ''}${kind}`
      : `its term gives ${given}; the use takes ${nullable ? 'a nullable ' : ''}${kind}`,
  )
}

/** The guard and each emit's condition that may give a value other than a boolean or null. */
export const predicateRefusals = (
  root: SchemaAST.AST,
  terms: {
    readonly when: Expr<never, unknown>
    readonly emits: ReadonlyArray<{
      readonly tag: string
      readonly when: Option.Option<Node.Node>
    }>
  },
): ReadonlyArray<Refusal> =>
  [
    ['when', nodeOf(terms.when)] as const,
    ...terms.emits.flatMap(e =>
      Option.toArray(e.when).map(node => [`emit:${e.tag}:when`, node] as const),
    ),
  ].flatMap(([at, node]) =>
    Option.match(kindProblem(root, node, 'bool', true), {
      onNone: () => [],
      onSome: detail => [{ at, reason: 'type' as const, detail }],
    }),
  )

/** What a write of `null` stores at `place`, from the plan every writer runs there; none where the variant held decides it. */
const absenceAt = (
  root: SchemaAST.AST,
  place: ReadonlyArray<string>,
): Option.Option<PortableAbsence> =>
  nullPlanOf(root, place).pipe(
    Option.filter(HoldPlan.$is('Absence')),
    Option.map(({ write, forms }) => ({ write, forms: absenceKinds.filter(kind => forms[kind]) })),
  )

/**
 * A write as a bundle states it: its target's kind, what a `null` written
 * there stores (`absence`), its way and what it requires, or why it cannot
 * be stated. A term that may give `null` is stated onto any place, as the
 * reference takes it: the write refuses a `null` its place holds no absence
 * for, where it is made.
 */
export const writeOf = (
  root: SchemaAST.AST,
  write: WriteTerm,
): Result.Result<Omit<BundleWrite, 'value'>, Refusal> => {
  const at = `write:${formatPath(write.target)}`
  const way = wayOfTerm(write)
  if (way !== 'set' && way !== 'add') {
    return Result.fail({
      at,
      reason: 'write',
      detail: `a write by way of "${way}" is outside the profile`,
    })
  }
  const refuse = (detail: string) => Result.fail<Refusal>({ at, reason: 'write', detail })
  const place = ['state', ...write.target]
  return Result.match(slotOf(root, place), {
    onFailure: refuse,
    onSuccess: ({ kind }) => {
      const wrong = kindProblem(root, nodeOf(write.value), kind, true)
      if (Option.isSome(wrong)) return refuse(wrong.value)
      return Result.match(requirementsOf(root, write), {
        onFailure: refuse,
        onSuccess: requires =>
          Option.match(absenceAt(root, place), {
            onNone: () =>
              refuse(
                'its field holds no value in one form in one variant and in another form in another, and a bundle states one: declare the field alike in both',
              ),
            onSome: absence =>
              Result.succeed({
                target: write.target,
                kind,
                absence,
                way,
                ...(requires.length === 0 ? {} : { requires }),
              }),
          }),
      })
    },
  })
}
