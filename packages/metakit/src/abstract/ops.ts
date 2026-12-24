import { Option } from 'effect'
import * as Node from '../node.js'
import * as Arith from '../ops/arith.js'
import * as Arr from '../ops/arr.js'
import { divOp, remOp } from '../ops/divRem.js'
export type { AbstractOp, PredicateOp, TermOp, ValueOp } from './opsTypes.js'
import * as Eq from '../ops/eq.js'
import * as Str from '../ops/str.js'
import * as Time from '../ops/time.js'
import * as Verdict from '../verdict.js'
import * as Interval from './interval.js'
import * as MulScaled from './mulScaled.js'
import {
  compatibleListAndScalar,
  isBooleanNode,
  isListNode,
  isNumberNode,
  kleeneAnd,
  kleeneOr,
  negated,
  noCandidate,
  proved,
  refuted,
  undecided,
} from './support.js'
import { ZERO } from './zone.js'

import type { AbstractOp } from './opsTypes.js'
import type { AbstractState } from './state.js'
import {
  arithmetic,
  ascending,
  comparison,
  descending,
  length,
  measure,
  monotone,
  none,
  setBinary,
  setModify,
  text,
  textOrder,
} from './opsRows.js'
import {
  assumeEqual,
  assumeUnequal,
  countOf,
  decideEqual,
  not,
  search,
  unabsorbed,
} from './opsDecide.js'

/** `num.div`/`num.rem` with `onZero !== 'refuse'` yields null on divisor 0 without refusing. */
const divRemValued =
  (op: Node.Op<'num.div' | 'num.rem'>, onZeroIndex: number) =>
  (args: ReadonlyArray<Node.Node>, state: AbstractState): boolean => {
    if (!args.every(arg => state.hasValue(arg))) return false
    if (!state.inRange(Node.Call({ op, args }))) return false
    const onZero = args[onZeroIndex]
    const refusesZero =
      (op.id === 'num.rem' && onZero === undefined) ||
      (onZero !== undefined && Node.$is('Lit')(onZero) && onZero.value === 'refuse')
    if (refusesZero) return true
    const divisor = state.evalInterval(args[1]!)
    return divisor.lo >= 1 || divisor.hi <= -1
  }

/** Every primitive's Tier 3 row: a new `CoreOpId` fails to compile until it has one. */
export const abstractOps: Readonly<Record<Node.CoreOpId, AbstractOp>> = {
  'bool.and': {
    _tag: 'Predicate',
    unportable: false,
    neverNull: false,
    measures: none,
    operandsFit: (args, state) => args.every(arg => isBooleanNode(state, arg)),
    decide: (args, state) => {
      const verdicts = [state.decide(args[0]!), state.decide(args[1]!)] as const
      return unabsorbed(kleeneAnd(...verdicts), Verdict.isFalse, args, verdicts, state)
    },
    assume: (args, state) => {
      state.assume(args[0]!)
      state.assume(args[1]!)
    },
    // False where either is: a disjunction of the two refutations.
    refute: (args, state) => {
      state.pendingOrs.push([not(args[0]!), not(args[1]!)])
    },
  },
  'bool.or': {
    _tag: 'Predicate',
    unportable: false,
    neverNull: false,
    measures: none,
    operandsFit: (args, state) => args.every(arg => isBooleanNode(state, arg)),
    decide: (args, state) => {
      const [a, b] = [args[0]!, args[1]!]
      const verdicts = [state.decide(a), state.decide(b)] as const
      const direct = unabsorbed(kleeneOr(...verdicts), Verdict.isTrue, args, verdicts, state)
      // Γ ⊢ A ∨ B from Γ, ¬A ⊢ B, where A is true or false (a null A gives a
      // null disjunction) and B is not refused where A is true.
      if (!Verdict.isUnknown(direct) || !state.hasValue(a) || !state.notRefused(b)) return direct
      const otherwise = state.clone()
      const droppedBefore = state.dropped.length
      otherwise.refute(a)
      const rest = otherwise.entails(b, 1)
      state.dropped.length = droppedBefore
      return Verdict.isTrue(rest) ? rest : direct
    },
    assume: (args, state) => {
      state.pendingOrs.push([args[0]!, args[1]!])
    },
    refute: (args, state) => {
      state.refute(args[0]!)
      state.refute(args[1]!)
    },
  },
  'bool.not': {
    _tag: 'Predicate',
    unportable: false,
    neverNull: false,
    measures: none,
    operandsFit: ([arg], state) => isBooleanNode(state, arg!),
    decide: (args, state) => negated(state.decide(args[0]!)),
    assume: (args, state) => state.refute(args[0]!),
    refute: (args, state) => state.assume(args[0]!),
  },
  'eq.is': {
    _tag: 'Predicate',
    unportable: true,
    neverNull: true,
    measures: none,
    decide: decideEqual,
    assume: assumeEqual,
    refute: assumeUnequal,
  },
  'eq.in': {
    _tag: 'Predicate',
    unportable: true,
    neverNull: true,
    measures: none,
    operandsFit: ([, haystack], state) => isListNode(state, haystack!) && state.hasValue(haystack!),
    decide: (args, state) => {
      const [needle, haystack] = [args[0]!, args[1]!]
      const known = Node.$is('Lit')(needle)
        ? Option.some<unknown>(needle.value)
        : Node.$is('Path')(needle) && state.eqFacts.has(state.factKey(needle))
          ? Option.some(state.eqFacts.get(state.factKey(needle)))
          : Option.none()
      if (Option.isSome(known) && Node.$is('Lit')(haystack)) {
        const value = Node.apply(Eq.inOp, [known.value, haystack.value])
        if (value === true) return proved('zone')
        if (value === false) return refuted()
      }
      return undecided('imprecise', 'membership undecided in Tier 3', 'eq.in')
    },
    assume: (args, state) => {
      const [needle, haystack] = [args[0]!, args[1]!]
      if (!Node.$is('Lit')(haystack) || !Array.isArray(haystack.value)) {
        state.drop('unsupported', 'eq.in')
        return
      }
      const values: ReadonlyArray<unknown> = haystack.value
      if (values.length === 0) {
        state.markBottom()
        return
      }
      // What is kept is the range of the candidates, not the membership itself.
      state.drop('unsupported', 'eq.in')
      if (values.some(value => value === null || value === undefined || Number.isNaN(value))) return
      state.markValued(needle)
      const numbers = values.filter((value): value is number => typeof value === 'number')
      const id = state.varOf(needle)
      if (Option.isSome(id) && numbers.length === values.length) {
        state.zone.constrainLower(id.value, Math.min(...numbers))
        state.zone.constrainUpper(id.value, Math.max(...numbers))
      }
    },
    refute: (_, state) => state.drop('unsupported', 'eq.in'),
  },
  'eq.equals': {
    _tag: 'Predicate',
    unportable: true,
    neverNull: false,
    measures: none,
    decide: decideEqual,
    assume: assumeEqual,
    refute: assumeUnequal,
  },
  // Not strict: no candidate is false whatever the value. Among some, a truth
  // value says the value had one (null, NaN and a NUL refused or null first).
  'eq.among': {
    _tag: 'Predicate',
    unportable: true,
    neverNull: false,
    measures: none,
    operandsFit: ([, candidates], state) => isListNode(state, candidates!),
    // False among no candidate; among some, no match against a null candidate is null, not false.
    valued: ([needle, candidates], state) =>
      noCandidate(candidates)
        ? state.notRefused(needle!)
        : state.hasValue(needle!) &&
          Node.$is('Lit')(candidates!) &&
          Array.isArray(candidates.value) &&
          candidates.value.every(item => item !== null && item !== undefined),
    decide: ([needle, candidates], state) => {
      if (noCandidate(candidates)) {
        return state.notRefused(needle!)
          ? refuted()
          : undecided('refused', 'the value may be refused', 'eq.among')
      }
      const known = Node.$is('Lit')(needle!)
        ? Option.some<unknown>(needle.value)
        : Node.$is('Path')(needle!) && state.eqFacts.has(state.factKey(needle))
          ? Option.some(state.eqFacts.get(state.factKey(needle)))
          : Option.none()
      if (Option.isSome(known) && Node.$is('Lit')(candidates!)) {
        const value = Node.apply(Eq.amongOp, [known.value, candidates.value])
        if (value === true) return proved('zone')
        if (value === false) return refuted()
      }
      return undecided('imprecise', 'membership undecided in Tier 3', 'eq.among')
    },
    assume: ([needle, candidates], state) => {
      if (!Node.$is('Lit')(candidates!) || !Array.isArray(candidates.value)) {
        state.drop('unsupported', 'eq.among')
        return
      }
      if (candidates.value.some(item => Number.isNaN(item))) {
        state.drop('unsupported', 'eq.among')
        return
      }
      const present = candidates.value.filter(item => item !== null && item !== undefined)
      if (present.length === 0) {
        state.markBottom()
        return
      }
      // What is kept is the range of the candidates, not the membership itself.
      state.drop('unsupported', 'eq.among')
      state.markValued(needle!)
      const numbers = present.filter((item): item is number => typeof item === 'number')
      const id = state.varOf(needle!)
      if (Option.isSome(id) && numbers.length === present.length) {
        state.zone.constrainLower(id.value, Math.min(...numbers))
        state.zone.constrainUpper(id.value, Math.max(...numbers))
      }
    },
    // False of no candidate whatever the value; among some, only of a value where no candidate is null.
    refute: ([needle, candidates], state) => {
      if (!Node.$is('Lit')(candidates!) || !Array.isArray(candidates.value)) {
        state.drop('unsupported', 'eq.among')
        return
      }
      if (candidates.value.length === 0) return
      // Which values are excluded is not kept.
      state.drop('unsupported', 'eq.among')
      if (candidates.value.some(item => Number.isNaN(item))) {
        state.drop('unsupported', 'eq.among')
        return
      }
      if (candidates.value.some(item => item === null || item === undefined)) state.markBottom()
      else state.markValued(needle!)
    },
  },
  'null.coalesce': {
    _tag: 'Value',
    unportable: false,
    // A read that cannot be refused or non-finite when non-null falls back cleanly.
    valued: ([value, fallback], state) => {
      if (state.hasValue(value!)) return true
      if (!state.hasValue(fallback!)) return false
      if (Node.$is('Lit')(value!)) {
        return (
          !Node.isRefusal(value.value) &&
          (typeof value.value !== 'number' || Number.isFinite(value.value))
        )
      }
      if (!Node.$is('Path')(value!)) return false
      return Option.match(state.fieldOf(value), {
        onNone: () => false,
        onSome: info => info.kind !== 'number' || info.finite,
      })
    },
  },
  'str.lowerAscii': text,
  'str.upperAscii': text,
  'str.trim': text,
  'str.concat': text,
  'str.lt': textOrder(Str.ltOp, false),
  'str.lte': textOrder(Str.lteOp, true),
  'str.gt': textOrder(Str.gtOp, false),
  'str.gte': textOrder(Str.gteOp, true),
  'null.isNull': {
    _tag: 'Predicate',
    unportable: false,
    neverNull: true,
    measures: none,
    decide: (args, state) => {
      const target = args[0]!
      if (Node.$is('Lit')(target) && !Node.isRefusal(target.value)) {
        return target.value === null || target.value === undefined ? proved('concrete') : refuted()
      }
      if (state.hasValue(target)) return refuted()
      if (Node.$is('Path')(target)) {
        const known = state.nullFacts.get(state.presenceKey(target))
        if (known === true) return proved('zone')
        if (known === false) return refuted()
      }
      return undecided('imprecise', 'nullability unknown', 'null.isNull')
    },
    assume: (args, state) => {
      const target = args[0]!
      if (state.hasValue(target)) state.markBottom()
      else if (Node.$is('Path')(target)) {
        const pk = state.presenceKey(target)
        if (state.nullFacts.get(pk) === false) state.markBottom()
        else state.nullFacts.set(pk, true)
      } else {
        state.drop('unsupported', 'null.isNull')
      }
    },
    refute: (args, state) => {
      const target = args[0]!
      if (!Node.$is('Path')(target) && !Node.$is('Lit')(target)) {
        state.drop('unsupported', 'null.isNull')
      }
      state.markNotNull(target)
    },
  },
  'ord.lt': comparison(ascending, true),
  'ord.lte': comparison(ascending, false),
  'ord.gt': comparison(descending, true),
  'ord.gte': comparison(descending, false),
  'num.add': arithmetic(
    'add',
    monotone(Arith.addOp, ([a, b], toward) => Interval.directedAdd(a!, b!, toward)),
  ),
  'num.sub': arithmetic(
    'sub',
    monotone(Arith.subOp, ([a, b], toward) => Interval.directedAdd(a!, -b!, toward)),
  ),
  'num.mul': arithmetic('none', args => Interval.mul(args[0]!, args[1]!)),
  'num.neg': arithmetic(
    'none',
    monotone(Arith.negOp, ([a]) => -a!),
  ),
  'num.mulScaled': {
    ...arithmetic('none', MulScaled.forward),
    operandsFit: ([a, b], state) => isNumberNode(state, a!) && isNumberNode(state, b!),
    unrefused: MulScaled.unrefused,
  },
  'num.div': {
    ...arithmetic('none', ([a, b]) => {
      if (Interval.isBottom(a!) || Interval.isBottom(b!)) return Interval.bottom
      if (
        !Number.isFinite(a!.lo) ||
        !Number.isFinite(a!.hi) ||
        !Number.isFinite(b!.lo) ||
        !Number.isFinite(b!.hi) ||
        b!.lo < 1
      ) {
        return Interval.top
      }
      const lo = Math.min(Math.floor(a!.lo / b!.lo), Math.floor(a!.lo / b!.hi))
      const hi = Math.max(Math.ceil(a!.hi / b!.lo), Math.ceil(a!.hi / b!.hi))
      return Interval.between(lo, hi)
    }),
    operandsFit: ([a, b], state) => isNumberNode(state, a!) && isNumberNode(state, b!),
    integral: ([a, b]) => a === true && b === true,
    valued: divRemValued(divOp, 3),
    unrefused: ([a, b], [aInt, bInt]) =>
      aInt === true &&
      bInt === true &&
      Interval.within(a!, Interval.SAFE) &&
      Interval.within(b!, Interval.SAFE) &&
      (b!.lo >= 1 || b!.hi <= -1),
  },
  'num.rem': {
    ...arithmetic('none', ([a, b]) => {
      if (Interval.isBottom(a!) || Interval.isBottom(b!)) return Interval.bottom
      if (!Number.isFinite(b!.lo) || !Number.isFinite(b!.hi)) return Interval.top
      const maxAbs = Math.floor(Math.max(Math.abs(b!.lo), Math.abs(b!.hi)))
      if (maxAbs < 1) return Interval.top
      const lo = a!.lo >= 0 ? 0 : -(maxAbs - 1)
      const hi = a!.hi <= 0 ? 0 : maxAbs - 1
      return Interval.between(lo, hi)
    }),
    operandsFit: ([a, b], state) => isNumberNode(state, a!) && isNumberNode(state, b!),
    integral: ([a, b]) => a === true && b === true,
    valued: divRemValued(remOp, 2),
    unrefused: ([a, b], [aInt, bInt]) =>
      aInt === true &&
      bInt === true &&
      Interval.within(a!, Interval.SAFE) &&
      Interval.within(b!, Interval.SAFE) &&
      (b!.lo >= 1 || b!.hi <= -1),
  },
  'time.addDays': {
    ...arithmetic(
      'add',
      monotone(Time.addDaysOp, ([a, b], toward) => Interval.directedAdd(a!, b!, toward)),
    ),
    integral: ([a, b]) => a === true && b === true,
    unrefused: ([a, b], [aInt, bInt]) =>
      aInt === true &&
      bInt === true &&
      Interval.within(a!, Interval.SAFE) &&
      Interval.within(b!, Interval.SAFE) &&
      a!.lo + b!.lo >= -Number.MAX_SAFE_INTEGER &&
      a!.hi + b!.hi <= Number.MAX_SAFE_INTEGER,
  },
  'time.addMonths': {
    ...arithmetic('none', ([d, n]) => {
      if (Interval.isBottom(d!) || Interval.isBottom(n!)) return Interval.bottom
      const cal = Interval.between(Time.EARLIEST_DAY, Time.LATEST_DAY)
      if (!Interval.within(d!, cal) || !Number.isFinite(n!.lo) || !Number.isFinite(n!.hi)) {
        return Interval.top
      }
      const lo = Time.addMonthsInt(Math.floor(d!.lo), Math.floor(n!.lo))
      const hi = Time.addMonthsInt(Math.ceil(d!.hi), Math.ceil(n!.hi))
      return Node.isRefusal(lo) || Node.isRefusal(hi) ? Interval.top : Interval.between(lo, hi)
    }),
    integral: () => true,
    unrefused: ([d, n], [dInt, nInt]) => {
      const cal = Interval.between(Time.EARLIEST_DAY, Time.LATEST_DAY)
      if (
        dInt !== true ||
        nInt !== true ||
        !Interval.within(d!, cal) ||
        !Interval.within(n!, Interval.SAFE)
      ) {
        return false
      }
      return (
        !Node.isRefusal(Time.addMonthsInt(d!.lo, n!.lo)) &&
        !Node.isRefusal(Time.addMonthsInt(d!.hi, n!.hi))
      )
    },
  },
  'time.daysBetween': {
    ...arithmetic(
      'sub',
      monotone(Time.daysBetweenOp, ([a, b], toward) => Interval.directedAdd(a!, -b!, toward)),
    ),
    integral: ([a, b]) => a === true && b === true,
    unrefused: ([a, b], [aInt, bInt]) =>
      aInt === true &&
      bInt === true &&
      Interval.within(a!, Interval.SAFE) &&
      Interval.within(b!, Interval.SAFE) &&
      a!.lo - b!.hi >= -Number.MAX_SAFE_INTEGER &&
      a!.hi - b!.lo <= Number.MAX_SAFE_INTEGER,
  },
  'time.startOfMonth': {
    ...arithmetic('none', ([d]) => {
      if (Interval.isBottom(d!)) return Interval.bottom
      const cal = Interval.between(Time.EARLIEST_DAY, Time.LATEST_DAY)
      if (!Interval.within(d!, cal)) return Interval.top
      const lo = Time.startOfMonthInt(Math.floor(d!.lo))
      const hi = Time.startOfMonthInt(Math.ceil(d!.hi))
      return Node.isRefusal(lo) || Node.isRefusal(hi) ? Interval.top : Interval.between(lo, hi)
    }),
    integral: () => true,
    unrefused: ([d], [dInt]) =>
      dInt === true && Interval.within(d!, Interval.between(Time.EARLIEST_DAY, Time.LATEST_DAY)),
  },
  'time.overlaps': {
    _tag: 'Predicate',
    unportable: false,
    neverNull: false,
    measures: none,
    operandsFit: (args, state) =>
      args.every(
        arg => state.isIntNode(arg) && Interval.within(state.evalInterval(arg), Interval.SAFE),
      ),
    valued: (args, state) =>
      args.every(
        arg =>
          state.hasValue(arg) &&
          state.isIntNode(arg) &&
          Interval.within(state.evalInterval(arg), Interval.SAFE),
      ),
    decide: (args, state) => {
      const [s1, e1, s2, e2] = [args[0]!, args[1]!, args[2]!, args[3]!]
      const allSafeInt = [s1, e1, s2, e2].every(
        arg => state.isIntNode(arg) && Interval.within(state.evalInterval(arg), Interval.SAFE),
      )
      if (!allSafeInt) {
        return undecided(
          'refused',
          'time.overlaps operands may not be safe integers',
          'time.overlaps',
        )
      }
      const lt = abstractOps['ord.lt']
      if (lt._tag !== 'Predicate') return undecided('unsupported', 'ord.lt unavailable', 'ord.lt')
      const first = lt.decide([s1, e2], state)
      const second = lt.decide([s2, e1], state)
      if (Verdict.isTrue(first) && Verdict.isTrue(second)) return proved('zone')
      if (
        (Verdict.isFalse(first) || Verdict.isFalse(second)) &&
        [s1, e1, s2, e2].every(arg => state.hasValue(arg))
      ) {
        return refuted()
      }
      return undecided('imprecise', 'time.overlaps undecided in Tier 3', 'time.overlaps')
    },
    assume: (args, state) => {
      const [s1, e1, s2, e2] = [args[0]!, args[1]!, args[2]!, args[3]!]
      const lt = abstractOps['ord.lt']
      if (lt._tag !== 'Predicate') return
      lt.assume([s1, e2], state)
      lt.assume([s2, e1], state)
    },
    // Not overlapping is a disjunction, which is not kept.
    refute: (_, state) => state.drop('unsupported', 'time.overlaps'),
  },
  'str.len': length,
  'str.startsWith': search(Str.startsWithOp),
  'str.endsWith': search(Str.endsWithOp),
  'str.contains': search(Str.containsOp),
  'arr.count': measure,
  'arr.isEmpty': {
    _tag: 'Predicate',
    unportable: false,
    neverNull: false,
    measures: args => [countOf(args[0]!)],
    operandsFit: ([list], state) => isListNode(state, list!),
    decide: (args, state) => {
      const count = state.evalInterval(countOf(args[0]!))
      if (count.hi <= 0) return proved('zone')
      if (count.lo >= 1) return refuted()
      return undecided('imprecise', 'array emptiness unknown', 'arr.isEmpty')
    },
    assume: (args, state) => {
      const count = state.varOf(countOf(args[0]!))
      if (Option.isSome(count)) state.zone.constrainEq(count.value, ZERO, 0)
      else state.drop('unsupported', 'arr.isEmpty')
    },
    refute: (args, state) => {
      const count = state.varOf(countOf(args[0]!))
      if (Option.isSome(count)) state.zone.constrainLower(count.value, 1)
      else state.drop('unsupported', 'arr.isEmpty')
    },
  },
  'arr.has': {
    _tag: 'Predicate',
    unportable: true,
    neverNull: false,
    measures: args => [countOf(args[0]!)],
    operandsFit: ([list, needle], state) => compatibleListAndScalar(state, list!, needle!),
    valued: () => false,
    decide: (args, state) => {
      const [list, needle] = [args[0]!, args[1]!]
      if (Node.$is('Lit')(list) && Array.isArray(list.value) && Node.$is('Lit')(needle)) {
        const value = Node.apply(Arr.hasOp, [list.value, needle.value])
        if (value === true) return proved('concrete')
        if (value === false) return refuted()
      }
      return undecided('imprecise', 'array membership undecided in Tier 3', 'arr.has')
    },
    // Only that the list is not empty is kept of a membership.
    assume: (args, state) => {
      state.drop('unsupported', 'arr.has')
      const count = state.varOf(countOf(args[0]!))
      if (Option.isSome(count)) state.zone.constrainLower(count.value, 1)
    },
    refute: (_, state) => state.drop('unsupported', 'arr.has'),
  },
  'arr.append': { _tag: 'Value', unportable: false },
  'arr.include': setModify,
  'arr.exclude': setModify,
  'arr.move': { _tag: 'Value', unportable: false },
  // Null past the list's end and refused for a fraction, so its operands' values say neither.
  'arr.at': { _tag: 'Value', unportable: false, valued: () => false },
  'arr.with': { _tag: 'Value', unportable: false },
  'rec.make': { _tag: 'Value', unportable: false },
  // Null when the field is absent or Option.none(), so its operands' values do not guarantee non-null.
  'rec.get': { _tag: 'Value', unportable: false, valued: () => false },
  'set.union': setBinary,
  'set.intersect': setBinary,
  'set.difference': setBinary,
}
