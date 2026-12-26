/**
 * The Held fact: where a definition's values hold an `Option`, a declared set
 * or a keyed list, and how a write rebuilds them. Every reading of a Schema
 * for those forms that `Compile` makes is here, so a lowering asks these
 * questions and reads no Schema itself. A write's plan is the one its step
 * runs (`write.holds`, built by `compileHoldPlan`), so a page and
 * `Transition.step` hold the same forms by construction.
 *
 * A part these questions find no plain form for is refused through the
 * `refuse` the caller passes: this module belongs to no target.
 */
import { matchesTag } from '../portable.js'
import { literalTagOf } from '../variantTags.js'
import { Array as Arr, Option, SchemaAST } from 'effect'
import { optionInner } from '../absenceShape.js'
import { checkOf } from '../checkOf.js'
import { readSelectorShape } from '../keyRow.js'
import { madeByKeyBy } from '../loweredTable.js'
import type * as Lowered from '../lowered.js'
import type { Machine } from '../machineTypes.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Transition, TransitionWrite } from '../transitionShape.js'
import { portableCheck, type PortableCheck } from '../valueCheck.js'
import { absenceKinds } from '../absenceWrite.js'
import { receiverOnly, HoldPlan, planHoldsOption, planOfEvery } from '../writeHolds.js'
import { compileHoldPlan, patchPlanOf, writePlanOf } from '../writeHoldsOf.js'
import { fact } from './pass.js'
import {
  declaresSet,
  expandAst,
  insideKeyed,
  keyedByOptionField,
  listElementAsts,
  stepAst,
  walkAstOptions,
  walkCheckOptions,
  type Places,
  type Refuse,
  type Walked,
} from './heldAsts.js'

// Hold plans --------------------------------------------------------------------

/** `planOf` read at places: their union where more than one, no plan where none. */
const planOver =
  (planOf: typeof compileHoldPlan) =>
  (places: Places, target: ReadonlyArray<string>): Option.Option<HoldPlan> => {
    if (places.length === 0) return Option.none()
    const ast = places.length === 1 ? places[0]! : new SchemaAST.Union(places)
    return Option.map(planOf(ast, target), compiled => compiled.plan)
  }

/** The hold plan of `target` under a value of any of `places`. */
export const planAt = planOver(compileHoldPlan)

/** The writer's plan of `target` under a value of any of `places` (`writePlanOf`): also what a `null` stores there. */
export const writtenPlanAt = planOver(writePlanOf)

/** The plan a patch writes `target` of a row of any of `places` by (`patchPlanOf`). */
export const patchPlanAt = planOver(patchPlanOf)

const variantMemberAsts = (asts: Places, tag: string, tagValue: unknown): Places => {
  const matched = expandAst(asts).filter(member => {
    if (!SchemaAST.isObjects(member)) return false
    const prop = member.propertySignatures.find(p => p.name === tag)
    return (
      prop !== undefined &&
      Option.exists(literalTagOf(prop.type), literal => matchesTag(literal, tagValue))
    )
  })
  return matched.length > 0 ? matched : asts
}

const planFieldIsOption = (plan: HoldPlan, field: string): boolean =>
  HoldPlan.$match(plan, {
    Option: () => false,
    Absence: ({ inner }) => Option.exists(inner, each => planFieldIsOption(each, field)),
    Keyed: () => false,
    Set: () => false,
    Array: () => false,
    Fields: ({ fields, rest, known }) =>
      fields.some(([name, inner]) => name === field && planHoldsOption(inner)) ||
      (!known.has(field) && Option.exists(rest.at(field) ?? Option.none(), planHoldsOption)),
    Variants: ({ members }) => members.some(([, inner]) => planFieldIsOption(inner, field)),
    ByVariant: ({ members }) => members.some(([, inner]) => planFieldIsOption(inner, field)),
    Recur: receiverOnly,
    Union: ({ members }) => members.some(member => planFieldIsOption(member, field)),
  })

/** `plan` as plain JSON data (`@doeixd/metakit/lowered`'s `Plan`), refusing any hold form the lowered runtime cannot execute soundly. */
export const printableHoldPlan = (plan: HoldPlan, refuse: Refuse, asts: Places): Lowered.Plan =>
  HoldPlan.$match(plan, {
    Absence: ({ write, forms, inner }): Lowered.Plan => ({
      _tag: 'Absence',
      write,
      forms: absenceKinds.filter(kind => forms[kind]),
      ...(Option.isSome(inner) ? { inner: printableHoldPlan(inner.value, refuse, asts) } : {}),
    }),
    Option: (optPlan): Lowered.Plan => {
      if ('onlyIfOption' in optPlan && optPlan.onlyIfOption === true) {
        return refuse('a write to an ambiguous union holding an Option')
      }
      const { inner } = optPlan
      if (asts.length > 0) walkAstOptions(refuse, asts, [])
      const optInners = expandAst(asts).flatMap(member => Option.toArray(optionInner(member)))
      return Option.isNone(inner)
        ? { _tag: 'Option' }
        : { _tag: 'Option', inner: printableHoldPlan(inner.value, refuse, optInners) }
    },
    Keyed: (keyedPlan): Lowered.Plan => {
      const { field, structured, row } = keyedPlan
      if ('fallbackOnIllTyped' in keyedPlan && keyedPlan.fallbackOnIllTyped === true) {
        return refuse('a write to an ambiguous union holding a keyed list')
      }
      const rowAsts = listElementAsts(asts)
      if (structured) {
        const key = keyedPlan.structuredRef
        if (typeof key !== 'object' || key === null)
          return refuse('a structured keyed write without its declared selector')
        const schema = madeByKeyBy.get(key)
        if (schema === undefined || !('shape' in key))
          return refuse('an unrecognized structured key')
        const admission = portableCheck(checkOf(schema))
        if (Option.isNone(admission)) return refuse('a nonportable Key.by admission check')
        const selector = readSelectorShape(key.shape)
        if (selector === undefined)
          return refuse('a structured keyed write with an unprintable selector')
        const selected = { selector, admission: admission.value }
        return Option.isNone(row)
          ? { _tag: 'Keyed', field: selected }
          : { _tag: 'Keyed', field: selected, row: printableHoldPlan(row.value, refuse, rowAsts) }
      }
      if (
        keyedByOptionField(refuse, asts, field) ||
        Option.exists(row, r => planFieldIsOption(r, field))
      ) {
        return refuse(`a write to a keyed list keyed by an Option field "${field}"`)
      }
      return Option.isNone(row)
        ? { _tag: 'Keyed', field }
        : { _tag: 'Keyed', field, row: printableHoldPlan(row.value, refuse, rowAsts) }
    },
    Set: () => refuse('a write to a declared set'),
    Array: ({ elements, rest }): Lowered.Plan => {
      const arrs = expandAst(asts).filter(SchemaAST.isArrays)
      const printedElements = elements.map((el, index) =>
        Option.match(el, {
          onNone: () => null,
          onSome: inner =>
            printableHoldPlan(
              inner,
              refuse,
              arrs.flatMap(a => (a.elements[index] !== undefined ? [a.elements[index]!] : [])),
            ),
        }),
      )
      const printedRest = Option.map(rest, inner =>
        printableHoldPlan(
          inner,
          refuse,
          arrs.flatMap(a => a.rest),
        ),
      )
      return {
        _tag: 'Array',
        ...(printedElements.some(el => el !== null) ? { elements: printedElements } : {}),
        ...(Option.isSome(printedRest) ? { rest: printedRest.value } : {}),
      }
    },
    Fields: ({ fields, rest, known, closed }): Lowered.Plan => {
      const expanded = expandAst(asts)
      const printedFields = fields.map(
        ([field, inner]) =>
          [field, printableHoldPlan(inner, refuse, stepAst(refuse, asts, field))] as const,
      )
      const every = planOfEvery(rest)
      if (rest.signatures.length > 0 && Option.isNone(every)) {
        return refuse('a write to a record whose keys choose the form a value is held in')
      }
      if (closed && rest.signatures.length > 0)
        return refuse(
          'a replacement with indexed record keys whose projection has no portable form',
        )
      const restAsts = expanded.flatMap(member =>
        SchemaAST.isObjects(member) ? member.indexSignatures.map(sig => sig.type) : [],
      )
      const printedRest = Option.map(every, inner => printableHoldPlan(inner, refuse, restAsts))
      return {
        _tag: 'Fields',
        fields: printedFields,
        ...(Option.isSome(printedRest) ? { rest: printedRest.value } : {}),
        ...((Option.isSome(printedRest) || closed) && known.names.length > 0
          ? { known: [...known.names].sort() }
          : {}),
        ...(closed ? { closed: true as const } : {}),
      }
    },
    Variants: ({ tag, members }): Lowered.Plan => ({
      _tag: 'Variants',
      tag,
      members: members.map(
        ([variantTag, inner]) =>
          [
            variantTag,
            printableHoldPlan(inner, refuse, variantMemberAsts(asts, tag, variantTag)),
          ] as const,
      ),
    }),
    ByVariant: ({ at: unionAt, tag, members }): Lowered.Plan => ({
      _tag: 'ByVariant',
      at: unionAt,
      tag,
      members: members.map(
        ([variantTag, inner]) => [variantTag, printableHoldPlan(inner, refuse, asts)] as const,
      ),
    }),
    Recur: () => refuse('a recursive receiver plan'),
    Union: ({ members }): Lowered.Plan => ({
      _tag: 'Union',
      members: members.map(member => printableHoldPlan(member, refuse, asts)),
    }),
  })

// The fact of a definition --------------------------------------------------------

/** What a step holds at one write: the places it writes, and the plan its step rebuilds the value by. */
interface WriteHeld {
  /** Whether each position from the state to the target may hold an `Option` (none asked where `insideKeyed`). */
  readonly options: ReadonlyArray<boolean>
  readonly leaf: Places
  /** Whether the target lies inside a keyed list the state declares. */
  readonly insideKeyed: boolean
  /** Whether the target declares a set, at any depth. */
  readonly setDeclared: boolean
  /** The plan the step holds the written value by (`write.holds`), or none where it holds none. */
  readonly plan: Option.Option<HoldPlan>
}

/** Where the values of one transition's step hold `Option`s, sets and keyed lists. */
export interface TransitionHeld {
  /** The state's Schema, where the step is read against one. */
  readonly state: Option.Option<SchemaAST.AST>
  /** A read of `state`, `input` or `supplied`: each position's Option, and the places it reaches. */
  readonly read: (segments: ReadonlyArray<string>, refuse: Refuse) => Walked
  /** What the step holds at `write`. */
  readonly write: (write: HeldWrite, refuse: Refuse) => WriteHeld
}

/** What the Held fact reads of a write: its target, and the plan its step records. */
export type HeldWrite = Pick<
  TransitionWrite<unknown, unknown, unknown, unknown>,
  'target' | 'holds' | 'optionHold'
>

// any: a transition is invariant in its types, and its held places are read whatever they are
type AnyTransition = Transition<any, any, any, any>

const memoized = <K, V>(table: Map<K, V>, key: K, make: () => V): V => {
  const known = table.get(key)
  if (known !== undefined) return known
  const value = make()
  table.set(key, value)
  return value
}

const transitionHeld = (
  transition: Transition<unknown, unknown, unknown, unknown>,
  state: Option.Option<SchemaAST.AST>,
): TransitionHeld => {
  const inputAst = Option.map(transition.inputSchema, schema => schema.ast)
  const suppliedAst = Option.map(transition.suppliedSchema, schema => schema.ast)
  // Every check must admit the value, so one tells where it holds an `Option` as well as another.
  const inputPortable = Arr.findFirst(transition.accepts.input, portableCheck)
  const suppliedPortable = Arr.findFirst(transition.accepts.supplied, portableCheck)
  const reads = new Map<string, Walked>()
  const writes = new Map<HeldWrite, WriteHeld>()
  const byAst = (ast: Option.Option<SchemaAST.AST>, refuse: Refuse, rest: ReadonlyArray<string>) =>
    Option.map(ast, root => walkAstOptions(refuse, [root], rest))
  const byCheck = (check: Option.Option<PortableCheck>, rest: ReadonlyArray<string>) =>
    Option.map(check, root => ({ options: walkCheckOptions(root, rest), leaf: [] }))
  const read = (segments: ReadonlyArray<string>, refuse: Refuse): Walked =>
    memoized(reads, JSON.stringify(segments), () => {
      const rest = segments.slice(1)
      const none = (): Walked => ({
        options: Array<boolean>(rest.length + 1).fill(false),
        leaf: [],
      })
      if (segments[0] === 'state') return Option.getOrElse(byAst(state, refuse, rest), none)
      if (segments[0] === 'input') {
        return Option.getOrElse(
          Option.orElse(byAst(inputAst, refuse, rest), () => byCheck(inputPortable, rest)),
          none,
        )
      }
      if (segments[0] === 'supplied') {
        return Option.getOrElse(
          Option.orElse(byAst(suppliedAst, refuse, rest), () => byCheck(suppliedPortable, rest)),
          none,
        )
      }
      return none()
    })
  const write = (written: HeldWrite, refuse: Refuse): WriteHeld =>
    memoized(writes, written, () => {
      const root = Option.getOrThrowWith(state, () =>
        refuse('the transition has no state Schema; lower the machine it is placed in'),
      )
      const plan = Option.map(
        Option.fromUndefinedOr(written.holds ?? written.optionHold),
        recorded => recorded.held,
      )
      // Inside a keyed list nothing else is asked: the walk below may refuse for a reason a
      // target would give only after this one.
      if (insideKeyed(refuse, root, written.target)) {
        return { options: [], leaf: [], insideKeyed: true, setDeclared: false, plan }
      }
      const { options, leaf } = walkAstOptions(refuse, [root], written.target)
      return { options, leaf, insideKeyed: false, setDeclared: declaresSet(leaf), plan }
    })
  return { state, read, write }
}

/** The Held fact of a transition, read against its own state Schema. */
export const heldOfTransition = fact<AnyTransition, TransitionHeld>({
  id: 'metakit.held.transition',
  version: 5,
  of: transition =>
    transitionHeld(
      transition,
      Option.map(transition.stateSchema, schema => schema.ast),
    ),
})

/** Where each arm of a machine holds its forms, read against the machine's state Schema. */
interface MachineHeld {
  readonly arm: (transition: AnyTransition) => TransitionHeld
}

/** The Held fact of a machine: each arm's, against the machine's state Schema. */
export const heldOfMachine = fact<Machine<unknown, Readonly<Record<string, unknown>>>, MachineHeld>(
  {
    id: 'metakit.held.machine',
    version: 5,
    of: machine => {
      const state = Option.some(machine.stateSchema.ast)
      const arms = new Map<AnyTransition, TransitionHeld>()
      return {
        arm: transition => memoized(arms, transition, () => transitionHeld(transition, state)),
      }
    },
  },
)

// An expression's unbound reads ----------------------------------------------------

const collectPathRoots = (root: Node.Node): ReadonlyArray<Node.PathRoot> => {
  const seen = new Set<Node.Node>()
  const out: Array<Node.PathRoot> = []
  const visit = (current: Node.Node): void => {
    if (seen.has(current)) return
    seen.add(current)
    Node.$match(current, {
      Lit: () => {},
      Opaque: () => {},
      Path: path => {
        if (path.bound !== undefined || path.root === undefined) return
        const candidate = path.root
        const duplicate = out.some(
          existing =>
            existing.ast === candidate.ast &&
            existing.at.length === candidate.at.length &&
            existing.at.every((seg, i) => seg === candidate.at[i]),
        )
        if (!duplicate) out.push(candidate)
      },
      Call: ({ args }) => {
        for (const arg of args) visit(arg)
      },
      If: ({ cond, then, otherwise }) => {
        visit(cond)
        visit(then)
        visit(otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, arm] of cases) visit(arm)
        if (Option.isSome(otherwise)) visit(otherwise.value)
      },
      Rows: rows => {
        visit(Node.rowsSource(rows.over))
        for (const part of Node.rowsBody(rows)) visit(part)
      },
    })
  }
  visit(root)
  return out
}

const isAnchorPrefix = (at: ReadonlyArray<string>, segments: ReadonlyArray<string>): boolean =>
  at.length <= segments.length && at.every((seg, i) => segments[i] === seg)

/** Where an expression's unbound reads hold Options: each read walked from the Schema its path is anchored at. */
interface ExprHeld {
  readonly read: (
    segments: ReadonlyArray<string>,
    path: Node.PathNode | undefined,
    refuse: Refuse,
  ) => Walked
}

const exprHeld = (node: Node.Node): ExprHeld => {
  const roots = collectPathRoots(node)
  const walkedCache = new WeakMap<Node.PathNode, Walked>()
  const walkAnchor = (
    refuse: Refuse,
    anchor: Node.PathRoot,
    segments: ReadonlyArray<string>,
  ): Walked => {
    const walked = walkAstOptions(refuse, [anchor.ast], segments.slice(anchor.at.length))
    return anchor.at.length === 0
      ? walked
      : {
          options: [...Array<boolean>(anchor.at.length).fill(false), ...walked.options],
          leaf: walked.leaf,
        }
  }
  return {
    read: (segments, path, refuse) => {
      if (path !== undefined) {
        const cached = walkedCache.get(path)
        if (cached !== undefined) return cached
      }
      let matched: ReadonlyArray<Node.PathRoot>
      if (path?.root !== undefined && isAnchorPrefix(path.root.at, segments)) {
        matched = [path.root]
      } else {
        const candidates = roots.filter(anchor => isAnchorPrefix(anchor.at, segments))
        const longest = candidates.reduce((best, anchor) => Math.max(best, anchor.at.length), -1)
        matched = candidates.filter(anchor => anchor.at.length === longest)
      }
      let result: Walked
      if (matched.length === 1) {
        result = walkAnchor(refuse, matched[0]!, segments)
      } else if (matched.length > 1) {
        const options = Array<boolean>(segments.length + 1).fill(false)
        const leaf: Array<SchemaAST.AST> = []
        for (const anchor of matched) {
          const walked = walkAnchor(refuse, anchor, segments)
          for (let i = 0; i < options.length; i++) {
            options[i] = options[i]! || (walked.options[i] ?? false)
          }
          leaf.push(...walked.leaf)
        }
        result = { options, leaf }
      } else if (path !== undefined && Option.isSome(path.ast) && segments.length <= 1) {
        result = { options: Array<boolean>(segments.length + 1).fill(false), leaf: [] }
      } else {
        return refuse(
          `the path "${Path.format(segments)}" has no root Schema; build it with Path.from or Expr.in`,
        )
      }
      if (path !== undefined) walkedCache.set(path, result)
      return result
    },
  }
}

/** The Held fact of an expression. */
export const heldOfExpr = fact<Node.Node, ExprHeld>({
  id: 'metakit.held.expr',
  version: 4,
  of: exprHeld,
})
