/** A hold plan written as data a page runs, or the refusal of a form the page's runtime cannot rebuild. */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { optionInner } from '../absenceShape.js'
import { absenceKinds } from '../absenceWrite.js'
import { unsaidDetail } from '../placeBefore.js'
import { checkOf } from '../checkOf.js'
import { isRefusal } from '../nodeOps.js'
import { readSelectorShape } from '../keyRow.js'
import type * as Lowered from '../lowered.js'
import type { ChoiceData } from '../loweredChoice.js'
import { madeByKeyBy } from '../loweredTable.js'
import { placeGuideDataOf } from '../placeGuideData.js'
import { matchesTag } from '../portable.js'
import { portableCheck } from '../valueCheck.js'
import { literalTagOf } from '../variantTags.js'
import { HoldPlan, planHoldsOption, planOfEvery } from '../writeHolds.js'
import { declaresNothing } from '../declaresNothing.js'
import {
  expandAst,
  keyedByOptionField,
  listElementAsts,
  stepAst,
  walkAstOptions,
  type Places,
  type Refuse,
} from './heldAsts.js'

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

const planFieldIsOption = (plan: HoldPlan, field: string, refuse: Refuse): boolean =>
  HoldPlan.$match(plan, {
    Option: () => false,
    Absence: ({ inner }) => Option.exists(inner, each => planFieldIsOption(each, field, refuse)),
    Keyed: () => false,
    Set: () => false,
    Array: () => false,
    Fields: ({ fields, rest, known }) => {
      if (known.has(field))
        return fields.some(([name, inner]) => name === field && planHoldsOption(inner))
      const held = rest.at(field)
      if (isRefusal(held)) return refuse(held.detail)
      return held !== undefined && Option.exists(held, planHoldsOption)
    },
    Variants: ({ members }) => members.some(([, inner]) => planFieldIsOption(inner, field, refuse)),
    ByVariant: ({ members }) =>
      members.some(([, inner]) => planFieldIsOption(inner, field, refuse)),
    Recur: ({ body }) =>
      body !== undefined && Option.exists(body(), each => planFieldIsOption(each, field, refuse)),
    Union: ({ members }) => members.some(member => planFieldIsOption(member, field, refuse)),
  })

/** `plan` as plain JSON data (`@doeixd/metakit/lowered`'s `Plan`), refusing any hold form the lowered runtime cannot execute soundly. */
export const printableHoldPlan = (
  plan: HoldPlan,
  refuse: Refuse,
  asts: Places,
): Lowered.PrintedPlan =>
  HoldPlan.$match(plan, {
    Absence: ({ write, forms, inner }): Lowered.PrintedPlan => ({
      _tag: 'Absence',
      write,
      ...(write === 'unsaid' ? { says: unsaidDetail } : {}),
      forms: absenceKinds.filter(kind => forms[kind]),
      ...(Option.isSome(inner) ? { inner: printableHoldPlan(inner.value, refuse, asts) } : {}),
    }),
    Option: (optPlan): Lowered.PrintedPlan => {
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
    Keyed: (keyedPlan): Lowered.PrintedPlan => {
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
        Option.exists(row, r => planFieldIsOption(r, field, refuse))
      ) {
        return refuse(`a write to a keyed list keyed by an Option field "${field}"`)
      }
      return Option.isNone(row)
        ? { _tag: 'Keyed', field }
        : { _tag: 'Keyed', field, row: printableHoldPlan(row.value, refuse, rowAsts) }
    },
    Set: () => refuse('a write to a declared set'),
    Array: ({ elements, rest }): Lowered.PrintedPlan => {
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
    Fields: ({ fields, rest, known, closed }): Lowered.PrintedPlan => {
      if (known.symbols.length > 0) return refuse('a write to a record with a symbol key')
      const expanded = expandAst(asts)
      const printedFields = fields.map(([field, inner]) => {
        if (typeof field !== 'string') return refuse('a write to a record with a symbol key')
        return [field, printableHoldPlan(inner, refuse, stepAst(refuse, asts, field))] as const
      })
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
    Variants: ({ tag, members }): Lowered.PrintedPlan => ({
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
    ByVariant: ({ at: unionAt, tag, members }): Lowered.PrintedPlan => ({
      _tag: 'ByVariant',
      at: unionAt,
      tag,
      members: members.map(
        ([variantTag, inner]) => [variantTag, printableHoldPlan(inner, refuse, asts)] as const,
      ),
    }),
    Recur: () => refuse('a recursive receiver plan'),
    Union: ({ members, choice }): Lowered.PrintedPlan => ({
      _tag: 'Union',
      members:
        choice === undefined ? members.map(member => printableHoldPlan(member, refuse, asts)) : [],
      ...(choice === undefined
        ? {}
        : {
            choice: {
              store: printedChoice(choice, refuse),
              plans: choice.plans.map((each, at) =>
                Option.match(each, {
                  onNone: () => null,
                  onSome: plan => printableHoldPlan(plan, refuse, [choice.alternatives[at]!]),
                }),
              ),
            },
          }),
    }),
  })

/** How a page chooses among the alternatives of a union, as the step does (`storeChoice.ts`). */
const printedChoice = (
  {
    of,
    alternatives,
  }: { readonly of: SchemaAST.AST; readonly alternatives: ReadonlyArray<SchemaAST.AST> },
  refuse: Refuse,
): ChoiceData => ({
  place: Result.getOrElse(placeGuideDataOf(of), detail => refuse(`a write to ${detail}`)),
  checks: alternatives.map(member =>
    declaresNothing(member)
      ? null
      : Option.getOrElse(portableCheck(checkOf(Schema.make(member))), () =>
          refuse(
            'a write to a union whose members only a function in this process tells apart; give each a literal field of its own',
          ),
        ),
  ),
})
