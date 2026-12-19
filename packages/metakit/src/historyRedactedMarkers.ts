/**
 * Redacted markers in a segment's state: where a wire marker stands for a
 * redacted value (`normalizeRedactedMarkers`), and whether a migration node
 * reads through one (`findNonIdentityRedactedRead`). Split from
 * `historyMigrate.ts`, which crosses segments with them.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf, readHeld } from './build.js'
import {
  isNullOrRedacted,
  isOptionOfRedacted,
  isRedactedAst,
  WIRE_REDACTED_ID,
} from './historyEscape.js'
import * as Node from './node.js'
import { recordFields } from './ops/rec.js'
import { nodeReadsRedacted } from './redactedFlow.js'
import { isPlainRecord } from './transitionObserveSchema.js'

const isRedactedMarker = (value: unknown): boolean =>
  isPlainRecord(value) && value._id === WIRE_REDACTED_ID

export const normalizeRedactedMarkers = (
  value: unknown,
  rawAst: SchemaAST.AST,
  path: ReadonlyArray<string>,
  markerPaths: Array<ReadonlyArray<string>>,
): unknown => {
  const ast = SchemaAST.isSuspend(rawAst) ? rawAst.thunk() : SchemaAST.toType(rawAst)
  if (isOptionOfRedacted(ast)) {
    if (isRedactedMarker(value)) {
      markerPaths.push(path)
      return Option.none()
    }
    if (typeof value === 'object' && value !== null && !(value instanceof Set)) {
      const held = readHeld(value)
      if (held !== value && isRedactedMarker(held)) {
        markerPaths.push(path)
        return Option.none()
      }
    }
    return value
  }
  if (Option.isSome(isNullOrRedacted(ast))) {
    if (isRedactedMarker(value)) {
      markerPaths.push(path)
      return null
    }
    return value
  }
  if (SchemaAST.isObjects(ast) && isPlainRecord(value)) {
    let changed = false
    const out: Record<string, unknown> = {}
    const propByName = new Map(
      ast.propertySignatures.flatMap(p =>
        typeof p.name === 'string' ? [[p.name, p] as const] : [],
      ),
    )
    for (const key of Object.keys(value)) {
      const prop = propByName.get(key)
      const val = value[key]
      if (prop !== undefined) {
        const propAst = SchemaAST.isSuspend(prop.type) ? prop.type.thunk() : prop.type
        if (absenceOf(propAst).forms.omitted && isRedactedAst(propAst) && isRedactedMarker(val)) {
          markerPaths.push([...path, key])
          changed = true
          continue
        }
        const nextVal = normalizeRedactedMarkers(val, propAst, [...path, key], markerPaths)
        if (nextVal !== val) changed = true
        out[key] = nextVal
      } else {
        out[key] = val
      }
    }
    return changed ? out : value
  }
  if (SchemaAST.isArrays(ast) && Array.isArray(value)) {
    let changed = false
    const out = value.map((item, idx) => {
      const itemAst = idx < ast.elements.length ? ast.elements[idx]! : ast.rest[0]
      if (itemAst === undefined) return item
      const nextItem = normalizeRedactedMarkers(item, itemAst, [...path, String(idx)], markerPaths)
      if (nextItem !== item) changed = true
      return nextItem
    })
    return changed ? out : value
  }
  return value
}

export const findNonIdentityRedactedRead = (
  node: Node.Node,
  markerPaths: ReadonlyArray<ReadonlyArray<string>>,
): Option.Option<ReadonlyArray<string>> => {
  if (markerPaths.length === 0) return Option.none()
  const fields = recordFields(node)
  if (Option.isSome(fields)) {
    for (const [, valNode] of fields.value) {
      const hit = findNonIdentityRedactedRead(valNode, markerPaths)
      if (Option.isSome(hit)) return hit
    }
    return Option.none()
  }
  return Node.$match(node, {
    Lit: () => Option.none(),
    Path: () => Option.none(),
    Call: () => nodeReadsRedacted(node, markerPaths),
    If: () => nodeReadsRedacted(node, markerPaths),
    Match: () => nodeReadsRedacted(node, markerPaths),
    Opaque: () => nodeReadsRedacted(node, markerPaths),
    Rows: () => nodeReadsRedacted(node, markerPaths),
  })
}
