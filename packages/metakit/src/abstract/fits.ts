/** `AbstractState.fits`, kept apart from the class: `this` is the state. */
import { Array as Arr, Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from '../build.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { addOp, mulOp, negOp, subOp } from '../ops/arith.js'
import { divOp, remOp } from '../ops/divRem.js'
import { present } from '../schemaAdmits.js'
import { numericKindOfId } from '../schemaNumericChecks.js'
import { coalesceOp } from '../ops/optOps.js'
import { textChecksOf } from '../ops/textChecks.js'
import * as Str from '../ops/str.js'
import * as Path from '../path.js'
import { takesExactly } from '../variantWrite.js'
import * as Verdict from '../verdict.js'
import { isPrimitive, type FieldInfo, type FieldKind } from './fields.js'
import { abstractOf } from './rowOf.js'
import type { AbstractState } from './state.js'
import { agree, kleeneAnd, proved, refuted, show, undecided } from './support.js'

/**
 * The operations whose result is finite: each refuses an operand past
 * ±(2^53−1), infinities included, and a result past it where that is an
 * integer, and operands within it give a finite result.
 */
const FINITE_RESULTS: ReadonlySet<Node.Op | Node.ForeignOp> = new Set([
  addOp,
  subOp,
  mulOp,
  negOp,
  divOp,
  remOp,
]) // state: a fixed set read once, never written; a second copy builds the same one

const none = (): boolean => false
/** The checks that make a number finite, `Schema.Int`'s and `Schema.Finite`'s, which `fits` shows of a number. */
const makesFinite = (id: string): boolean => Option.isSome(numericKindOfId(id))

/** The first of `checks` that `Expr.rulesOf` does not read and whose id `modelled` does not take. */
const firstUnread = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  modelled: (id: string) => boolean,
): Option.Option<Expr.UnreadCheck> => {
  const [first, ...rest] = checks ?? []
  if (first === undefined) return Option.none()
  // Read on a Schema of their own, they are what no rule says.
  const { unread } = Expr.rulesOfExact(Schema.Unknown.check(first, ...rest))
  return Arr.findFirst(unread, check =>
    Option.match(check.id, { onNone: () => true, onSome: id => !modelled(id) }),
  )
}

/** The first unread check on a union or an `Option` around the members of `ast`. */
const wrapperUnread = (ast: SchemaAST.AST): Option.Option<Expr.UnreadCheck> => {
  if (SchemaAST.isUnion(ast)) {
    return Option.firstSomeOf([firstUnread(ast.checks, none), ...ast.types.map(wrapperUnread)])
  }
  return Option.match(Path.optionInner(ast), {
    onNone: () => Option.none(),
    onSome: inner => Option.orElse(firstUnread(ast.checks, none), () => wrapperUnread(inner)),
  })
}

/**
 * The first check on the field `info` that `fits` cannot show a value meets:
 * one on a wrapper, or one on a member of a kind whose checks it reads only
 * in part. A text member's checks are `textChecksOf`'s to judge, and a
 * member of an `other` field is matched whole, checks and all.
 */
const unreadOf = (info: FieldInfo): Option.Option<Expr.UnreadCheck> =>
  Option.orElse(wrapperUnread(info.ast), () => {
    if (info.kind !== 'number' && info.kind !== 'literal' && info.kind !== 'boolean') {
      return Option.none()
    }
    const modelled = info.kind === 'number' ? makesFinite : none
    return Option.firstSomeOf(present(info.ast).map(member => firstUnread(member.checks, modelled)))
  })

/** Every value of `source`, null aside, is a value of a member of `target`: each is one of them. */
const membersWithin = (source: SchemaAST.AST, target: SchemaAST.AST): boolean => {
  const targets = present(target)
  return present(source).every(member => targets.includes(member))
}

/**
 * `agree` over the cases of `value`, a conditional. Where some are refused
 * and the rest fit, the answer is `Unknown` naming it: whether a refused case
 * is taken is not this state's to say (`refusedCases` hands it to the prover).
 */
const agreeCases = (
  value: Node.Node,
  verdicts: ReadonlyArray<Verdict.Verdict<never>>,
): Verdict.Verdict<never> => {
  const all = agree(verdicts)
  return Verdict.isUnknown(all) && !verdicts.some(Verdict.isUnknown)
    ? undecided(
        'imprecise',
        `a case of "${show(value)}" writes a value the field refuses`,
        show(value),
      )
    : all
}

const TAKEN = Node.Lit({ value: true })
const NOT_TAKEN = Node.Lit({ value: false })

/**
 * Where `value` takes a case `fits` refutes: `value` with its conditions
 * kept and each case replaced by whether it is refused, so the term is true
 * exactly where evaluation takes a refused case. None where no case is.
 *
 * A refused case decides nothing about the whole until it is known to be
 * taken, and the solver, which reads no check `fits` cannot read (a filter, an
 * integer), would prove it fits. Asked instead to show this term is never
 * true, it proves only where no refused case is taken, and otherwise finds a
 * witness the replay confirms.
 */
export function refusedCases(
  this: AbstractState,
  value: Node.Node,
  info: FieldInfo,
): Option.Option<Node.Node> {
  const leaf = (): Option.Option<Node.Node> =>
    Verdict.isFalse(this.fits(value, info)) ? Option.some(TAKEN) : Option.none()
  const rebuilt = (cases: ReadonlyArray<Option.Option<Node.Node>>, build: () => Node.Node) =>
    cases.some(Option.isSome) ? Option.some(build()) : Option.none()
  const or = (mask: Option.Option<Node.Node>) => Option.getOrElse(mask, () => NOT_TAKEN)
  return Node.$match(value, {
    Lit: leaf,
    Path: leaf,
    Call: leaf,
    Opaque: leaf,
    Rows: leaf,
    If: branch => {
      const taken = this.clone()
      taken.assume(branch.cond)
      const skipped = this.clone()
      skipped.refute(branch.cond)
      // A case the state shows is never taken is not refused.
      const then = taken.propagate() ? taken.refusedCases(branch.then, info) : Option.none()
      const otherwise = skipped.propagate()
        ? skipped.refusedCases(branch.otherwise, info)
        : Option.none()
      return rebuilt([then, otherwise], () =>
        Node.If({ cond: branch.cond, then: or(then), otherwise: or(otherwise) }),
      )
    },
    Match: match => {
      const arms = match.cases.map(([, arm]) => this.refusedCases(arm, info))
      const otherwise = Option.map(match.otherwise, arm => this.refusedCases(arm, info))
      return rebuilt([...arms, Option.flatten(otherwise)], () =>
        Node.Match({
          on: match.on,
          cases: match.cases.map(([label], n) => [label, or(arms[n]!)] as const),
          otherwise: Option.map(otherwise, or),
        }),
      )
    },
  })
}

/**
 * What an array written to a field that may be a keyed list is: `fits` where a
 * keyed list's rows take it (the step builds the held list from it), `duplicate`
 * where its rows are ones the list takes but two share a key (the step refuses
 * it, so no state results), and `none` where it is no array a keyed list takes.
 */
const keyedWrite = (ast: SchemaAST.AST, literal: unknown): 'fits' | 'duplicate' | 'none' => {
  if (!Array.isArray(literal)) return 'none'
  const lists = (member: SchemaAST.AST): ReadonlyArray<SchemaAST.Arrays> => {
    const inner = Path.optionInner(member)
    if (Option.isSome(inner)) return lists(inner.value)
    return SchemaAST.isUnion(member)
      ? member.types.flatMap(lists)
      : Option.toArray(Option.map(Path.keyedListOf(member), keyed => keyed.list))
  }
  for (const list of lists(ast)) {
    if (takesExactly(list, literal)) return 'fits'
    if (takesExactly(Schema.Array(Schema.make<Schema.Top>(list.rest[0]!)).ast, literal)) {
      return 'duplicate'
    }
  }
  return 'none'
}

/** Whether `literal` is an array whose rebuilt set fits a declared `Sets.of` member of `ast` (duplicates collapse). */
const setWrite = (ast: SchemaAST.AST, literal: unknown): boolean => {
  if (!Array.isArray(literal)) return false
  const sets = (
    member: SchemaAST.AST,
  ): ReadonlyArray<readonly [SchemaAST.AST, Path.SetListInfo]> => {
    const inner = Path.optionInner(member)
    if (Option.isSome(inner)) return sets(inner.value)
    if (SchemaAST.isUnion(member)) return member.types.flatMap(sets)
    return Option.toArray(Option.map(Path.setListOf(member), info => [member, info] as const))
  }
  return sets(ast).some(([decl, info]) => takesExactly(decl, info.fromArray(literal)))
}

export function fits(
  this: AbstractState,
  value: Node.Node,
  info: FieldInfo,
): Verdict.Verdict<never> {
  const absence = absenceOf(info.ast)
  const acceptsNull = absence.nullWrite === 'fits'
  const nullMsg = `null written onto the optional key "${Path.format(info.segments)}" fits only where the key is`
  return Node.$match(value, {
    Lit: ({ value: literal }) => {
      const held =
        absence.isOption && !absence.isNestedOption
          ? Option.fromNullOr(literal ?? null)
          : (literal ?? null)
      if (takesExactly(info.ast, held)) return proved('concrete')
      if (Option.isNone(wrapperUnread(info.ast))) {
        const keyed = keyedWrite(info.ast, literal)
        if (keyed === 'fits') return proved('concrete')
        if (keyed === 'duplicate') {
          return undecided(
            'unsupported',
            `the step refuses a list written to "${Path.format(info.segments)}" with two rows of one key, so no state results`,
            Path.format(info.segments),
          )
        }
        if (setWrite(info.ast, literal)) return proved('concrete')
      }
      if ((literal ?? null) !== null || !absence.forms.omitted) return refuted()
      // A step's parents hold values (`stepState`), so it is this key's own presence that decides.
      return Option.match(
        this.nullness(Node.Path({ segments: info.segments, ast: Option.none() })),
        {
          onNone: () => undecided('imprecise', `${nullMsg} absent`, Path.format(info.segments)),
          onSome: absent =>
            !absent
              ? refuted()
              : absence.nullWrite === 'whereAbsent'
                ? proved('zone')
                : undecided('imprecise', `${nullMsg} omitted`, Path.format(info.segments)),
        },
      )
    },
    Opaque: ({ name }) =>
      Verdict.Unknown(`opaque term "${name}"`, Option.some({ kind: 'opaque', detail: name })),
    // The prover bounds a fold's value but not its type, so neither shows it fits; a patch it
    // checks row by row against the row's own Schema, which refuses what it cannot say.
    Rows: ({ fold: { id: fold } }) =>
      fold === 'patch'
        ? undecided(
            'unsupported',
            `a patch of "${Path.format(info.segments)}" is checked row by row`,
            Path.format(info.segments),
          )
        : this.gap(`the value of rows.${fold} is not bounded in Tier 3`, `rows.${fold}`),
    // Each branch is asked even where the condition may have no value, so a fact of the Schema
    // a branch does not show is recorded in `gaps`: the solver reads it no better, and would
    // prove past it (an input that may be infinite, written to a finite field in one branch).
    If: branch => {
      const taken = this.clone()
      taken.assume(branch.cond)
      const skipped = this.clone()
      skipped.refute(branch.cond)
      const branches = agreeCases(value, [
        ...(taken.propagate() ? [taken.fits(branch.then, info)] : []),
        ...(skipped.propagate() ? [skipped.fits(branch.otherwise, info)] : []),
      ])
      return !acceptsNull && !this.hasValue(branch.cond) ? this.unvalued(branch.cond) : branches
    },
    Match: match => {
      if (Option.exists(this.nullness(match.on), isNull => isNull)) {
        return Option.match(match.otherwise, {
          onSome: arm => this.fits(arm, info),
          onNone: () => this.fits(Node.Lit({ value: null }), info),
        })
      }
      if (!acceptsNull && Option.isNone(match.otherwise) && !this.hasValue(match.on)) {
        return this.unvalued(match.on)
      }
      const arms = [
        ...match.cases.map(([, arm]) => this.fits(arm, info)),
        ...Option.toArray(Option.map(match.otherwise, arm => this.fits(arm, info))),
        ...(Option.isNone(match.otherwise) && !this.hasValue(match.on)
          ? [this.fits(Node.Lit({ value: null }), info)]
          : []),
      ]
      return agreeCases(value, arms)
    },
    Path: path => fitsTerm.call(this, path, info, acceptsNull),
    Call: call => fitsTerm.call(this, call, info, acceptsNull),
  })
}

/**
 * The gap of a number field's type that `value` is not shown to meet: a value
 * not a number, a fraction for an integer, a number that may be infinite for
 * a finite field. None where it meets each, and for a field of another kind.
 */
const numberTypeGap = (
  state: AbstractState,
  value: Node.PathNode | Node.Call,
  info: FieldInfo,
): Option.Option<Verdict.Verdict<never>> => {
  if (info.kind !== 'number') return Option.none()
  const source = state.fieldOf(value)
  const numeric =
    Option.exists(source, s => s.kind === 'number') ||
    (Node.$is('Call')(value) && abstractOf(value.op, state)._tag === 'Term')
  if (!numeric || (info.isInt && !state.isIntNode(value))) {
    return Option.some(
      state.gap(`"${show(value)}" is not known to be what the field takes`, show(value)),
    )
  }
  // An integer is never infinite.
  const finite =
    Option.exists(source, s => s.kind === 'number' && s.finite) ||
    (Node.$is('Call')(value) && FINITE_RESULTS.has(value.op)) ||
    state.isIntNode(value)
  if (info.finite && !finite) {
    return Option.some(
      state.gap(`"${show(value)}" may be infinite, and the field is finite`, show(value)),
    )
  }
  return Option.none()
}

const typeGap = (
  state: AbstractState,
  value: Node.PathNode | Node.Call,
  info: FieldInfo,
): Option.Option<Verdict.Verdict<never>> => {
  if (info.kind === 'number') return numberTypeGap(state, value, info)
  const source = state.fieldOf(value)
  const sourceKind = Option.match(source, { onNone: () => 'other', onSome: s => s.kind })
  const gap = () =>
    Option.some(state.gap(`"${show(value)}" is not known to be what the field takes`, show(value)))
  switch (info.kind) {
    case 'boolean':
      return sourceKind === 'boolean' || (Node.$is('Call')(value) && value.op.returns === 'boolean')
        ? Option.none()
        : gap()
    case 'text':
      return Option.exists(source, s => membersWithin(s.ast, info.ast)) ||
        sourceKind === 'text' ||
        (Node.$is('Call')(value) && value.op.returns === 'text')
        ? Option.none()
        : gap()
    case 'struct':
      return gap()
    case 'other':
    case 'literal':
      return Option.none()
  }
}

function fitsTerm(
  this: AbstractState,
  value: Node.PathNode | Node.Call,
  info: FieldInfo,
  acceptsNull: boolean,
): Verdict.Verdict<never> {
  // A check no reader reads may refuse any value, null included.
  const unread = unreadOf(info)
  if (Option.isSome(unread)) {
    const check = unread.value.describe
    return this.gap(
      `the check "${check}" on "${Path.format(info.segments)}" is one no reader can show "${show(value)}" meets`,
      check,
    )
  }
  // What makes a value one of the field's type is a fact the solver does not read either, so a
  // type mismatch (or a number that may be NaN/infinite) is that fact's gap before unvalued.
  if (!acceptsNull && !this.hasValue(value)) {
    return Option.getOrElse(typeGap(this, value, info), () => this.unvalued(value))
  }
  // Where the field takes null, what is left to show is of a value that is not.
  const state = this.clone()
  if (Node.$is('Path')(value)) {
    const pk = Node.key(value)
    if (state.nullFacts.get(pk) === true) return proved('zone')
    state.nullFacts.set(pk, false)
  } else if (value.op !== coalesceOp) {
    state.markValued(value)
  } else {
    state.markNotNull(value)
  }
  if (!state.propagate()) return proved('zone')
  const gap = typeGap(state, value, info)
  if (Option.isSome(gap)) return gap.value
  const source = state.fieldOf(value)
  const reason = `"${show(value)}" is not known to be what the field takes`
  const byKind: Readonly<Record<FieldKind, () => Verdict.Verdict<never>>> = {
    number: () => {
      if (info.finite && !state.hasValue(value)) return state.unvalued(value)
      const lit = (bound: number): Node.Node => Node.Lit({ value: bound })
      return kleeneAnd(
        Number.isFinite(info.interval.lo)
          ? state.entailsLeq(lit(info.interval.lo), value, false)
          : proved('interval'),
        Number.isFinite(info.interval.hi)
          ? state.entailsLeq(value, lit(info.interval.hi), false)
          : proved('interval'),
      )
    },
    boolean: () => proved('zone'),
    text: () => {
      // A member Schema object shared by both sides admits the same values.
      if (Option.exists(source, s => membersWithin(s.ast, info.ast))) return proved('zone')
      const made = Node.$is('Call')(value) && value.op.returns === 'text'
      const checks = textChecksOf(present(info.ast)[0]!)
      if (!checks.modelled) return undecided('unsupported', reason, show(value))
      // A text operation refuses a NUL, so what it gives holds none.
      if (checks.nulFree && !made && !state.portable(value)) {
        return undecided('refused', reason, show(value))
      }
      // A Schema counts UTF-16 units, at least one and at most two per character `str.len` counts:
      // minLength holds when cpLen >= minLength and fails only when 2 * cpLen < minLength;
      // maxLength holds when 2 * cpLen <= maxLength and fails only when cpLen > maxLength.
      const length = Node.Call({ op: Str.lenOp, args: [value] })
      const lit = (bound: number): Node.Node => Node.Lit({ value: bound })
      const checkMin = (): Verdict.Verdict<never> => {
        if (checks.minLength <= 0) return proved('interval')
        if (Verdict.isTrue(state.entailsLeq(lit(checks.minLength), length, false))) {
          return proved('interval')
        }
        if (
          Verdict.isTrue(state.entailsLeq(length, lit(Math.ceil(checks.minLength / 2) - 1), false))
        ) {
          return refuted()
        }
        return undecided('imprecise', reason, show(value))
      }
      const checkMax = (): Verdict.Verdict<never> => {
        if (!Number.isFinite(checks.maxLength)) return proved('interval')
        if (
          Verdict.isTrue(state.entailsLeq(length, lit(Math.floor(checks.maxLength / 2)), false))
        ) {
          return proved('interval')
        }
        if (Verdict.isTrue(state.entailsLeq(lit(checks.maxLength + 1), length, false))) {
          return refuted()
        }
        return undecided('imprecise', reason, show(value))
      }
      return kleeneAnd(checkMin(), checkMax())
    },
    literal: () => {
      const allowed: ReadonlyArray<unknown> = Option.getOrElse(info.literals, () => [])
      const held = Node.$is('Path')(value) ? state.eqFacts.get(Node.key(value)) : undefined
      // A fact holds text up to `wellFormed`: one holding U+FFFD may stand for a lone surrogate.
      const exact = typeof held !== 'string' || !held.includes('�')
      const possible =
        held !== undefined && isPrimitive(held) && exact
          ? Option.some([held])
          : Option.flatMap(source, s => s.literals)
      return Option.match(possible, {
        // The prover asks the same membership of the value.
        onNone: () => undecided('imprecise', reason, show(value)),
        onSome: values => {
          if (values.every(each => allowed.includes(each))) return proved('zone')
          return values.some(each => allowed.includes(each))
            ? undecided('imprecise', reason, show(value))
            : refuted()
        },
      })
    },
    struct: () => proved('zone'),
    other: () =>
      Option.exists(source, s => membersWithin(s.ast, info.ast))
        ? proved('zone')
        : state.gap(reason, show(value)),
  }
  return byKind[info.kind]()
}
