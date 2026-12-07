/**
 * What a lowering keeps while it writes a module: the runtime names the
 * module imports, its constants, the temporaries of the function being
 * written, and `Unlowerable`, the refusal of a part no plain code is written
 * for.
 */
import { Data, Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import * as J from './compileJs.js'
import type * as Lowered from './lowered.js'
import type * as LoweredStructured from './loweredStructured.js'
import * as Node from './node.js'
import * as Path from './path.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { Check, type PortableCheck } from './valueCheck.js'
import { HoldPlan } from './writeHolds.js'

/** The entry a lowered module imports its runtime from. */
export const runtime = '@doeixd/metakit/lowered'

/** The entry a lowered module imports its structured-key runtime from. */
export const structuredRuntime = '@doeixd/metakit/lowered/structured'

/** A part of a definition no lowering writes as plain code: `at` names the part, `detail` why. */
export class Unlowerable extends Data.TaggedError('Unlowerable')<{
  readonly at: string
  readonly detail: string
}> {
  override get message(): string {
    return `${this.at}: ${this.detail}`
  }
}

/** The module being written: the runtime names it calls, and its constants. */
export interface Unit {
  readonly imports: Set<string>
  readonly structuredImports: Set<string>
  readonly constants: Array<readonly [string, J.Js]>
  readonly helpers: Map<string, string>
  count: number
}

/** A function of the module being written: its temporaries, and the elements its folds bind. */
export interface Scope {
  readonly unit: Unit
  readonly at: string
  readonly temps: Array<string>
  readonly elements: ReadonlyMap<Node.Binder, string>
  readonly elementAsts: ReadonlyMap<Node.Binder, ReadonlyArray<SchemaAST.AST>>
  /** The value an unbound read starts from, and the segments it then reads. */
  readonly root: (segments: ReadonlyArray<string>) => readonly [J.Js, ReadonlyArray<string>]
  /** Whether each position along an unbound read (from its root value to its leaf) may hold an Option. */
  readonly optionSteps: (
    segments: ReadonlyArray<string>,
    path?: Node.PathNode,
  ) => ReadonlyArray<boolean>
  /** The Schema ASTs at an unbound path, where the root's Schema is known. */
  readonly rootAst: (
    segments: ReadonlyArray<string>,
    path?: Node.PathNode,
  ) => ReadonlyArray<SchemaAST.AST>
  /**
   * Whether an unbound read may give a keyed list where its path's Schema
   * cannot say (a field of one variant of a union): the state's own plan of
   * where it holds keyed lists (`writeHolds.ts`) names one there.
   */
  readonly mayBeKeyed: (segments: ReadonlyArray<string>, path?: Node.PathNode) => boolean
}

export const fresh = (unit: Unit, prefix: string): string => `${prefix}${unit.count++}`

/** The runtime function `name`, imported by the module. */
export const use = (unit: Unit, name: keyof typeof Lowered): J.Js => {
  unit.imports.add(name)
  return J.name(name)
}

/** The structured-key runtime function `name`, imported from its own entry. */
export const useStructured = (unit: Unit, name: keyof typeof LoweredStructured): J.Js => {
  unit.structuredImports.add(name)
  return J.name(`ks_${name}`)
}

/** `js` as a constant of the module. */
export const hoist = (unit: Unit, prefix: string, js: J.Js): J.Js => {
  const name = fresh(unit, prefix)
  unit.constants.push([name, js])
  return J.name(name)
}

/** A helper constant hoisted at most once per module; `make` runs first so dependencies hoist before it. */
const helper = (unit: Unit, key: string, make: () => J.Js): J.Js => {
  const existing = unit.helpers.get(key)
  if (existing !== undefined) return J.name(existing)
  const js = make()
  const name = fresh(unit, 'o')
  unit.constants.push([name, js])
  unit.helpers.set(key, name)
  return J.name(name)
}

/** Whether `v` has Effect's JSON-encoded `Schema.Option` shape: `{ _tag: 'None' }` or `{ _tag: 'Some', value }`. */
export const isOptHelper = (unit: Unit): J.Js =>
  helper(unit, 'isOpt', () => {
    const v = J.name('v')
    return J.arrow(
      ['v'],
      [
        J.returns(
          J.binary(
            '&&',
            J.binary(
              '&&',
              J.binary('!==', v, J.value(null)),
              J.binary('===', J.typeOf(v), J.value('object')),
            ),
            J.binary(
              '&&',
              J.not(J.invoke(J.member(J.name('Array'), 'isArray'), [v])),
              J.binary(
                '||',
                J.binary('===', J.member(v, '_tag'), J.value('None')),
                J.binary(
                  '&&',
                  J.binary('===', J.member(v, '_tag'), J.value('Some')),
                  J.binary('in', J.value('value'), v),
                ),
              ),
            ),
          ),
        ),
      ],
    )
  })

/** Unwraps one plain tagged Option to its value or null, leaving any other value untouched. */
export const unwrapOptHelper = (unit: Unit): J.Js =>
  helper(unit, 'unwrapOpt', () => {
    const isOpt = isOptHelper(unit)
    const v = J.name('v')
    return J.arrow(
      ['v'],
      [
        J.returns(
          J.choose(
            J.invoke(isOpt, [v]),
            J.choose(
              J.binary('===', J.member(v, '_tag'), J.value('None')),
              J.value(null),
              J.member(v, 'value'),
            ),
            v,
          ),
        ),
      ],
    )
  })

/** Wraps a value as `{ _tag: 'Some', value }` and null/undefined as `{ _tag: 'None' }`. */
export const toOptHelper = (unit: Unit): J.Js =>
  helper(unit, 'toOpt', () => {
    const v = J.name('v')
    return J.arrow(
      ['v'],
      [
        J.returns(
          J.choose(
            J.binary(
              '||',
              J.binary('===', v, J.value(null)),
              J.binary('===', v, J.value(undefined)),
            ),
            J.record([['_tag', J.value('None')]]),
            J.record([
              ['_tag', J.value('Some')],
              ['value', v],
            ]),
          ),
        ),
      ],
    )
  })

/**
 * Value to store at a place that may hold a plain tagged Option: keeps `held`
 * unchanged when it already reads as `v` (preserving no-op identity), wraps
 * `v` when `held` is an Option, and stores `v` as-is otherwise.
 */
export const optSetHelper = (unit: Unit): J.Js =>
  helper(unit, 'optSet', () => {
    const isOpt = isOptHelper(unit)
    const toOpt = toOptHelper(unit)
    const h = J.name('h')
    const v = J.name('v')
    return J.arrow(
      ['h', 'v'],
      [
        J.returns(
          J.choose(
            J.invoke(isOpt, [h]),
            J.choose(
              J.invoke(J.member(J.name('Object'), 'is'), [
                J.choose(
                  J.binary('===', J.member(h, '_tag'), J.value('None')),
                  J.value(null),
                  J.member(h, 'value'),
                ),
                v,
              ]),
              h,
              J.invoke(toOpt, [v]),
            ),
            v,
          ),
        ),
      ],
    )
  })

/** Ensures `v` is held as a scalar `KeyedTable` keyed by `f`, rebuilding plain arrays (or tables keyed differently) via `keyed`. */
export const holdKeyedHelper = (unit: Unit): J.Js =>
  helper(unit, 'holdKeyed', () => {
    const isTable = use(unit, 'isTable')
    const keyed = use(unit, 'keyed')
    const v = J.name('v')
    const f = J.name('f')
    return J.arrow(
      ['v', 'f'],
      [
        J.returns(
          J.choose(
            J.invoke(isTable, [v]),
            J.choose(
              J.binary(
                '&&',
                J.binary('===', J.member(v, 'keyField'), f),
                J.binary('===', J.member(v, 'structured'), J.value(undefined)),
              ),
              v,
              J.invoke(keyed, [f, J.invoke(J.member(v, 'toArray'), [])]),
            ),
            J.choose(
              J.invoke(J.member(J.name('Array'), 'isArray'), [v]),
              J.invoke(keyed, [f, v]),
              v,
            ),
          ),
        ),
      ],
    )
  })

/** A new temporary of the function `scope` writes. */
export const temp = (scope: Scope): string => {
  const name = fresh(scope.unit, 't')
  scope.temps.push(name)
  return name
}

export const refuse = (scope: Scope, detail: string): never => {
  throw new Unlowerable({ at: scope.at, detail })
}

// Walking Schema ASTs and Checks for Option positions --------------------------

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

export const expandAst = (
  asts: ReadonlyArray<SchemaAST.AST>,
  seen: Set<SchemaAST.AST> = new Set(),
): ReadonlyArray<SchemaAST.AST> => {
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

/** Whether `ast` holds a `Schema.Option` directly or in a union (unwrapping `Suspend`). */
export const isOptionAst = (ast: SchemaAST.AST): boolean =>
  expandAst([ast]).some(member => Option.isSome(optionInner(member)))

/** Whether `asts` holds a declared set (`Sets.of`) anywhere inside (structs, lists, keyed lists, options, unions, suspends). */
export const astHoldsSet = (
  asts: ReadonlyArray<SchemaAST.AST>,
  seen: Set<SchemaAST.AST> = new Set(),
): boolean => {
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

const stepAst = (
  asts: ReadonlyArray<SchemaAST.AST>,
  segment: string,
): ReadonlyArray<SchemaAST.AST> => {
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
  scope: Scope,
  roots: SchemaAST.AST | ReadonlyArray<SchemaAST.AST>,
  segments: ReadonlyArray<string>,
): { readonly options: ReadonlyArray<boolean>; readonly leaf: ReadonlyArray<SchemaAST.AST> } => {
  let current: ReadonlyArray<SchemaAST.AST> = Array.isArray(roots) ? roots : [roots]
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
      refuse(scope, 'a union mixing Option with a struct tagged Some or None')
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
export const listElementAsts = (
  asts: ReadonlyArray<SchemaAST.AST>,
): ReadonlyArray<SchemaAST.AST> => {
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
export const fieldAstsOf = (
  asts: ReadonlyArray<SchemaAST.AST>,
  field: string,
): ReadonlyArray<SchemaAST.AST> => {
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
export const keyedByOptionField = (asts: ReadonlyArray<SchemaAST.AST>, field: string): boolean => {
  const elements = listElementAsts(asts)
  if (elements.length === 0) return false
  return expandAst(fieldAstsOf(elements, field)).some(member => Option.isSome(optionInner(member)))
}

const variantMemberAsts = (
  asts: ReadonlyArray<SchemaAST.AST>,
  tag: string,
  tagValue: unknown,
): ReadonlyArray<SchemaAST.AST> => {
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
export const printableHoldPlan = (
  plan: HoldPlan,
  at: Scope,
  asts: ReadonlyArray<SchemaAST.AST>,
): Lowered.Plan =>
  HoldPlan.$match(plan, {
    Option: (optPlan): Lowered.Plan => {
      if ('onlyIfOption' in optPlan && optPlan.onlyIfOption === true) {
        return refuse(at, 'a write to an ambiguous union holding an Option')
      }
      const { inner } = optPlan
      if (asts.length > 0) walkAstOptions(at, asts, [])
      const optInners = expandAst(asts).flatMap(member => Option.toArray(optionInner(member)))
      return Option.isNone(inner)
        ? { _tag: 'Option' }
        : { _tag: 'Option', inner: printableHoldPlan(inner.value, at, optInners) }
    },
    Keyed: (keyedPlan): Lowered.Plan => {
      const { field, structured, row } = keyedPlan
      if (structured) {
        return refuse(at, 'a write constructing a structured keyed list; hold it with Keyed.make')
      }
      if ('fallbackOnIllTyped' in keyedPlan && keyedPlan.fallbackOnIllTyped === true) {
        return refuse(at, 'a write to an ambiguous union holding a keyed list')
      }
      if (keyedByOptionField(asts, field) || Option.exists(row, r => planFieldIsOption(r, field))) {
        return refuse(at, `a write to a keyed list keyed by an Option field "${field}"`)
      }
      const rowAsts = listElementAsts(asts)
      return Option.isNone(row)
        ? { _tag: 'Keyed', field }
        : { _tag: 'Keyed', field, row: printableHoldPlan(row.value, at, rowAsts) }
    },
    Set: () => refuse(at, 'a write to a declared set'),
    Array: ({ elements, rest }): Lowered.Plan => {
      const arrs = expandAst(asts).filter(SchemaAST.isArrays)
      const printedElements = elements.map((el, index) =>
        Option.match(el, {
          onNone: () => null,
          onSome: inner =>
            printableHoldPlan(
              inner,
              at,
              arrs.flatMap(a => (a.elements[index] !== undefined ? [a.elements[index]!] : [])),
            ),
        }),
      )
      const printedRest = Option.map(rest, inner =>
        printableHoldPlan(
          inner,
          at,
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
          [field, printableHoldPlan(inner, at, stepAst(expanded, field))] as const,
      )
      const restAsts = expanded.flatMap(member =>
        SchemaAST.isObjects(member) ? member.indexSignatures.map(sig => sig.type) : [],
      )
      const printedRest = Option.map(rest, inner => printableHoldPlan(inner, at, restAsts))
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
            printableHoldPlan(inner, at, variantMemberAsts(asts, tag, variantTag)),
          ] as const,
      ),
    }),
    ByVariant: ({ at: unionAt, tag, members }): Lowered.Plan => ({
      _tag: 'ByVariant',
      at: unionAt,
      tag,
      members: members.map(
        ([variantTag, inner]) => [variantTag, printableHoldPlan(inner, at, asts)] as const,
      ),
    }),
    Union: ({ members }): Lowered.Plan => ({
      _tag: 'Union',
      members: members.map(member => printableHoldPlan(member, at, asts)),
    }),
  })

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

/** Build a cached resolver for unbound paths in `Compile.expr`, walking each path's root Schema AST. */
export const makeExprPathResolver = (
  node: Node.Node,
): ((
  currentScope: Scope,
  segments: ReadonlyArray<string>,
  path?: Node.PathNode,
) => { readonly options: ReadonlyArray<boolean>; readonly leaf: ReadonlyArray<SchemaAST.AST> }) => {
  const roots = collectPathRoots(node)
  const walkedCache = new WeakMap<
    Node.PathNode,
    { readonly options: ReadonlyArray<boolean>; readonly leaf: ReadonlyArray<SchemaAST.AST> }
  >()
  const walkAnchor = (
    currentScope: Scope,
    anchor: Node.PathRoot,
    segments: ReadonlyArray<string>,
  ): { readonly options: ReadonlyArray<boolean>; readonly leaf: ReadonlyArray<SchemaAST.AST> } => {
    const walked = walkAstOptions(currentScope, anchor.ast, segments.slice(anchor.at.length))
    return anchor.at.length === 0
      ? walked
      : {
          options: [...Array<boolean>(anchor.at.length).fill(false), ...walked.options],
          leaf: walked.leaf,
        }
  }
  return (currentScope, segments, path) => {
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
    let result: {
      readonly options: ReadonlyArray<boolean>
      readonly leaf: ReadonlyArray<SchemaAST.AST>
    }
    if (matched.length === 1) {
      result = walkAnchor(currentScope, matched[0]!, segments)
    } else if (matched.length > 1) {
      const options = Array<boolean>(segments.length + 1).fill(false)
      const leaf: Array<SchemaAST.AST> = []
      for (const anchor of matched) {
        const walked = walkAnchor(currentScope, anchor, segments)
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
        currentScope,
        `the path "${Path.format(segments)}" has no root Schema; build it with Path.from or Expr.in`,
      )
    }
    if (path !== undefined) walkedCache.set(path, result)
    return result
  }
}
