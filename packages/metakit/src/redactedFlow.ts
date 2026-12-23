/**
 * Reader-free AST secret-flow analysis and redacted-path truncation shared by
 * `@doeixd/metakit/migration` and `@doeixd/metakit/history`.
 *
 * Enforces that guards/postconditions never read a `Schema.Redacted` place,
 * transforms/upcasts never copy a `Schema.Redacted` place into a plain target,
 * and reported failure paths stop at the first redacted ancestor.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { optionInner } from './absenceShape.js'
import { signaturesOf } from './indexSignatures.js'
import * as Node from './node.js'
import { recordFields } from './ops/rec.js'
import { keyedListOf, SET_ANNOTATION_KEY, setListOf } from './pathSchema.js'
import { isObject } from './stateCopyMarks.js'
import { Segment } from './storedPath.js'
import { classFields, mapOf, redactedInner, representationOf } from './wholeCheckForms.js'

const setElementOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  if (ast.annotations !== undefined && Object.hasOwn(ast.annotations, SET_ANNOTATION_KEY)) {
    return Option.map(setListOf(ast), s => s.element)
  }
  return representationOf(ast) === 'effect/schema/ReadonlySet' && ast.typeParameters.length === 1
    ? Option.some(ast.typeParameters[0]!)
    : Option.none()
}

/** Whether `ast` is directly a `Schema.Redacted` declaration. */
export const isRedactedAst = (ast: SchemaAST.AST): boolean => Option.isSome(redactedInner(ast))

/** Whether `ast` is a `Schema.NullOr(Schema.Redacted(T))` union. */
export const isNullOrRedacted = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isUnion(ast) || ast.types.length !== 2) return Option.none()
  const info = absenceOf(ast)
  if (!info.declaresNull || info.declaresUndefined || info.present.length !== 1)
    return Option.none()
  const inner = info.present[0]!
  return isRedactedAst(inner) ? Option.some(inner) : Option.none()
}

/** Whether `ast` is a `Schema.Option(Schema.Redacted(T))` declaration. */
export const isOptionOfRedacted = (ast: SchemaAST.AST): boolean =>
  Option.exists(optionInner(ast), isRedactedAst)

/** Whether `ast` (unwrapping Suspend) is a redacted leaf (`Redacted`, `Option<Redacted>`, or `NullOr<Redacted>`). */
export const isRedactedLeafAst = (ast: SchemaAST.AST): boolean => {
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  return isRedactedAst(cur) || isOptionOfRedacted(cur) || Option.isSome(isNullOrRedacted(cur))
}

const unwrapToBranches = (
  ast: SchemaAST.AST,
  seen = new Set<SchemaAST.AST>(),
): ReadonlyArray<SchemaAST.AST> => {
  if (seen.has(ast)) return []
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const info = absenceOf(cur)
  if (info.isOption || SchemaAST.isUnion(cur)) {
    return info.present.flatMap(member => unwrapToBranches(member, new Set(seen)))
  }
  const cls = classFields(cur)
  if (Option.isSome(cls)) return unwrapToBranches(cls.value, seen)
  return [cur]
}

/** Whether any branch of `ast` is a `Schema.Redacted` declaration. */
export const isRedactedBranch = (ast: SchemaAST.AST): boolean =>
  unwrapToBranches(ast).some(isRedactedAst)

const expandNonNullBranches = (
  ast: SchemaAST.AST,
  seen = new Set<SchemaAST.AST>(),
): ReadonlyArray<SchemaAST.AST> => {
  if (seen.has(ast)) return []
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (isRedactedLeafAst(cur)) return [cur]
  const info = absenceOf(cur)
  if (info.isOption || SchemaAST.isUnion(cur)) {
    return info.present.flatMap(member => expandNonNullBranches(member, new Set(seen)))
  }
  const cls = classFields(cur)
  if (Option.isSome(cls)) return expandNonNullBranches(cls.value, seen)
  return [cur]
}

export const stepAstField = (
  asts: ReadonlyArray<SchemaAST.AST>,
  name: string | symbol,
): ReadonlyArray<SchemaAST.AST> => {
  const next: Array<SchemaAST.AST> = []
  for (const raw of asts) {
    for (const ast of unwrapToBranches(raw)) {
      if (SchemaAST.isObjects(ast)) {
        const prop = ast.propertySignatures.find(p => p.name === name)
        if (prop !== undefined) next.push(prop.type)
        else if (typeof name === 'string') {
          for (const sig of signaturesOf(ast, name)) next.push(sig.type)
        }
      }
    }
  }
  return next
}

export const stepAstElement = (
  asts: ReadonlyArray<SchemaAST.AST>,
  index?: number,
): ReadonlyArray<SchemaAST.AST> => {
  const next: Array<SchemaAST.AST> = []
  for (const raw of asts) {
    for (const ast of unwrapToBranches(raw)) {
      const keyed = keyedListOf(ast)
      if (Option.isSome(keyed)) {
        const row = keyed.value.list.rest[0]
        if (row !== undefined) next.push(row)
        continue
      }
      const setEl = setElementOf(ast)
      if (Option.isSome(setEl)) {
        next.push(setEl.value)
        continue
      }
      const map = mapOf(ast)
      if (Option.isSome(map)) {
        next.push(map.value.value)
        continue
      }
      if (SchemaAST.isArrays(ast)) {
        if (index !== undefined && index < ast.elements.length) {
          next.push(ast.elements[index]!)
        } else if (ast.rest.length > 0) {
          next.push(ast.rest[0]!)
        }
        continue
      }
      if (SchemaAST.isObjects(ast)) {
        for (const sig of ast.indexSignatures) next.push(sig.type)
      }
    }
  }
  return next
}

/** Collect all redacted path prefixes under `ast`, rooted at `prefix` (ancestor-stack cycle detection). */
export const collectRedactedPaths = (
  ast: SchemaAST.AST,
  prefix: ReadonlyArray<string>,
  out: Array<ReadonlyArray<string>> = [],
  visiting = new Set<SchemaAST.AST>(),
): ReadonlyArray<ReadonlyArray<string>> => {
  if (visiting.has(ast)) return out
  visiting.add(ast)
  try {
    if (SchemaAST.isSuspend(ast)) return collectRedactedPaths(ast.thunk(), prefix, out, visiting)
    if (isRedactedLeafAst(ast)) {
      out.push(prefix)
      return out
    }
    const opt = optionInner(ast)
    if (Option.isSome(opt)) return collectRedactedPaths(opt.value, prefix, out, visiting)
    const cls = classFields(ast)
    if (Option.isSome(cls)) return collectRedactedPaths(cls.value, prefix, out, visiting)
    const keyed = keyedListOf(ast)
    if (Option.isSome(keyed)) {
      const row = keyed.value.list.rest[0]
      if (row !== undefined) collectRedactedPaths(row, [...prefix, '*'], out, visiting)
      return out
    }
    const setEl = setElementOf(ast)
    if (Option.isSome(setEl)) {
      return collectRedactedPaths(setEl.value, [...prefix, '*'], out, visiting)
    }
    const map = mapOf(ast)
    if (Option.isSome(map)) {
      return collectRedactedPaths(map.value.value, [...prefix, '*'], out, visiting)
    }
    if (SchemaAST.isUnion(ast)) {
      for (const member of ast.types) collectRedactedPaths(member, prefix, out, visiting)
      return out
    }
    if (SchemaAST.isObjects(ast)) {
      for (const prop of ast.propertySignatures) {
        if (typeof prop.name === 'string') {
          collectRedactedPaths(prop.type, [...prefix, prop.name], out, visiting)
        }
      }
      for (const sig of ast.indexSignatures) {
        collectRedactedPaths(sig.type, [...prefix, '*'], out, visiting)
      }
      return out
    }
    if (SchemaAST.isArrays(ast)) {
      for (let i = 0; i < ast.elements.length; i++) {
        collectRedactedPaths(ast.elements[i]!, [...prefix, String(i)], out, visiting)
      }
      for (const rest of ast.rest) {
        collectRedactedPaths(rest, [...prefix, '*'], out, visiting)
      }
      return out
    }
    return out
  } finally {
    visiting.delete(ast)
  }
}

/** Whether concrete/wildcard `path` overlaps `prefix`. */
const pathMatchesPrefix = (path: ReadonlyArray<string>, prefix: ReadonlyArray<string>): boolean => {
  const len = Math.min(path.length, prefix.length)
  for (let i = 0; i < len; i++) {
    const a = path[i]!
    const b = prefix[i]!
    if (a !== '*' && b !== '*' && a !== b) return false
  }
  return true
}

/** Check whether `node` reads any path in `redactedPaths` (Opaque and foreign calls fail closed). */
export const nodeReadsRedacted = (
  node: Node.Node,
  redactedPaths: ReadonlyArray<ReadonlyArray<string>>,
): Option.Option<ReadonlyArray<string>> => {
  if (redactedPaths.length === 0) return Option.none()
  return Node.$match(node, {
    Lit: () => Option.none(),
    Path: ({ segments, bound }) => {
      if (bound !== undefined) return Option.none()
      const hit = redactedPaths.find(p => pathMatchesPrefix(segments, p))
      return hit === undefined ? Option.none() : Option.some(hit)
    },
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.some(redactedPaths[0]!)
      for (const arg of args) {
        const hit = nodeReadsRedacted(arg, redactedPaths)
        if (Option.isSome(hit)) return hit
      }
      return Option.none()
    },
    If: ({ cond, then, otherwise }) =>
      Option.orElse(nodeReadsRedacted(cond, redactedPaths), () =>
        Option.orElse(nodeReadsRedacted(then, redactedPaths), () =>
          nodeReadsRedacted(otherwise, redactedPaths),
        ),
      ),
    Match: ({ on, cases, otherwise }) => {
      const hitOn = nodeReadsRedacted(on, redactedPaths)
      if (Option.isSome(hitOn)) return hitOn
      for (const [, branch] of cases) {
        const hit = nodeReadsRedacted(branch, redactedPaths)
        if (Option.isSome(hit)) return hit
      }
      return Option.flatMap(otherwise, o => nodeReadsRedacted(o, redactedPaths))
    },
    Opaque: () => Option.some(redactedPaths[0]!),
    Rows: ({ over, where, value, set }) => {
      const hitSrc = nodeReadsRedacted(Node.rowsSource(over), redactedPaths)
      if (Option.isSome(hitSrc)) return hitSrc
      if (Option.isSome(where)) {
        const hitW = nodeReadsRedacted(where.value, redactedPaths)
        if (Option.isSome(hitW)) return hitW
      }
      if (Option.isSome(value)) {
        const hitV = nodeReadsRedacted(value.value, redactedPaths)
        if (Option.isSome(hitV)) return hitV
      }
      for (const [, expr] of set) {
        const hitS = nodeReadsRedacted(expr, redactedPaths)
        if (Option.isSome(hitS)) return hitS
      }
      return Option.none()
    },
  })
}

/**
 * Whether `target` under `targetAst` is redacted in EVERY union variant that
 * can inhabit `target`. A union where one variant redacts a field and another
 * keeps it plain is NOT a redacted target.
 */
export const isRedactedTarget = (
  targetAst: SchemaAST.AST,
  target: ReadonlyArray<string>,
): boolean => {
  if (target.some(seg => seg === '*')) return false
  let branches: ReadonlyArray<SchemaAST.AST> = expandNonNullBranches(SchemaAST.toType(targetAst))
  if (branches.length === 0) return false
  for (const seg of target) {
    if (branches.every(isRedactedLeafAst)) return true
    const next: Array<SchemaAST.AST> = []
    for (const branch of branches) {
      if (isRedactedLeafAst(branch)) {
        next.push(branch)
        continue
      }
      if (SchemaAST.isObjects(branch)) {
        const prop = branch.propertySignatures.find(p => p.name === seg)
        if (prop !== undefined) {
          next.push(...expandNonNullBranches(prop.type))
          continue
        }
        for (const sig of signaturesOf(branch, seg)) {
          next.push(...expandNonNullBranches(sig.type))
        }
      } else if (/^\d+$/.test(seg)) {
        for (const child of stepAstElement([branch], Number(seg))) {
          next.push(...expandNonNullBranches(child))
        }
      }
    }
    if (next.length === 0) return false
    branches = next
  }
  return branches.length > 0 && branches.every(isRedactedLeafAst)
}

/** A detected flow from a redacted source path into a non-redacted target place. */
interface RedactedFlowViolation {
  readonly source: ReadonlyArray<string>
  readonly target: ReadonlyArray<string>
}

/**
 * Check whether `node` (producing a value of `targetAst` at `target`) flows
 * any path in `sourceRedacted` into a non-redacted place, or branches on a
 * redacted value (implicit control-flow leak).
 */
export const findRedactedFlowViolation = (
  node: Node.Node,
  targetAst: SchemaAST.AST,
  sourceRedacted: ReadonlyArray<ReadonlyArray<string>>,
  target: ReadonlyArray<string> = [],
): Option.Option<RedactedFlowViolation> => {
  if (sourceRedacted.length === 0) return Option.none()
  if (isRedactedTarget(targetAst, target)) return Option.none()

  const fields = recordFields(node)
  if (Option.isSome(fields)) {
    for (const [fieldName, valNode] of fields.value) {
      const sub = findRedactedFlowViolation(valNode, targetAst, sourceRedacted, [
        ...target,
        fieldName,
      ])
      if (Option.isSome(sub)) return sub
    }
    return Option.none()
  }

  return Node.$match(node, {
    If: ({ cond, then, otherwise }) => {
      const condHit = nodeReadsRedacted(cond, sourceRedacted)
      if (Option.isSome(condHit)) return Option.some({ source: condHit.value, target })
      return Option.orElse(findRedactedFlowViolation(then, targetAst, sourceRedacted, target), () =>
        findRedactedFlowViolation(otherwise, targetAst, sourceRedacted, target),
      )
    },
    Match: ({ on, cases, otherwise }) => {
      const onHit = nodeReadsRedacted(on, sourceRedacted)
      if (Option.isSome(onHit)) return Option.some({ source: onHit.value, target })
      for (const [, branch] of cases) {
        const hit = findRedactedFlowViolation(branch, targetAst, sourceRedacted, target)
        if (Option.isSome(hit)) return hit
      }
      return Option.flatMap(otherwise, o =>
        findRedactedFlowViolation(o, targetAst, sourceRedacted, target),
      )
    },
    Lit: () => Option.none(),
    Path: () => Option.map(nodeReadsRedacted(node, sourceRedacted), source => ({ source, target })),
    Call: () => Option.map(nodeReadsRedacted(node, sourceRedacted), source => ({ source, target })),
    Opaque: () =>
      Option.map(nodeReadsRedacted(node, sourceRedacted), source => ({ source, target })),
    Rows: () => Option.map(nodeReadsRedacted(node, sourceRedacted), source => ({ source, target })),
  })
}

/** Throw at definition time if `node` reads any path in `sourceRedacted`. */
export const assertNoRedactedRead = (
  node: Node.Node,
  sourceRedacted: ReadonlyArray<ReadonlyArray<string>>,
  who: string,
  clause: string,
): void => {
  const hit = nodeReadsRedacted(node, sourceRedacted)
  if (Option.isSome(hit)) {
    throw new Error(
      `[metakit] ${who}: ${clause} cannot read redacted place "${hit.value.join('.')}"`,
    )
  }
}

/** Throw at definition time if `node` leaks any path in `sourceRedacted` into a plain place of `targetAst`. */
export const assertNoRedactedLeak = (
  node: Node.Node,
  targetAst: SchemaAST.AST,
  sourceRedacted: ReadonlyArray<ReadonlyArray<string>>,
  who: string,
  clause: string,
): void => {
  const hit = findRedactedFlowViolation(node, targetAst, sourceRedacted)
  if (Option.isSome(hit)) {
    const targetName = hit.value.target.length === 0 ? '<root>' : hit.value.target.join('.')
    throw new Error(
      `[metakit] ${who}: ${clause} cannot flow redacted place "${hit.value.source.join('.')}" into plain target "${targetName}"`,
    )
  }
}

/** Stop a string path at its first redacted ancestor under `stateAst`. */
export const stopStringPathAtRedacted = (
  stateAst: SchemaAST.AST | undefined,
  path: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (stateAst === undefined || path.length === 0) return path
  let current: ReadonlyArray<SchemaAST.AST> = [SchemaAST.toType(stateAst)]
  if (current.some(isRedactedBranch)) return []
  for (let i = 0; i < path.length; i++) {
    const seg = path[i]!
    const byField = stepAstField(current, seg)
    const next =
      byField.length > 0
        ? byField
        : stepAstElement(current, /^\d+$/.test(seg) ? Number(seg) : undefined)
    if (next.some(isRedactedBranch)) return path.slice(0, i + 1)
    if (next.length === 0) return path
    current = next
  }
  return path
}

/** Whether `segment` names a map's key by an object: the caller's own, which no Schema has admitted and an error would hand on. */
export const holdsObject = (segment: Segment): boolean =>
  segment._tag === 'Key' && (isObject(segment.key) || typeof segment.key === 'function')

/** A runtime `Segment` path that can be told: it ends at its first redacted ancestor under `stateAst`, and before a key that is an object. */
export const stopSegmentsAtRedacted = (
  stateAst: SchemaAST.AST | undefined,
  given: ReadonlyArray<Segment>,
): ReadonlyArray<Segment> => {
  const held = given.findIndex(holdsObject)
  const segments = held === -1 ? given : given.slice(0, held)
  if (stateAst === undefined || segments.length === 0) return segments
  let current: ReadonlyArray<SchemaAST.AST> = [SchemaAST.toType(stateAst)]
  if (current.some(isRedactedBranch)) return []
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!
    const next = Segment.$match(seg, {
      Field: ({ name }) => stepAstField(current, name),
      Index: ({ index }) => stepAstElement(current, index),
      Key: () => stepAstElement(current),
    })
    if (next.some(isRedactedBranch) || next.length === 0) return segments.slice(0, i + 1)
    current = next
  }
  return segments
}
