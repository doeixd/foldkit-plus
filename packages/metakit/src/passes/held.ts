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
import { Option, SchemaAST } from 'effect'
import { optionInner } from '../absenceShape.js'
import type * as Lowered from '../lowered.js'
import type { Machine } from '../machineTypes.js'
import * as Node from '../node.js'
import { declaredKeyOfAst, keyDeclarationOfAst } from '../ops/arrKeyed.js'
import * as Path from '../path.js'
import { keyedListOf, setListOf } from '../pathSchema.js'
import { present } from '../schemaAdmits.js'
import type { StructuredKey } from '../keySelection.js'
import type { Transition, TransitionWrite } from '../transitionShape.js'
import { Check, portableCheck, type PortableCheck } from '../valueCheck.js'
import { HoldPlan } from '../writeHolds.js'
import { compileHoldPlan } from '../writeHoldsOf.js'
import { fact } from './pass.js'

/** Refuses the part being lowered, naming why. */
export type Refuse = (detail: string) => never

/** The Schemas a value may have at a place: every member a read or write reaches. */
export type Places = ReadonlyArray<SchemaAST.AST>

/** A read walked from its root: whether each position may hold an `Option`, and the places at its leaf. */
export interface Walked {
  readonly options: ReadonlyArray<boolean>
  readonly leaf: Places
}

// Walking Schema ASTs and Checks for Option positions --------------------------

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** The places of a path node's own Schema, where it carries one. */
export const ofPath = (path: Node.PathNode): Places => Option.toArray(path.ast)

export const expandAst = (asts: Places, seen: Set<SchemaAST.AST> = new Set()): Places => {
  const out: Array<SchemaAST.AST> = []
  for (const ast of asts) {
    if (seen.has(ast)) continue
    if (SchemaAST.isSuspend(ast)) {
      seen.add(ast)
      out.push(...expandAst([ast.thunk()], seen))
      continue
    }
    if (SchemaAST.isUnion(ast)) {
      seen.add(ast)
      out.push(...expandAst(ast.types, seen))
      continue
    }
    out.push(ast)
  }
  return out
}

/** Whether `asts` holds a `Schema.Option` directly or in a union (unwrapping `Suspend`). */
export const isOptionAst = (asts: Places): boolean =>
  expandAst(asts).some(member => Option.isSome(optionInner(member)))

/** Whether `asts` holds a declared set (`Sets.of`) anywhere inside (structs, lists, keyed lists, options, unions, suspends). */
export const astHoldsSet = (asts: Places, seen: Set<SchemaAST.AST> = new Set()): boolean => {
  for (const ast of asts) {
    if (seen.has(ast)) continue
    seen.add(ast)
    if (Option.isSome(setListOf(ast))) return true
    if (SchemaAST.isSuspend(ast)) {
      if (astHoldsSet([ast.thunk()], seen)) return true
      continue
    }
    const opt = optionInner(ast)
    if (Option.isSome(opt)) {
      if (astHoldsSet([opt.value], seen)) return true
      continue
    }
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) {
      if (astHoldsSet([keyed.value.list], seen)) return true
      continue
    }
    if (SchemaAST.isUnion(ast)) {
      if (astHoldsSet(ast.types, seen)) return true
      continue
    }
    if (SchemaAST.isObjects(ast)) {
      if (
        astHoldsSet(
          ast.propertySignatures.map(property => property.type),
          seen,
        ) ||
        astHoldsSet(
          ast.indexSignatures.map(signature => signature.type),
          seen,
        )
      ) {
        return true
      }
      continue
    }
    if (SchemaAST.isArrays(ast)) {
      if (astHoldsSet([...ast.elements, ...ast.rest], seen)) return true
      continue
    }
  }
  return false
}

const tagAdmitsOption = (ast: SchemaAST.AST): boolean =>
  expandAst([ast]).some(
    member =>
      SchemaAST.isString(member) ||
      SchemaAST.isUnknown(member) ||
      SchemaAST.isAny(member) ||
      SchemaAST.isTemplateLiteral(member) ||
      (SchemaAST.isLiteral(member) && (member.literal === 'None' || member.literal === 'Some')) ||
      (SchemaAST.isEnum(member) &&
        member.enums.some(([, value]) => value === 'None' || value === 'Some')),
  )

const structAdmitsOptionTag = (ast: SchemaAST.Objects): boolean => {
  const tag = ast.propertySignatures.find(prop => prop.name === '_tag')
  if (tag !== undefined) return tagAdmitsOption(tag.type)
  return ast.indexSignatures.length > 0
}

const asListOrSelf = (ast: SchemaAST.AST): SchemaAST.AST =>
  Option.match(keyedListOf(ast), { onNone: () => ast, onSome: ({ list }) => list })

const stepAst = (asts: Places, segment: string): Places => {
  const next: Array<SchemaAST.AST> = []
  for (const member of asts) {
    const ast = asListOrSelf(member)
    if (SchemaAST.isObjects(ast)) {
      for (const prop of ast.propertySignatures) {
        if (prop.name === segment) next.push(prop.type)
      }
      for (const sig of ast.indexSignatures) next.push(sig.type)
    } else if (SchemaAST.isArrays(ast) && ARRAY_INDEX.test(segment)) {
      const element = ast.elements[Number(segment)] ?? ast.rest[0]
      if (element !== undefined) next.push(element)
    }
  }
  return next
}

/**
 * Walks `roots` along `segments`, reporting for each position `0..segments.length`
 * whether a value there may hold a `Schema.Option`, and the ASTs reached at the leaf.
 */
export const walkAstOptions = (
  refuse: Refuse,
  roots: Places,
  segments: ReadonlyArray<string>,
): Walked => {
  let current: Places = roots
  const options: Array<boolean> = []
  for (let i = 0; i <= segments.length; i++) {
    const members = expandAst(current)
    const optInners: Array<SchemaAST.AST> = []
    const others: Array<SchemaAST.AST> = []
    for (const member of members) {
      const inner = optionInner(member)
      if (Option.isSome(inner)) optInners.push(inner.value)
      else others.push(member)
    }
    const hasOpt = optInners.length > 0
    if (
      hasOpt &&
      others.some(member => SchemaAST.isObjects(member) && structAdmitsOptionTag(member))
    ) {
      refuse('a union mixing Option with a struct tagged Some or None')
    }
    options.push(hasOpt)
    if (i < segments.length) {
      current = stepAst(expandAst([...optInners, ...others]), segments[i]!)
    } else {
      return { options, leaf: members }
    }
  }
  return { options, leaf: [] }
}

/** The element ASTs of a list Schema (unwrapping `Option`, unions and `Arr.keyed`). */
export const listElementAsts = (asts: Places): Places => {
  const elements: Array<SchemaAST.AST> = []
  const queue = [...expandAst(asts)]
  const seen = new Set<SchemaAST.AST>()
  while (queue.length > 0) {
    const current = queue.pop()!
    if (seen.has(current)) continue
    seen.add(current)
    const inner = optionInner(current)
    if (Option.isSome(inner)) {
      queue.push(...expandAst([inner.value]))
      continue
    }
    const read = asListOrSelf(current)
    if (SchemaAST.isArrays(read)) {
      for (const el of read.elements) elements.push(el)
      for (const el of read.rest) elements.push(el)
    }
  }
  return elements
}

/** The Schema ASTs of property or tuple index `field` across `asts` (unwrapping `Suspend`, `Union`, `Option`, and `Arr.keyed`). */
export const fieldAstsOf = (asts: Places, field: string): Places => {
  const objects: Array<SchemaAST.AST> = []
  const queue = [...expandAst(asts)]
  const seen = new Set<SchemaAST.AST>()
  while (queue.length > 0) {
    const current = queue.pop()!
    if (seen.has(current)) continue
    seen.add(current)
    const inner = optionInner(current)
    if (Option.isSome(inner)) {
      queue.push(...expandAst([inner.value]))
      continue
    }
    objects.push(current)
  }
  return stepAst(objects, field)
}

/** Whether `asts` holds a list whose `field` property on its row Schema is an `Option`. */
export const keyedByOptionField = (asts: Places, field: string): boolean => {
  const elements = listElementAsts(asts)
  if (elements.length === 0) return false
  return isOptionAst(fieldAstsOf(elements, field))
}

/** Walks a `PortableCheck` along `segments`, reporting where an `Option` may appear. */
export const walkCheckOptions = (
  root: PortableCheck,
  segments: ReadonlyArray<string>,
): ReadonlyArray<boolean> => {
  const expand = (checks: ReadonlyArray<PortableCheck>): ReadonlyArray<PortableCheck> =>
    checks.flatMap(check => (Check.$is('Union')(check) ? expand(check.members) : [check]))
  let current: ReadonlyArray<PortableCheck> = [root]
  const options: Array<boolean> = []
  for (let i = 0; i <= segments.length; i++) {
    const members = expand(current)
    const optInners: Array<PortableCheck> = []
    const others: Array<PortableCheck> = []
    for (const member of members) {
      if (Check.$is('Option')(member)) optInners.push(member.value)
      else others.push(member)
    }
    options.push(optInners.length > 0)
    if (i < segments.length) {
      const seg = segments[i]!
      const next: Array<PortableCheck> = []
      for (const member of expand([...optInners, ...others])) {
        if (Check.$is('Struct')(member)) {
          for (const field of member.fields) if (field.name === seg) next.push(field.check)
        } else if (Check.$is('List')(member) && ARRAY_INDEX.test(seg)) {
          const el = member.elements[Number(seg)]?.check ?? member.rest[0]
          if (el !== undefined) next.push(el)
        }
      }
      current = next
    }
  }
  return options
}

// Keyed lists -------------------------------------------------------------------

/** Whether an expression is definitely a keyed list of one declaration, may be a scalar keyed list at runtime, or is never keyed. */
export type KeyedSource =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'declared'
      readonly field: string
      readonly structured: StructuredKey | undefined
    }
  | { readonly kind: 'maybe' }

export const NONE_KEYED: KeyedSource = { kind: 'none' }
export const MAYBE_KEYED: KeyedSource = { kind: 'maybe' }

const nonNullLeafAsts = (asts: Places): Places => expandAst(asts).flatMap(present)

/** The keyed list `asts` declare: one declaration, maybe one (a union of lists), or none. */
export const keyedFromAsts = (refuse: Refuse, asts: Places): KeyedSource => {
  const nonNull = nonNullLeafAsts(asts)
  if (nonNull.length === 0) return NONE_KEYED
  const decls = nonNull.map(keyDeclarationOfAst)
  const found = decls.filter((decl): decl is NonNullable<typeof decl> => decl !== undefined)
  if (found.length === 0) return NONE_KEYED
  const first = found[0]!
  const uniform =
    found.length === nonNull.length &&
    found.every(decl => decl.field === first.field && decl.structured === first.structured)
  if (uniform) return { kind: 'declared', field: first.field, structured: first.structured }
  if (found.some(decl => decl.structured !== undefined)) {
    return refuse('a union mixing a structured keyed list with another list')
  }
  return MAYBE_KEYED
}

/** Whether `asts` may hold any keyed list (through Option, unions, or Suspend). */
export const astMayBeKeyed = (asts: Places): boolean =>
  nonNullLeafAsts(asts).some(member => keyDeclarationOfAst(member) !== undefined)

const resolved = (ast: SchemaAST.AST): SchemaAST.AST =>
  SchemaAST.isSuspend(ast) ? ast.thunk() : ast

/** Whether a write to `target` lands inside a keyed list `state` declares, through records, index signatures, lists, Options, and unions. */
const insideKeyed = (state: SchemaAST.AST, target: ReadonlyArray<string>): boolean => {
  const members = (ast: SchemaAST.AST): Places => {
    const current = resolved(ast)
    if (SchemaAST.isUnion(current)) return current.types.flatMap(members)
    const opt = optionInner(current)
    if (Option.isSome(opt)) return members(opt.value)
    return [current]
  }
  let found = false
  target.reduce<Places>(
    (asts, segment) =>
      asts.flatMap(members).flatMap(current => {
        if (Option.isSome(declaredKeyOfAst(current))) found = true
        if (SchemaAST.isObjects(current)) {
          const next: Array<SchemaAST.AST> = []
          for (const property of current.propertySignatures) {
            if (property.name === segment) next.push(property.type)
          }
          for (const sig of current.indexSignatures) {
            if (!SchemaAST.isSymbol(resolved(sig.parameter))) next.push(sig.type)
          }
          return next
        }
        if (SchemaAST.isArrays(current) && ARRAY_INDEX.test(segment)) {
          const next = current.elements[Number(segment)] ?? current.rest[0]
          return next === undefined ? [] : [next]
        }
        return []
      }),
    [state],
  )
  return found
}

// Hold plans --------------------------------------------------------------------

/** The hold plan of `target` under a value of any of `places` (their union where more than one). */
export const planAt = (places: Places, target: ReadonlyArray<string>): Option.Option<HoldPlan> => {
  if (places.length === 0) return Option.none()
  const ast = places.length === 1 ? places[0]! : new SchemaAST.Union(places)
  return Option.map(compileHoldPlan(ast, target), compiled => compiled.plan)
}

const variantMemberAsts = (asts: Places, tag: string, tagValue: unknown): Places => {
  const matched = expandAst(asts).filter(member => {
    if (!SchemaAST.isObjects(member)) return false
    const prop = member.propertySignatures.find(p => p.name === tag)
    return (
      prop !== undefined && SchemaAST.isLiteral(prop.type) && Object.is(prop.type.literal, tagValue)
    )
  })
  return matched.length > 0 ? matched : asts
}

const planIsOption = (plan: HoldPlan): boolean =>
  HoldPlan.$match(plan, {
    Option: () => true,
    Union: ({ members }) => members.some(planIsOption),
    Keyed: () => false,
    Set: () => false,
    Array: () => false,
    Fields: () => false,
    Variants: () => false,
    ByVariant: () => false,
  })

const planFieldIsOption = (plan: HoldPlan, field: string): boolean =>
  HoldPlan.$match(plan, {
    Option: () => false,
    Keyed: () => false,
    Set: () => false,
    Array: () => false,
    Fields: ({ fields, rest, known }) =>
      fields.some(([name, inner]) => name === field && planIsOption(inner)) ||
      (!known.has(field) && Option.exists(rest, planIsOption)),
    Variants: ({ members }) => members.some(([, inner]) => planFieldIsOption(inner, field)),
    ByVariant: ({ members }) => members.some(([, inner]) => planFieldIsOption(inner, field)),
    Union: ({ members }) => members.some(member => planFieldIsOption(member, field)),
  })

/** `plan` as plain JSON data (`@doeixd/metakit/lowered`'s `Plan`), refusing any hold form the lowered runtime cannot execute soundly. */
export const printableHoldPlan = (plan: HoldPlan, refuse: Refuse, asts: Places): Lowered.Plan =>
  HoldPlan.$match(plan, {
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
      if (structured) {
        return refuse('a write constructing a structured keyed list; hold it with Keyed.make')
      }
      if ('fallbackOnIllTyped' in keyedPlan && keyedPlan.fallbackOnIllTyped === true) {
        return refuse('a write to an ambiguous union holding a keyed list')
      }
      if (keyedByOptionField(asts, field) || Option.exists(row, r => planFieldIsOption(r, field))) {
        return refuse(`a write to a keyed list keyed by an Option field "${field}"`)
      }
      const rowAsts = listElementAsts(asts)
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
    Fields: ({ fields, rest, known }): Lowered.Plan => {
      const expanded = expandAst(asts)
      const printedFields = fields.map(
        ([field, inner]) =>
          [field, printableHoldPlan(inner, refuse, stepAst(expanded, field))] as const,
      )
      const restAsts = expanded.flatMap(member =>
        SchemaAST.isObjects(member) ? member.indexSignatures.map(sig => sig.type) : [],
      )
      const printedRest = Option.map(rest, inner => printableHoldPlan(inner, refuse, restAsts))
      return {
        _tag: 'Fields',
        fields: printedFields,
        ...(Option.isSome(printedRest)
          ? {
              rest: printedRest.value,
              ...(known.size > 0 ? { known: [...known].sort() } : {}),
            }
          : {}),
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
    Union: ({ members }): Lowered.Plan => ({
      _tag: 'Union',
      members: members.map(member => printableHoldPlan(member, refuse, asts)),
    }),
  })

// The fact of a definition --------------------------------------------------------

/** What a step holds at one write: the places it writes, and the plan its step rebuilds the value by. */
export interface WriteHeld {
  /** Whether each position from the state to the target may hold an `Option` (none asked where `insideKeyed`). */
  readonly options: ReadonlyArray<boolean>
  readonly leaf: Places
  /** Whether the target lies inside a keyed list the state declares. */
  readonly insideKeyed: boolean
  /** Whether the target holds a declared set. */
  readonly holdsSet: boolean
  /** The plan the step holds the written value by (`write.holds`), or none where it holds none. */
  readonly plan: Option.Option<HoldPlan>
  /** Whether the step holds the value by a plan that it does not record (a write built by hand). */
  readonly unrecorded: boolean
}

/** Where the values of one transition's step hold `Option`s, sets and keyed lists. */
export interface TransitionHeld {
  /** The state's Schema, where the step is read against one. */
  readonly state: Option.Option<SchemaAST.AST>
  /** A read of `state`, `input` or `supplied`: each position's Option, and the places it reaches. */
  readonly read: (segments: ReadonlyArray<string>, refuse: Refuse) => Walked
  /** What the step holds at `write`. */
  readonly write: (
    write: TransitionWrite<unknown, unknown, unknown, unknown>,
    refuse: Refuse,
  ) => WriteHeld
}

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
  const inputPortable = portableCheck(transition.accepts.input)
  const suppliedPortable = portableCheck(transition.accepts.supplied)
  const reads = new Map<string, Walked>()
  const writes = new Map<TransitionWrite<unknown, unknown, unknown, unknown>, WriteHeld>()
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
  const write = (
    written: TransitionWrite<unknown, unknown, unknown, unknown>,
    refuse: Refuse,
  ): WriteHeld =>
    memoized(writes, written, () => {
      const root = Option.getOrThrowWith(state, () =>
        refuse('the transition has no state Schema; lower the machine it is placed in'),
      )
      const recorded = written.holds ?? written.optionHold
      // Inside a keyed list nothing else is asked: the walk below may refuse for a reason a
      // target would give only after this one.
      if (insideKeyed(root, written.target)) {
        return {
          options: [],
          leaf: [],
          insideKeyed: true,
          holdsSet: false,
          plan: Option.none(),
          unrecorded: false,
        }
      }
      const { options, leaf } = walkAstOptions(refuse, [root], written.target)
      return {
        options,
        leaf,
        insideKeyed: false,
        holdsSet: astHoldsSet(leaf),
        plan: Option.fromUndefinedOr(recorded?.held),
        unrecorded: recorded !== undefined && recorded.held === undefined,
      }
    })
  return { state, read, write }
}

/** The Held fact of a transition, read against its own state Schema. */
export const heldOfTransition = fact<AnyTransition, TransitionHeld>({
  id: 'metakit.held.transition',
  version: 1,
  of: transition =>
    transitionHeld(
      transition,
      Option.map(transition.stateSchema, schema => schema.ast),
    ),
})

/** Where each arm of a machine holds its forms, read against the machine's state Schema. */
export interface MachineHeld {
  readonly arm: (transition: AnyTransition) => TransitionHeld
}

/** The Held fact of a machine: each arm's, against the machine's state Schema. */
export const heldOfMachine = fact<Machine<unknown, Readonly<Record<string, unknown>>>, MachineHeld>(
  {
    id: 'metakit.held.machine',
    version: 1,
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
export interface ExprHeld {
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
  version: 1,
  of: exprHeld,
})
