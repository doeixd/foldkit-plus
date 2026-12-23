/**
 * What an expression reads (`readsOfNode`), from its nodes alone: a walker
 * that needs no partial evaluation, so a page that reads a transition's
 * footprint carries none.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from '../absenceShape.js'
import { flatChecks } from '../flatChecks.js'
import * as Node from '../node.js'
import { KEYED_ANNOTATION_KEY } from '../pathSchema.js'

/** A place a term reads: of the environment, or, where `bound` is set, of the element that binder holds. */
export type Read = Pick<Node.PathNode, 'segments' | 'bound'>

interface ListRead extends Read {
  readonly keyFields: Option.Option<ReadonlyArray<string>>
}

const keyFieldsFromAnnotations = (
  annotations: object | undefined,
): ReadonlyArray<string> | undefined => {
  if (annotations === undefined || !(KEYED_ANNOTATION_KEY in annotations)) return undefined
  const raw: unknown = Reflect.get(annotations, KEYED_ANNOTATION_KEY)
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('field' in raw) ||
    typeof raw.field !== 'string'
  ) {
    return undefined
  }
  if (
    'structured' in raw &&
    typeof raw.structured === 'object' &&
    raw.structured !== null &&
    'fields' in raw.structured &&
    Array.isArray(raw.structured.fields)
  ) {
    return raw.structured.fields.filter((f): f is string => typeof f === 'string')
  }
  return [raw.field]
}

const keyFieldsOfAst = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): Option.Option<ReadonlyArray<string>> => {
  let current = ast
  const nextSeen = new Set(seen)
  while (SchemaAST.isSuspend(current)) {
    if (nextSeen.has(current)) return Option.some([])
    nextSeen.add(current)
    current = current.thunk()
  }
  const inner = optionInner(current)
  if (Option.isSome(inner)) return keyFieldsOfAst(inner.value, nextSeen)
  if (SchemaAST.isNull(current) || SchemaAST.isUndefined(current)) return Option.some([])
  if (SchemaAST.isUnion(current)) {
    const collected = new Set<string>()
    for (const member of current.types) {
      const fields = keyFieldsOfAst(member, nextSeen)
      if (Option.isNone(fields)) return Option.none()
      for (const field of fields.value) collected.add(field)
    }
    return Option.some(Array.from(collected))
  }
  const direct = SchemaAST.isDeclaration(current)
    ? keyFieldsFromAnnotations(current.annotations)
    : flatChecks(current.checks)
        .map(check => keyFieldsFromAnnotations(check.annotations))
        .reverse()
        .find(Boolean)
  if (direct !== undefined) return Option.some(direct)
  if (SchemaAST.isArrays(current)) return Option.some([])
  return Option.none()
}

/**
 * Every place `node` reads, the reads of an element whose binder is outside
 * `node` among them: `Option.none()` means unbounded (an opaque term with no
 * declared reads).
 *
 * A `Rows` body's read of its element is a read of every element: under a
 * list at `todos`, a read of the element's `title` reads `todos.*.title`,
 * and under related rows `<relation>.*.title` below the row they point at. A
 * body that reads nothing of its element still reads which elements there
 * are: the list itself.
 */
export const readsOfTerm = (node: Node.Node): Option.Option<ReadonlyArray<Read>> => {
  const seen = new Map<string, Read>()
  let unbounded = false
  const add = (read: Read): void => {
    const k = Node.key(Node.Path({ ...read, ast: Option.none() }))
    if (!seen.has(k)) seen.set(k, read)
  }

  const visitRows = (
    rows: Node.Rows,
    read: (read: Read) => void,
    returnsRows: boolean,
  ): ReadonlyArray<ListRead> => {
    const source: Array<ListRead> = []
    Node.RowsOver.$match(rows.over, {
      List: ({ list }) => visitListSource(list, each => source.push(each), read),
      Related: ({ of: row }) => visitListSource(row, each => source.push(each), read),
    })
    const body: Array<Read> = []
    for (const part of Node.rowsBody(rows)) visit(part, each => body.push(each))
    for (const each of readsOfRows(rows, source, body, returnsRows)) read(each)
    // An inner patch over a keyed list that modifies a key field checks key uniqueness across all rows.
    if (rows.fold.id === 'patch' && !returnsRows && Node.RowsOver.$is('List')(rows.over)) {
      for (const { segments, bound, keyFields } of source) {
        const prefix = bound === undefined ? {} : { bound }
        if (Option.isNone(keyFields)) {
          if (rows.set.length > 0) read({ ...prefix, segments: [...segments, '*'] })
        } else if (rows.set.some(([field]) => keyFields.value.includes(field))) {
          for (const field of keyFields.value) {
            read({ ...prefix, segments: [...segments, '*', field] })
          }
        }
      }
    }
    return source
  }

  const visitListSource = (
    current: Node.Node,
    onBase: (read: ListRead) => void,
    onAux: (read: Read) => void,
  ): void => {
    if (unbounded) return
    Node.$match(current, {
      Lit: () => {},
      Path: ({ segments, bound, ast }) => {
        const keyFields = Option.flatMap(ast, keyFieldsOfAst)
        onBase(bound === undefined ? { segments, keyFields } : { segments, bound, keyFields })
      },
      If: ({ cond, then, otherwise }) => {
        visit(cond, onAux)
        visitListSource(then, onBase, onAux)
        visitListSource(otherwise, onBase, onAux)
      },
      Match: ({ on, cases, otherwise }) => {
        visit(on, onAux)
        for (const [, branch] of cases) visitListSource(branch, onBase, onAux)
        if (Option.isSome(otherwise)) visitListSource(otherwise.value, onBase, onAux)
      },
      Call: ({ op, args }) => {
        if (!Node.isForeign(op) && op.id === 'null.coalesce') {
          for (const arg of args) visitListSource(arg, onBase, onAux)
          return
        }
        // A call can inspect any part of its inputs before it produces a list.
        for (const arg of args) visit(arg, onAux)
      },
      Rows: inner => {
        const returnsRows = inner.fold.id !== 'keep' && inner.fold.id !== 'patch'
        const sources = visitRows(inner, onAux, returnsRows)
        if (inner.fold.id !== 'keep' && inner.fold.id !== 'patch') return
        for (const source of sources) {
          onBase(
            Node.RowsOver.$match(inner.over, {
              List: () => source,
              Related: ({ relation }) => ({
                ...source,
                segments: [...source.segments, Node.relatedSegment(relation.name)],
                keyFields: Option.some([]),
              }),
            }),
          )
        }
      },
      Opaque: () => visit(current, onAux),
    })
  }

  const visit = (current: Node.Node, read: (read: Read) => void): void => {
    if (unbounded) return
    Node.$match(current, {
      Lit: () => {},
      Path: ({ segments, bound }) => read(bound === undefined ? { segments } : { segments, bound }),
      Call: ({ args }) => {
        for (const arg of args) visit(arg, read)
      },
      If: ({ cond, then, otherwise }) => {
        visit(cond, read)
        visit(then, read)
        visit(otherwise, read)
      },
      Match: ({ on, cases, otherwise }) => {
        visit(on, read)
        for (const [, branch] of cases) visit(branch, read)
        if (Option.isSome(otherwise)) visit(otherwise.value, read)
      },
      Opaque: ({ reads }) => {
        if (Option.isNone(reads)) {
          unbounded = true
          return
        }
        for (const segments of reads.value) read({ segments })
      },
      Rows: rows => visitRows(rows, read, true),
    })
  }

  visit(node, add)
  return unbounded ? Option.none() : Option.some(Array.from(seen.values()))
}

/**
 * Collect the static read footprint of `node` in the environment:
 * `Option.none()` means unbounded (an opaque term with no declared reads). A
 * read of an element whose fold is outside `node` is not a read of the
 * environment and is not among them (`readsOfTerm` keeps it).
 */
export const readsOfNode = (node: Node.Node): Option.Option<ReadonlyArray<ReadonlyArray<string>>> =>
  Option.map(readsOfTerm(node), reads =>
    reads.flatMap(({ segments, bound }) => (bound === undefined ? [segments] : [])),
  )

/**
 * What `rows` reads, from what its source and its body read: a body's read
 * of its element is a read of every element, under each place the elements
 * are (the list's own reads, or the slot under the row they point at); a
 * body that reads nothing of its element still reads those places.
 */
export const readsOfRows = (
  rows: Pick<Node.Rows, 'fold' | 'over' | 'binder' | 'value'>,
  source: ReadonlyArray<Read>,
  body: ReadonlyArray<Read>,
  returnsRows = true,
): ReadonlyArray<Read> => {
  const bases = source.map(read =>
    Node.RowsOver.$match(rows.over, {
      List: () => read,
      Related: ({ relation }) => ({
        ...read,
        segments: [...read.segments, Node.relatedSegment(relation.name)],
      }),
    }),
  )
  const isOwn = (read: Read): boolean => read.bound === rows.binder
  const readsElement = body.some(isOwn)
  const returnsWholeRows =
    returnsRows &&
    readsElement &&
    (rows.fold.id === 'keep' ||
      rows.fold.id === 'patch' ||
      (rows.fold.id === 'find' && Option.isNone(rows.value)))
  return [
    ...body.flatMap(read =>
      isOwn(read)
        ? bases.map(base => ({ ...base, segments: [...base.segments, '*', ...read.segments] }))
        : [read],
    ),
    ...(returnsWholeRows
      ? bases.map(base => ({ ...base, segments: [...base.segments, '*'] }))
      : []),
    ...(readsElement ? [] : bases),
  ]
}
