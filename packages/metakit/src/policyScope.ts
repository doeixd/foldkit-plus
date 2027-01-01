/**
 * Scoped related-row fold constructors (`Policy.readable`, `Policy.allRows`).
 * Pure value module (no reader imports).
 */
import { nodeOf } from './term.js'
import { Match } from 'effect'
import type * as Expr from './expr.js'
import {
  readsNext,
  readsSlice,
  ruleOf,
  type EnvOfExpr,
  type Policy,
  type RuleOf,
} from './policyMake.js'
import type { ListRelation, Relation, RelationSource, ScopedRelation } from './relation.js'
import { RelationTypeId, relationRecord } from './relationScope.js'

const unscopedRelationName = <To, From, EL>(
  source: Relation<To, From> | ListRelation<To, From, EL>,
  who: string,
): string =>
  Match.valueTags(source as RelationSource<To, From, EL>, {
    ScopedRelation: () => {
      throw new Error(
        `[metakit/policy] ${who}: relation is already scoped; do not wrap a scoped relation twice`,
      )
    },
    Relation: rel => rel.name,
    ListRelation: list => list.relation.name,
  })

/** Scope a relation so `Relation.*` folds count only rows the principal may read under `rule` of `targetPolicy`. */
export const readable = <
  To,
  From,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  R extends RuleOf<Rules>,
  EL = unknown,
>(
  source: Relation<To, From> | ListRelation<To, From, EL>,
  targetPolicy: Policy<From, Principal, Rules, Input, Always>,
  rule: NoInfer<R>,
): ScopedRelation<To, From, EL & Omit<EnvOfExpr<R>, 'row'>> => {
  const relationName = unscopedRelationName(source, 'Policy.readable')
  const checked = ruleOf(targetPolicy, rule, 'Policy.readable')
  const readRule = nodeOf(checked)
  if (readsNext(readRule) || readsSlice(readRule, 'input')) {
    throw new Error(
      `[metakit/policy] Policy.readable: rule "${checked.name}" reads "next" or "input" (or uses an opaque without declared reads), which a related-row read rule cannot read`,
    )
  }
  return {
    [RelationTypeId]: relationRecord,
    _tag: 'ScopedRelation',
    source,
    scope: {
      _tag: 'Readable',
      relation: relationName,
      policyRule: checked.name,
      readRule,
    },
  }
}

/** Explicitly opt a relation fold into counting all related rows with a required audit `disclosure`. */
export const allRows = <To, From, EL = unknown>(
  source: Relation<To, From> | ListRelation<To, From, EL>,
  options: { readonly disclosure: string },
): ScopedRelation<To, From, EL> => {
  const relationName = unscopedRelationName(source, 'Policy.allRows')
  const disclosure = options.disclosure.trim()
  if (disclosure.length === 0) {
    throw new Error('[metakit/policy] Policy.allRows: disclosure must be a non-empty string')
  }
  return {
    [RelationTypeId]: relationRecord,
    _tag: 'ScopedRelation',
    source,
    scope: {
      _tag: 'AllRows',
      relation: relationName,
      disclosure,
    },
  }
}
