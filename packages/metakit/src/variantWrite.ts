/**
 * A write under a union of structs: the field it writes may belong to some
 * members only, and the step refuses it unless the member the state holds
 * there declares it, and a write of the tag alone refuses unless it keeps
 * the variant (`docs/semantics.md`, "Writing under a union"). Each reader
 * asks the same question of the state Schema: `variantChecks` says, for a
 * target, which tags the union at each place may hold for the write to go.
 */
import { declaredAt, type Declared } from './indexSignatures.js'
import { Option, Result, SchemaAST } from 'effect'
import * as Node from './node.js'
import { membersDroppingChecks } from './absenceShape.js'
import * as Path from './path.js'
import type { TagWrite, VariantCheck, VariantTag, VariantWrite } from './transitionShape.js'

const isStateTagPath = (node: Node.Node): boolean =>
  Node.$is('Path')(node) &&
  node.bound === undefined &&
  node.segments.length === 2 &&
  node.segments[0] === 'state' &&
  node.segments[1] === '_tag'

const stateGuardVerdict = (node: Node.Node, stateName: string): boolean | undefined =>
  Node.$match(node, {
    Lit: ({ value }) => (typeof value === 'boolean' ? value : undefined),
    Path: () => undefined,
    Opaque: () => undefined,
    Rows: () => undefined,
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return undefined
      if (op.id === 'eq.is' || op.id === 'eq.equals') {
        const [left, right] = args
        if (left !== undefined && right !== undefined) {
          const literal = isStateTagPath(left) ? right : isStateTagPath(right) ? left : undefined
          if (
            literal !== undefined &&
            Node.$is('Lit')(literal) &&
            typeof literal.value === 'string'
          )
            return Node.wellFormed(literal.value) === Node.wellFormed(stateName)
        }
        return undefined
      }
      if (op.id === 'eq.in' || op.id === 'eq.among') {
        const [needle, candidates] = args
        if (
          needle !== undefined &&
          candidates !== undefined &&
          isStateTagPath(needle) &&
          Node.$is('Lit')(candidates) &&
          Array.isArray(candidates.value)
        ) {
          const matches = candidates.value.some(
            value =>
              typeof value === 'string' && Node.wellFormed(value) === Node.wellFormed(stateName),
          )
          if (matches || op.id === 'eq.in') return matches
          return candidates.value.every(value => value != null) ? false : undefined
        }
        return undefined
      }
      if (op.id === 'bool.not') {
        const inner = args[0] === undefined ? undefined : stateGuardVerdict(args[0], stateName)
        return inner === undefined ? undefined : !inner
      }
      if (op.id === 'bool.and') {
        const results = args.map(arg => stateGuardVerdict(arg, stateName))
        if (results.includes(false)) return false
        return results.every(result => result === true) ? true : undefined
      }
      if (op.id === 'bool.or') {
        const results = args.map(arg => stateGuardVerdict(arg, stateName))
        if (results.includes(true)) return true
        return results.length > 0 && results.every(result => result === false) ? false : undefined
      }
      return undefined
    },
    If: ({ cond, then, otherwise }) => {
      const decided = stateGuardVerdict(cond, stateName)
      if (decided === true) return stateGuardVerdict(then, stateName)
      if (decided === false) return stateGuardVerdict(otherwise, stateName)
      const left = stateGuardVerdict(then, stateName)
      const right = stateGuardVerdict(otherwise, stateName)
      return left === right ? left : undefined
    },
    Match: ({ on, cases, otherwise }) => {
      if (!isStateTagPath(on)) return undefined
      const matched = cases.find(([value]) => Node.wellFormed(value) === Node.wellFormed(stateName))
      if (matched !== undefined) return stateGuardVerdict(matched[1], stateName)
      return Option.match(otherwise, {
        onNone: () => undefined,
        onSome: fallback => stateGuardVerdict(fallback, stateName),
      })
    },
  })

/** Whether `node` (a transition guard) is guaranteed false when `state._tag === stateName`. */
export const impossibleInState = (node: Node.Node, stateName: string): boolean =>
  stateGuardVerdict(node, stateName) === false

/** A union of structs, each declaring the field `tag` as a literal of its own. */
export interface Tagged {
  readonly members: ReadonlyArray<SchemaAST.Objects>
  readonly tag: string
  /** Each member's tag, in the members' order. */
  readonly tags: ReadonlyArray<VariantTag>
}

/** Stored tags compare exactly. A term or a database sees only well-formed text. */
export const collapsedTextTags = ({ tags }: Tagged): Option.Option<readonly [string, string]> => {
  const stored = new Map<string, string>()
  for (const tag of tags) {
    if (typeof tag !== 'string') continue
    const text = Node.wellFormed(tag)
    const other = stored.get(text)
    if (other !== undefined) return Option.some([other, tag])
    stored.set(text, tag)
  }
  return Option.none()
}

const literalOf = (ast: SchemaAST.AST): Option.Option<VariantTag> =>
  SchemaAST.isLiteral(ast) &&
  !SchemaAST.isOptional(ast) &&
  (typeof ast.literal === 'string' ||
    typeof ast.literal === 'number' ||
    typeof ast.literal === 'boolean')
    ? Option.some(ast.literal)
    : Option.none()

const propertyOf = (
  member: SchemaAST.Objects,
  name: string,
): Option.Option<SchemaAST.PropertySignature> =>
  Option.fromUndefinedOr(member.propertySignatures.find(prop => prop.name === name))

/**
 * `members` as a tagged union: every one a struct with no index signature,
 * and a field each declares, required, as a literal no other member's is.
 * `_tag` is preferred where several fields would do.
 */
export const taggedUnion = (members: ReadonlyArray<SchemaAST.AST>): Option.Option<Tagged> => {
  const structs = members.filter(SchemaAST.isObjects)
  const [first] = structs
  if (
    first === undefined ||
    structs.length < 2 ||
    structs.length !== members.length ||
    structs.some(member => member.indexSignatures.length > 0)
  ) {
    return Option.none()
  }
  const names = first.propertySignatures.flatMap(prop =>
    typeof prop.name === 'string' ? [prop.name] : [],
  )
  const ordered = names.includes('_tag') ? ['_tag', ...names.filter(n => n !== '_tag')] : names
  for (const tag of ordered) {
    const tags = structs.flatMap(member =>
      Option.toArray(Option.flatMap(propertyOf(member, tag), prop => literalOf(prop.type))),
    )
    if (tags.length === structs.length && new Set(tags).size === tags.length) {
      return Option.some({ members: structs, tag, tags })
    }
  }
  return Option.none()
}

/**
 * The tag of each union a write of `transition` goes under to a field some
 * variants lack, or whose tag it writes, from the root of
 * `{ state, input, supplied }`, read from each write's `variant` record: the
 * step reads it to refuse the write on another variant, so a write of the
 * tag and that write do not commute.
 */
export const variantReads = (transition: {
  readonly writes: ReadonlyArray<{ readonly variant: Result.Result<VariantWrite, string> }>
}): ReadonlyArray<ReadonlyArray<string>> =>
  transition.writes.flatMap(({ variant }) =>
    Result.match(variant, {
      onFailure: () => [],
      onSuccess: ({ checks, tagWrite }) =>
        [...checks, ...Option.toArray(tagWrite)].map(({ at, tag }) => ['state', ...at, tag]),
    }),
  )

/** `variantChecks` under the state Schema `state`, or nothing to check where there is none: the record `Transition.assemble` keeps on each write. */
export const variantOf = (
  state: Option.Option<SchemaAST.AST>,
  target: ReadonlyArray<string>,
): Result.Result<VariantWrite, string> =>
  Option.match(state, {
    onNone: () => Result.succeed({ checks: [], tagWrite: Option.none() }),
    onSome: ast => variantChecks(ast, target),
  })

interface BranchCheck extends VariantCheck {
  readonly allTags: ReadonlyArray<VariantTag>
}

interface BranchChecked {
  readonly checks: ReadonlyArray<BranchCheck>
  readonly tagWrite: Option.Option<TagWrite>
}

const samePlaceAndTag = (
  left: { readonly at: ReadonlyArray<string>; readonly tag: string },
  right: { readonly at: ReadonlyArray<string>; readonly tag: string },
): boolean =>
  left.tag === right.tag &&
  left.at.length === right.at.length &&
  left.at.every((segment, index) => segment === right.at[index])

const sameTagWrite = (left: Option.Option<TagWrite>, right: Option.Option<TagWrite>): boolean =>
  Option.match(left, {
    onNone: () => Option.isNone(right),
    onSome: l => Option.exists(right, r => samePlaceAndTag(l, r)),
  })

/** Merge inner branch checks across surviving variants; fails when flat checks cannot express them soundly. */
const mergeBranches = (
  at: ReadonlyArray<string>,
  surviving: ReadonlyArray<BranchChecked>,
): Result.Result<BranchChecked, string> => {
  const [first, ...rest] = surviving
  if (first === undefined) return Result.succeed({ checks: [], tagWrite: Option.none() })
  if (rest.length === 0) return Result.succeed(first)
  const conflict = () =>
    Result.fail(`depends on which variant "${Path.format(at)}" holds: write the whole value`)
  if (!rest.every(branch => sameTagWrite(first.tagWrite, branch.tagWrite))) return conflict()
  if (!rest.every(branch => branch.checks.length === first.checks.length)) return conflict()
  const merged: Array<BranchCheck> = []
  for (const check of first.checks) {
    const matched: Array<BranchCheck> = [check]
    for (const branch of rest) {
      const other = branch.checks.find(candidate => samePlaceAndTag(candidate, check))
      if (other === undefined) return conflict()
      matched.push(other)
    }
    const allowed: Array<VariantTag> = []
    const allTags: Array<VariantTag> = []
    for (const each of matched) {
      for (const value of each.allowed) {
        if (!allowed.some(seen => Object.is(seen, value))) allowed.push(value)
      }
      for (const value of each.allTags) {
        if (!allTags.some(seen => Object.is(seen, value))) allTags.push(value)
      }
    }
    // Soundness: no merged allowed tag may be a disallowed tag of another surviving branch.
    for (const each of matched) {
      const disallowed = each.allTags.filter(
        value => !each.allowed.some(ok => Object.is(ok, value)),
      )
      if (disallowed.some(bad => allowed.some(ok => Object.is(ok, bad)))) return conflict()
    }
    merged.push({ ...check, allowed, allTags })
  }
  return Result.succeed({ checks: merged, tagWrite: first.tagWrite })
}

/** A property and every matching signature constrain the same value. Unlike
 * alternative branches, they must all permit the write for the tag held. */
const walkDeclarations = (
  declarations: ReadonlyArray<Declared>,
  target: ReadonlyArray<string>,
  start: number,
  inBranch: boolean,
): Result.Result<Option.Option<BranchChecked>, string> => {
  const checks: Array<BranchCheck> = []
  let tagWrite = Option.none<TagWrite>()
  let found = false
  for (const declaration of declarations) {
    const branch = walkBranch(declaration.type, target, start, inBranch)
    if (Result.isFailure(branch)) return branch
    if (Option.isNone(branch.success)) continue
    found = true
    const inner = branch.success.value
    // A tag write can only be the final segment of this same target.
    if (Option.isSome(inner.tagWrite)) tagWrite = inner.tagWrite
    for (const check of inner.checks) {
      const index = checks.findIndex(known => samePlaceAndTag(known, check))
      if (index < 0) {
        checks.push(check)
        continue
      }
      const prior = checks[index]!
      checks[index] = {
        ...prior,
        allowed: prior.allowed.filter(tag => check.allowed.some(other => Object.is(tag, other))),
        allTags: prior.allTags.filter(tag => check.allTags.some(other => Object.is(tag, other))),
      }
    }
  }
  return Result.succeed(found ? Option.some({ checks, tagWrite }) : Option.none())
}

/**
 * Walk `target` from `start` under `root`. Succeeds with `Option.none()` when
 * `inBranch` and `root` does not declare the remaining path; succeeds with
 * `Option.some({ checks, tagWrite })` when it may; fails when flat checks
 * cannot guard the write soundly.
 */
const walkBranch = (
  root: SchemaAST.AST,
  target: ReadonlyArray<string>,
  start: number,
  inBranch: boolean,
): Result.Result<Option.Option<BranchChecked>, string> => {
  const checks: Array<BranchCheck> = []
  let tagWrite = Option.none<TagWrite>()
  const absent = (): Result.Result<Option.Option<BranchChecked>, string> =>
    Result.succeed(inBranch ? Option.none() : Option.some({ checks, tagWrite }))
  let ast = root
  for (let index = start; index < target.length; index++) {
    const field = target[index]!
    if (Option.isSome(Path.optionInner(ast))) break
    const members = membersDroppingChecks(ast)
    if (members.length === 0) return absent()
    const [only] = members
    if (only !== undefined && members.length === 1) {
      if (SchemaAST.isUnknown(only) || SchemaAST.isAny(only) || SchemaAST.isObjectKeyword(only)) {
        break
      }
      if (SchemaAST.isArrays(only)) {
        const element = only.elements[Number(field)] ?? only.rest[0]
        if (element === undefined) return absent()
        ast = element
        continue
      }
      if (!SchemaAST.isObjects(only)) return absent()
      const declarations = declaredAt(only, field)
      if (declarations.length === 0) return absent()
      if (declarations.length === 1) {
        ast = declarations[0]!.type
        continue
      }
      const inner = walkDeclarations(declarations, target, index + 1, inBranch)
      if (Result.isFailure(inner) || Option.isNone(inner.success)) return inner
      checks.push(...inner.success.value.checks)
      tagWrite = inner.success.value.tagWrite
      break
    }
    const structs = members.filter(SchemaAST.isObjects)
    const declaring = structs
      .map(member => declaredAt(member, field))
      .filter(parts => parts.length > 0)
    if (declaring.length === 0 && structs.length === 0) return absent()
    if (inBranch && declaring.length === 0) return Result.succeed(Option.none())
    const at = target.slice(0, index)
    const tagged = taggedUnion(members)
    // A tag is a literal, so a target naming one ends there.
    if (Option.exists(tagged, ({ tag }) => tag === field)) {
      tagWrite = Option.some({ at, tag: field })
    }
    let pushedCheck = false
    if (declaring.length < members.length) {
      if (Option.isNone(tagged)) {
        return Result.fail(
          `is a field of only some members of the union at "${Path.format(at)}", which no literal field tells apart: write the whole value`,
        )
      }
      const { tags, members: variants } = tagged.value
      checks.push({
        at,
        tag: tagged.value.tag,
        field,
        allowed: tags.filter((_, n) => Option.isSome(propertyOf(variants[n]!, field))),
        allTags: tags,
      })
      pushedCheck = true
    }
    const types = new Set(declaring.flatMap(parts => parts.map(prop => prop.type)))
    const [next] = types
    if (next === undefined) break
    if (types.size > 1) {
      if (index + 1 >= target.length) break
      if (Option.isNone(tagged)) {
        const checked: Array<BranchChecked> = []
        for (const declarations of declaring) {
          const outcome = walkDeclarations(declarations, target, index + 1, true)
          if (Result.isFailure(outcome)) return outcome
          if (Option.isNone(outcome.success)) {
            return Result.fail(
              `is a field of only some members of the union at "${Path.format(at)}", which no literal field tells apart: write the whole value`,
            )
          }
          checked.push(outcome.success.value)
        }
        const merged = mergeBranches(at, checked)
        if (Result.isFailure(merged)) return Result.fail(merged.failure)
        checks.push(...merged.success.checks)
        if (Option.isSome(merged.success.tagWrite)) tagWrite = merged.success.tagWrite
        break
      }
      const { tags, members: variants } = tagged.value
      const survivingTags: Array<VariantTag> = []
      const survivingChecked: Array<BranchChecked> = []
      let firstBlocked: string | undefined
      for (const [n, variant] of variants.entries()) {
        const prop = propertyOf(variant, field)
        if (Option.isNone(prop)) continue
        const outcome = walkBranch(prop.value.type, target, index + 1, true)
        if (Result.isFailure(outcome)) {
          firstBlocked ??= outcome.failure
          continue
        }
        if (Option.isNone(outcome.success)) continue
        survivingTags.push(tags[n]!)
        survivingChecked.push(outcome.success.value)
      }
      if (survivingTags.length === 0) {
        if (firstBlocked !== undefined) return Result.fail(firstBlocked)
        if (inBranch) return Result.succeed(Option.none())
      }
      if (survivingTags.length < variants.length) {
        const refined: BranchCheck = {
          at,
          tag: tagged.value.tag,
          field,
          allowed: survivingTags,
          allTags: tags,
        }
        if (pushedCheck) checks[checks.length - 1] = refined
        else checks.push(refined)
      }
      if (firstBlocked !== undefined) return Result.fail(firstBlocked)
      const merged = mergeBranches(at, survivingChecked)
      if (Result.isFailure(merged)) return Result.fail(merged.failure)
      checks.push(...merged.success.checks)
      if (Option.isSome(merged.success.tagWrite)) tagWrite = merged.success.tagWrite
      break
    }
    ast = next
  }
  return Result.succeed(Option.some({ checks, tagWrite }))
}

/**
 * The unions of structs `target` passes through, from the state Schema `state`,
 * each where `target`'s next segment is a field of some members only (where
 * every member declares it there is nothing to check), and the union whose
 * tag `target` names, if it ends at one. Where members declare a shared field
 * with different Schemas and `target` continues below it, each variant branch
 * is checked recursively. It fails, with why the write is refused (to follow
 * the target's name), where such a union has no tag (`taggedUnion`) or where
 * surviving branches require conflicting inner checks.
 */
export const variantChecks = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Result.Result<VariantWrite, string> =>
  Result.map(walkBranch(state, target, 0, false), found =>
    Option.match(found, {
      onNone: () => ({ checks: [], tagWrite: Option.none() }),
      onSome: ({ checks, tagWrite }) => ({
        checks: checks.map(({ at, tag, field, allowed }) => ({ at, tag, field, allowed })),
        tagWrite,
      }),
    }),
  )
