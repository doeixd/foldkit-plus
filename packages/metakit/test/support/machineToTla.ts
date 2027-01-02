/**
 * Test-only independent structural translator from a declarative MetaKit
 * `Machine` AST to TLA+ (`tla-ts` TLC), serving as the independent formal
 * reachability oracle for `Temporal.explore` and `Temporal.reach` (Row 299 /
 * W12 item 81, Pillar 3 Bridge B).
 *
 * Architectural contract:
 * - Imports ZERO production evaluators (`ops/eval.ts`, `transitionStep.ts`,
 *   `temporalBfs.ts`, `temporal*.ts`).
 * - Refuses unsupported AST nodes, operators, or Schema shapes by name
 *   (`MachineToTlaUnsupportedError`) — never silently approximates or drops.
 * - Takes flat structs of booleans, integers, strings, literals, nullable
 *   scalars and tuples of finite scalars, and rules on the whole state that
 *   have terms. An admitted guard whose writes the state refuses is recorded
 *   as a defect, not a step.
 * - Compares exact canonical reachable-state sets, labelled edges, dead-end
 *   sets (distinguishing admitted self-loops from dead ends and from TLA+
 *   stuttering), and shortest-path witnesses.
 */
import * as Path from '../../src/path.js'
import { Option, type Schema, SchemaAST } from 'effect'
import { check, parseConfig, type Value } from 'tla'
import type { AnyMachine, StateOf, TagOf } from '../../src/historyTypes.js'
import { isClientArm } from '../../src/machineTypes.js'
import * as Expr from '../../src/expr.js'
import * as Node from '../../src/node.js'
import type { Transition } from '../../src/transitionShape.js'

/** Named refusal thrown when a Machine uses a construct outside the structural TLA+ fragment. */
export class MachineToTlaUnsupportedError extends Error {
  readonly kind: string
  constructor(kind: string, detail: string) {
    super(`[machineToTla] unsupported ${kind}: ${detail}`)
    this.name = 'MachineToTlaUnsupportedError'
    this.kind = kind
  }
}

/** Sentinel TLA+ model value representing MetaKit's `null` without colliding with strings/numbers. */
const TLA_NULL = 'MK_NULL'

type ScalarValue = boolean | number | string | null
/** A state field's value: a scalar, or a tuple of them. */
export type FieldValue = ScalarValue | ReadonlyArray<FieldValue>

interface FieldSpec {
  readonly name: string
  readonly nullable: boolean
  /** `string` is admitted as state only: no input of it can be enumerated. */
  readonly kind: 'boolean' | 'int' | 'string' | 'literal-string' | 'literal-number' | 'tuple'
  readonly min?: number
  readonly max?: number
  readonly literals?: ReadonlyArray<string | number>
  /** A tuple's elements, each a finite scalar. */
  readonly elements?: ReadonlyArray<FieldSpec>
}

interface StructSpec {
  readonly fields: ReadonlyArray<FieldSpec>
  readonly byName: ReadonlyMap<string, FieldSpec>
}

const isNullAst = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) || (SchemaAST.isLiteral(ast) && ast.literal === null)

const extractIntBounds = (
  name: string,
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): { min?: number; max?: number; isInt: boolean } => {
  let min: number | undefined
  let max: number | undefined
  let isInt = false
  const visit = (check: SchemaAST.Check<unknown>): void => {
    if (check._tag === 'FilterGroup') {
      for (const inner of check.checks) visit(inner)
      return
    }
    const rep = check.annotations?.representation as
      | { readonly id?: string; readonly payload?: Readonly<Record<string, unknown>> }
      | undefined
    const id = rep?.id
    const payload = rep?.payload ?? {}
    if (id === 'effect/schema/isInt') {
      isInt = true
      return
    }
    if (id === 'effect/schema/isFinite') return
    if (id === 'effect/schema/isBetween') {
      const lo = payload['minimum']
      const hi = payload['maximum']
      const exLo = payload['exclusiveMinimum'] === true
      const exHi = payload['exclusiveMaximum'] === true
      if (typeof lo === 'number' && Number.isFinite(lo)) {
        const bound = exLo ? Math.floor(lo) + 1 : Math.ceil(lo)
        min = min === undefined ? bound : Math.max(min, bound)
      }
      if (typeof hi === 'number' && Number.isFinite(hi)) {
        const bound = exHi ? Math.ceil(hi) - 1 : Math.floor(hi)
        max = max === undefined ? bound : Math.min(max, bound)
      }
      return
    }
    if (id === 'effect/schema/isGreaterThanOrEqualTo' && typeof payload['minimum'] === 'number') {
      const bound = Math.ceil(payload['minimum'])
      min = min === undefined ? bound : Math.max(min, bound)
      return
    }
    if (id === 'effect/schema/isLessThanOrEqualTo' && typeof payload['maximum'] === 'number') {
      const bound = Math.floor(payload['maximum'])
      max = max === undefined ? bound : Math.min(max, bound)
      return
    }
    if (id === 'effect/schema/isGreaterThan' && typeof payload['exclusiveMinimum'] === 'number') {
      const bound = Math.floor(payload['exclusiveMinimum']) + 1
      min = min === undefined ? bound : Math.max(min, bound)
      return
    }
    if (id === 'effect/schema/isLessThan' && typeof payload['exclusiveMaximum'] === 'number') {
      const bound = Math.ceil(payload['exclusiveMaximum']) - 1
      max = max === undefined ? bound : Math.min(max, bound)
      return
    }
    throw new MachineToTlaUnsupportedError(
      'schema-check',
      `unrecognized numeric check "${String(id ?? 'custom')}" at field "${name}"`,
    )
  }
  for (const c of checks ?? []) visit(c)
  return {
    isInt,
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
  }
}

const parseFieldSpec = (name: string, ast: SchemaAST.AST): FieldSpec => {
  let nullable = false
  let inner: SchemaAST.AST = ast
  if (SchemaAST.isUnion(ast)) {
    const nonNull = ast.types.filter(t => !isNullAst(t))
    if (nonNull.length < ast.types.length) nullable = true
    if (nonNull.length === 1) {
      inner = nonNull[0]!
    } else if (nonNull.length > 1 && nonNull.every(t => SchemaAST.isLiteral(t))) {
      const lits = nonNull.map(t => (t as SchemaAST.Literal).literal)
      if (lits.every((v): v is string => typeof v === 'string')) {
        return { name, nullable, kind: 'literal-string', literals: lits }
      }
      if (lits.every((v): v is number => typeof v === 'number' && Number.isInteger(v))) {
        return { name, nullable, kind: 'literal-number', literals: lits }
      }
      throw new MachineToTlaUnsupportedError('schema', `mixed literal union at field "${name}"`)
    } else {
      throw new MachineToTlaUnsupportedError('schema', `union at field "${name}"`)
    }
  }
  if (SchemaAST.isString(inner)) {
    if ((inner.checks ?? []).length > 0) {
      throw new MachineToTlaUnsupportedError('schema', `checked string at field "${name}"`)
    }
    return { name, nullable, kind: 'string' }
  }
  if (SchemaAST.isArrays(inner)) {
    if (inner.rest.length > 0 || (inner.checks ?? []).length > 0 || inner.elements.length === 0) {
      throw new MachineToTlaUnsupportedError('schema', `list at field "${name}"`)
    }
    const elements = inner.elements.map((element, i) => {
      if (element.context?.isOptional === true) {
        throw new MachineToTlaUnsupportedError('schema', `optional element at field "${name}"`)
      }
      const spec = parseFieldSpec(`${name}[${i}]`, element)
      if (spec.nullable || fieldDomainExpr(spec, false) === undefined) {
        throw new MachineToTlaUnsupportedError('schema', `element ${i} of tuple "${name}"`)
      }
      return spec
    })
    return { name, nullable, kind: 'tuple', elements }
  }
  if (SchemaAST.isBoolean(inner)) {
    if ((inner.checks ?? []).length > 0) {
      throw new MachineToTlaUnsupportedError('schema', `checked boolean at field "${name}"`)
    }
    return { name, nullable, kind: 'boolean' }
  }
  if (SchemaAST.isLiteral(inner)) {
    const lit = inner.literal
    if (typeof lit === 'string') {
      return { name, nullable, kind: 'literal-string', literals: [lit] }
    }
    if (typeof lit === 'number' && Number.isInteger(lit)) {
      return { name, nullable, kind: 'literal-number', literals: [lit] }
    }
    throw new MachineToTlaUnsupportedError('schema', `literal ${String(lit)} at field "${name}"`)
  }
  if (SchemaAST.isNumber(inner)) {
    const bounds = extractIntBounds(name, inner.checks)
    if (!bounds.isInt) {
      throw new MachineToTlaUnsupportedError('schema', `non-integer number at field "${name}"`)
    }
    return {
      name,
      nullable,
      kind: 'int',
      ...(bounds.min === undefined ? {} : { min: bounds.min }),
      ...(bounds.max === undefined ? {} : { max: bounds.max }),
    }
  }
  throw new MachineToTlaUnsupportedError('schema', `${inner._tag} at field "${name}"`)
}

const parseStructSpec = (ast: SchemaAST.AST, role: string, checksRead = false): StructSpec => {
  if (!SchemaAST.isObjects(ast) || ast.indexSignatures.length > 0) {
    throw new MachineToTlaUnsupportedError('schema', `${role} must be a closed flat struct`)
  }
  if (!checksRead && (ast.checks ?? []).length > 0) {
    throw new MachineToTlaUnsupportedError('schema', `whole-struct checks on ${role}`)
  }
  const fields: Array<FieldSpec> = []
  const byName = new Map<string, FieldSpec>()
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== 'string') {
      throw new MachineToTlaUnsupportedError('schema', `symbol property on ${role}`)
    }
    if (prop.type.context?.isOptional === true) {
      throw new MachineToTlaUnsupportedError('schema', `optional key "${prop.name}" on ${role}`)
    }
    const spec = parseFieldSpec(prop.name, prop.type)
    fields.push(spec)
    byName.set(prop.name, spec)
  }
  return { fields, byName }
}

/** Whether TLC reads `text` back as written. */
export const isTlcText = (text: string): boolean => /^[ -~]*$/.test(text)

const tlaScalar = (value: unknown): string => {
  if (value === null || value === undefined) return TLA_NULL
  if (Array.isArray(value)) return `<<${value.map(tlaScalar).join(', ')}>>`
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new MachineToTlaUnsupportedError('literal', `non-integer number ${String(value)}`)
    }
    // TLC's integers are 32-bit.
    if (Math.abs(value) > 2 ** 31 - 1) {
      throw new MachineToTlaUnsupportedError('literal', `integer beyond TLC: ${String(value)}`)
    }
    return String(Object.is(value, -0) ? 0 : value)
  }
  if (typeof value === 'string') {
    // TLA+ reads other escapes than JSON writes, and no surrogates.
    if (!isTlcText(value)) {
      throw new MachineToTlaUnsupportedError('literal', 'a string beyond printable ASCII')
    }
    return JSON.stringify(value)
  }
  throw new MachineToTlaUnsupportedError('literal', `unsupported literal ${typeof value}`)
}

const fieldDomainExpr = (field: FieldSpec, requireFinite: boolean): string | undefined => {
  const parts: Array<string> = []
  if (field.kind === 'boolean') {
    parts.push('BOOLEAN')
  } else if (field.kind === 'literal-string' || field.kind === 'literal-number') {
    parts.push(`{${(field.literals ?? []).map(tlaScalar).join(', ')}}`)
  } else if (field.kind === 'tuple') {
    const product = (field.elements ?? []).map(e => fieldDomainExpr(e, true)!)
    parts.push(`(${product.join(' \\X ')})`)
  } else if (field.kind === 'string') {
    if (requireFinite) {
      throw new MachineToTlaUnsupportedError('input-domain', `string input field "${field.name}"`)
    }
    return undefined
  } else if (field.kind === 'int') {
    if (field.min !== undefined && field.max !== undefined) {
      parts.push(`(${field.min}..${field.max})`)
    } else if (requireFinite) {
      throw new MachineToTlaUnsupportedError(
        'input-domain',
        `unbounded integer input field "${field.name}"`,
      )
    } else {
      return undefined
    }
  }
  if (field.nullable) parts.push(`{${TLA_NULL}}`)
  return parts.length === 1 ? parts[0]! : `(${parts.join(' \\cup ')})`
}

const fieldAdmissionPredicate = (varRef: string, field: FieldSpec): string => {
  const domain = fieldDomainExpr(field, false)
  if (domain !== undefined) return `(${varRef} \\in ${domain})`
  const set = field.kind === 'string' ? 'STRING' : 'Int'
  const clauses: Array<string> = [`(${varRef} \\in ${set})`]
  if (field.min !== undefined) clauses.push(`(${varRef} >= ${field.min})`)
  if (field.max !== undefined) clauses.push(`(${varRef} <= ${field.max})`)
  const intCheck = clauses.join(' /\\ ')
  return field.nullable ? `((${varRef} = ${TLA_NULL}) \\/ (${intCheck}))` : `(${intCheck})`
}

/** What a node's paths name: the fields under each root, and a fold's element. */
interface Scope {
  readonly state: (field: string) => string
  readonly input: (field: string) => string
  /** A whole-state rule reads the state's fields from the root. */
  readonly root?: (field: string) => string
  readonly element?: { readonly binder: Node.Binder; readonly ref: string }
  /** The length of the tuple a node reads, where it is one. */
  readonly lengthOf: (node: Node.Node) => number | undefined
  /** The integers a node is always one of, where its domain says so. */
  readonly indicesOf: (node: Node.Node) => ReadonlyArray<number> | undefined
}

const translateNode = (node: Node.Node, scope: Scope): string => {
  const translate = (inner: Node.Node): string => translateNode(inner, scope)
  switch (node._tag) {
    case 'Lit':
      return tlaScalar(node.value)
    case 'Path': {
      if (node.bound !== undefined) {
        if (scope.element?.binder !== node.bound || node.segments.length > 0) {
          throw new MachineToTlaUnsupportedError(
            'node',
            'a read of an outer or nested fold element',
          )
        }
        return scope.element.ref
      }
      const [root, field, ...rest] = node.segments
      if (scope.root !== undefined) {
        if (root === undefined || field !== undefined) {
          throw new MachineToTlaUnsupportedError('path', `nested path ${node.segments.join('.')}`)
        }
        return scope.root(root)
      }
      if (rest.length > 0 || field === undefined) {
        throw new MachineToTlaUnsupportedError('path', `nested path ${node.segments.join('.')}`)
      }
      if (root === 'state') return scope.state(field)
      if (root === 'input') return scope.input(field)
      throw new MachineToTlaUnsupportedError('path', `unsupported root "${String(root)}"`)
    }
    case 'Rows': {
      const where = Option.getOrUndefined(node.where)
      if (
        node.over._tag !== 'List' ||
        where === undefined ||
        Option.isSome(node.value) ||
        node.set.length > 0 ||
        scope.lengthOf(node.over.list) === undefined
      ) {
        throw new MachineToTlaUnsupportedError(
          'node',
          `a ${node.fold.id} fold that is not over a tuple`,
        )
      }
      if (scope.element !== undefined) {
        throw new MachineToTlaUnsupportedError('node', 'a nested fold')
      }
      const list = translate(node.over.list)
      const holds = `(${translateNode(where, {
        ...scope,
        element: { binder: node.binder, ref: `(${list})[mk_k]` },
      })}) = TRUE`
      switch (node.fold.id) {
        case 'every':
          return `(\\A mk_k \\in DOMAIN (${list}) : ${holds})`
        case 'count':
          return `Cardinality({mk_k \\in DOMAIN (${list}) : ${holds}})`
        default:
          throw new MachineToTlaUnsupportedError('node', `${node.fold.id} fold`)
      }
    }
    case 'If': {
      const c = translate(node.cond)
      const t = translate(node.then)
      const e = translate(node.otherwise)
      return `(IF (${c}) = TRUE THEN (${t}) ELSE IF (${c}) = FALSE THEN (${e}) ELSE ${TLA_NULL})`
    }
    case 'Match': {
      const on = translate(node.on)
      let acc = Option.match(node.otherwise, {
        onNone: () => TLA_NULL,
        onSome: other => translate(other),
      })
      for (let i = node.cases.length - 1; i >= 0; i--) {
        const [whenVal, thenNode] = node.cases[i]!
        const when = tlaScalar(whenVal)
        const then = translate(thenNode)
        acc = `(IF (${on}) = ${when} THEN (${then}) ELSE (${acc}))`
      }
      return acc
    }
    case 'Call': {
      if (Node.isForeign(node.op)) {
        throw new MachineToTlaUnsupportedError('op', `foreign op ${node.op.id}`)
      }
      const args = node.args.map(translate)
      switch (node.op.id) {
        case 'arr.at':
        case 'arr.with': {
          // Only where the index is always inside the tuple: outside it, nothing is assumed.
          const length = scope.lengthOf(node.args[0]!)
          const indices = scope.indicesOf(node.args[1]!)
          if (length === undefined || indices?.every(i => i >= 0 && i < length) !== true) {
            throw new MachineToTlaUnsupportedError('op', `${node.op.id} that may miss its tuple`)
          }
          return node.op.id === 'arr.at'
            ? `(${args[0]!})[(${args[1]!}) + 1]`
            : `[(${args[0]!}) EXCEPT ![(${args[1]!}) + 1] = (${args[2]!})]`
        }
        case 'bool.and':
          return `(${args.map(a => `(${a} = TRUE)`).join(' /\\ ')})`
        case 'bool.or':
          return `(${args.map(a => `(${a} = TRUE)`).join(' \\/ ')})`
        case 'bool.not':
          return `(IF (${args[0]!}) = ${TLA_NULL} THEN ${TLA_NULL} ELSE ~((${args[0]!}) = TRUE))`
        case 'eq.is':
        case 'eq.equals':
          return `((${args[0]!}) = (${args[1]!}))`
        case 'null.isNull':
          return `((${args[0]!}) = ${TLA_NULL})`
        case 'null.coalesce':
          return `(IF (${args[0]!}) # ${TLA_NULL} THEN (${args[0]!}) ELSE (${args[1]!}))`
        case 'ord.lt':
          return `(IF (${args[0]!}) = ${TLA_NULL} \\/ (${args[1]!}) = ${TLA_NULL} THEN ${TLA_NULL} ELSE ((${args[0]!}) < (${args[1]!})))`
        case 'ord.lte':
          return `(IF (${args[0]!}) = ${TLA_NULL} \\/ (${args[1]!}) = ${TLA_NULL} THEN ${TLA_NULL} ELSE ((${args[0]!}) <= (${args[1]!})))`
        case 'ord.gt':
          return `(IF (${args[0]!}) = ${TLA_NULL} \\/ (${args[1]!}) = ${TLA_NULL} THEN ${TLA_NULL} ELSE ((${args[0]!}) > (${args[1]!})))`
        case 'ord.gte':
          return `(IF (${args[0]!}) = ${TLA_NULL} \\/ (${args[1]!}) = ${TLA_NULL} THEN ${TLA_NULL} ELSE ((${args[0]!}) >= (${args[1]!})))`
        case 'num.add':
          return `(IF (${args[0]!}) = ${TLA_NULL} \\/ (${args[1]!}) = ${TLA_NULL} THEN ${TLA_NULL} ELSE ((${args[0]!}) + (${args[1]!})))`
        case 'num.sub':
          return `(IF (${args[0]!}) = ${TLA_NULL} \\/ (${args[1]!}) = ${TLA_NULL} THEN ${TLA_NULL} ELSE ((${args[0]!}) - (${args[1]!})))`
        case 'num.mul':
          return `(IF (${args[0]!}) = ${TLA_NULL} \\/ (${args[1]!}) = ${TLA_NULL} THEN ${TLA_NULL} ELSE ((${args[0]!}) * (${args[1]!})))`
        default:
          throw new MachineToTlaUnsupportedError('op', node.op.id)
      }
    }
    default:
      throw new MachineToTlaUnsupportedError('node', node._tag)
  }
}

export interface MachineToTlaOptions<M extends AnyMachine> {
  readonly moduleName?: string
  readonly mode?: 'host' | 'client'
  readonly from?: ReadonlyArray<StateOf<M>>
  /** A narrowed input Schema per arm, as `Temporal.narrow` takes one. */
  readonly inputSchemas?: Readonly<Record<string, Schema.Top>>
  readonly maxStates?: number
  readonly maxDepth?: number
}

export interface CompiledTlaMachine {
  readonly moduleName: string
  readonly source: string
  readonly config: string
  readonly stateFields: ReadonlyArray<string>
  readonly actionToArm: ReadonlyMap<string, string>
}

export const translateMachineToTla = <M extends AnyMachine>(
  machine: M,
  options: MachineToTlaOptions<M> = {},
): CompiledTlaMachine => {
  const moduleName = options.moduleName ?? 'MachineOracle'
  // Rules on the whole state are translated from their terms; a check with no term refuses.
  const exact = Expr.rulesOfExact(machine.stateSchema)
  if (exact.unread.some(check => check.at.length === 0)) {
    throw new MachineToTlaUnsupportedError('schema', 'a whole-state check with no term')
  }
  const rules = exact.rules.filter(rule => rule.at.length === 0).map(rule => rule.expr)
  const stateSpec = parseStructSpec(machine.stateSchema.ast, 'state', true)
  const stateFields = stateSpec.fields.map(f => f.name)
  if (stateFields.length === 0) {
    throw new MachineToTlaUnsupportedError('schema', 'empty state struct')
  }

  const starts: ReadonlyArray<Record<string, unknown>> =
    options.from !== undefined
      ? (options.from as ReadonlyArray<Record<string, unknown>>)
      : Option.match(machine.start, {
          onNone: () => {
            throw new MachineToTlaUnsupportedError('start', 'machine has no start and no `from`')
          },
          onSome: s => [s as Record<string, unknown>],
        })

  const sVar = (field: string): string => `s_${field}`
  const sNext = (field: string): string => `s_${field}'`
  const varsTuple = `<<${stateFields.map(sVar).join(', ')}>>`

  const initDisjuncts = starts.map(start => {
    const eqs = stateFields.map(f => `${sVar(f)} = ${tlaScalar(start[f])}`)
    return `(${eqs.join(' /\\ ')})`
  })

  const actionDefs: Array<string> = []
  const actionNames: Array<string> = []
  const actionToArm = new Map<string, string>()

  const mode = options.mode ?? 'host'
  for (const [tag, rawArm] of Object.entries(machine.transitions)) {
    if (mode === 'client' && !isClientArm(rawArm)) continue
    const arm = rawArm as Transition<unknown, unknown, unknown, unknown>
    if (Option.isSome(arm.suppliedSchema)) {
      const suppliedSpec = parseStructSpec(arm.suppliedSchema.value.ast, `supplied of ${tag}`)
      if (suppliedSpec.fields.length > 0) {
        throw new MachineToTlaUnsupportedError(
          'transition',
          `arm "${tag}" requires supplied schema`,
        )
      }
    }
    if (Option.isSome(arm.ensures)) {
      throw new MachineToTlaUnsupportedError('transition', `arm "${tag}" has ensures postcondition`)
    }
    if (arm.carried.length > 0) {
      throw new MachineToTlaUnsupportedError('transition', `arm "${tag}" has carried owners`)
    }

    const declared = Option.map(arm.inputSchema, schema => options.inputSchemas?.[tag] ?? schema)
    const inputSpec = Option.match(declared, {
      onNone: (): StructSpec => ({ fields: [], byName: new Map() }),
      onSome: schema => parseStructSpec(schema.ast, `input of ${tag}`),
    })

    const iVar = (field: string): string => `i_${field}`
    const fieldRead = (node: Node.Node): FieldSpec | undefined => {
      if (node._tag !== 'Path' || node.bound !== undefined || node.segments.length !== 2) return
      const [root, field] = node.segments
      const spec = root === 'state' ? stateSpec : root === 'input' ? inputSpec : undefined
      return spec?.byName.get(field!)
    }
    const scope: Scope = {
      state: sVar,
      input: iVar,
      lengthOf: node => fieldRead(node)?.elements?.length,
      indicesOf: node => {
        if (node._tag === 'Lit') return typeof node.value === 'number' ? [node.value] : undefined
        const spec = fieldRead(node)
        if (spec === undefined || spec.nullable || spec.kind !== 'literal-number') return
        return spec.literals?.map(Number)
      },
    }
    const guardExpr = translateNode(Path.nodeOf(arm.when), scope)

    const writtenFields = new Map<string, string>()
    for (const write of arm.writes) {
      if (write._tag !== 'WriteEquation' || write.target.length !== 1) {
        throw new MachineToTlaUnsupportedError(
          'write',
          `arm "${tag}" write target ${write.target.join('.')}`,
        )
      }
      const fieldName = write.target[0]!
      if (!stateSpec.byName.has(fieldName)) {
        throw new MachineToTlaUnsupportedError('write', `unknown field "${fieldName}" on "${tag}"`)
      }
      writtenFields.set(fieldName, translateNode(Path.nodeOf(write.value), scope))
    }

    // An admitted guard whose writes the state refuses is not a step but a
    // defect, which `Temporal` reports, so it is an action of its own.
    const nextName = (field: string): string => `n_${field}`
    const defined = stateFields.map(f => `${nextName(f)} == ${writtenFields.get(f) ?? sVar(f)}`)
    const admitted = [
      ...stateSpec.fields.map(f => fieldAdmissionPredicate(nextName(f.name), f)),
      ...rules.map(rule => {
        const holds = translateNode(Path.nodeOf(rule), {
          ...scope,
          root: nextName,
          lengthOf: node =>
            node._tag === 'Path' && node.bound === undefined && node.segments.length === 1
              ? stateSpec.byName.get(node.segments[0]!)?.elements?.length
              : undefined,
        })
        return `((${holds}) = TRUE)`
      }),
    ]
    const guarded = (then: string): string =>
      `((${guardExpr}) = TRUE)\n    /\\ LET ${defined.join('\n           ')}\n       IN\n        ${then}`
    // A junction list is read by its column, so each nesting has its own.
    const all = (clauses: ReadonlyArray<string>, indent: number): string =>
      clauses.map(clause => `/\\ ${clause}`).join(`\n${' '.repeat(indent)}`)
    const assigns = stateFields.map(f => `(${sNext(f)} = ${nextName(f)})`)
    const step = guarded(all([...admitted, ...assigns], 8))
    const defect = guarded(all([`~(\n          ${all(admitted, 10)})`, 'UNCHANGED vars'], 8))

    const suffix = tag.replace(/[^A-Za-z0-9_]/g, '_')
    for (const [actionName, body] of [
      [`Arm_${suffix}`, step],
      [`Defect_${suffix}`, defect],
    ] as const) {
      actionNames.push(actionName)
      actionToArm.set(actionName, tag)
      if (inputSpec.fields.length === 0) {
        actionDefs.push(`${actionName} ==\n    ${body}`)
      } else {
        const binders = inputSpec.fields.map(
          f => `${iVar(f.name)} \\in ${fieldDomainExpr(f, true)!}`,
        )
        actionDefs.push(`${actionName} ==\n  \\E ${binders.join(', ')} :\n    ${body}`)
      }
    }
  }

  const nextBody =
    actionNames.length === 0 ? 'FALSE' : actionNames.map(n => `\\/ ${n}`).join('\n  ')
  const source = [
    `---- MODULE ${moduleName} ----`,
    'EXTENDS Integers, FiniteSets',
    '',
    `CONSTANTS ${TLA_NULL}`,
    '',
    `VARIABLES ${stateFields.map(sVar).join(', ')}`,
    '',
    `vars == ${varsTuple}`,
    '',
    `Init ==\n  ${initDisjuncts.join('\n  \\/ ')}`,
    '',
    ...actionDefs.flatMap(def => [def, '']),
    `Next ==\n  ${nextBody}`,
    '====',
    '',
  ].join('\n')

  const config = [
    'INIT Init',
    'NEXT Next',
    'CONSTANTS',
    `  ${TLA_NULL} = ${TLA_NULL}`,
    'CHECK_DEADLOCK FALSE',
    '',
  ].join('\n')

  return { moduleName, source, config, stateFields, actionToArm }
}

const decodeTlaValue = (value: Value): FieldValue => {
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return Object.is(value, -0) ? 0 : value
  }
  if (typeof value === 'object' && value !== null && 'name' in value && value.name === TLA_NULL) {
    return null
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'functionClass' in value &&
    value.functionClass === 'tuple' &&
    'range' in value &&
    Array.isArray(value.range)
  ) {
    return value.range.map(decodeTlaValue)
  }
  throw new MachineToTlaUnsupportedError('tla-value', `unexpected TLC value ${String(value)}`)
}

const decodeStateRecord = (
  record: Record<string, Value>,
  stateFields: ReadonlyArray<string>,
): Record<string, FieldValue> => {
  const out: Record<string, FieldValue> = {}
  for (const field of stateFields) {
    out[field] = decodeTlaValue(record[`s_${field}`]!)
  }
  return out
}

/** A state's text with its fields in one order; \`0\` and \`-0\` are one value to TLC. */
export const canonicalJsonKey = (state: unknown): string => {
  if (typeof state !== 'object' || state === null) {
    throw new MachineToTlaUnsupportedError('schema', 'a state is a struct')
  }
  const sorted = Object.entries(state)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, v]) => [key, Object.is(v, -0) ? 0 : v])
  return JSON.stringify(Object.fromEntries(sorted))
}

export const defectKey = (state: string, arm: string): string => JSON.stringify([state, arm])

export interface TlaOracleGraph<Tag extends string = string> {
  readonly reachableStates: ReadonlySet<string>
  readonly statesByKey: ReadonlyMap<string, Readonly<Record<string, FieldValue>>>
  readonly edges: ReadonlySet<string>
  /** Where an admitted guard's writes leave the state refused: `[state key, arm]` as JSON. */
  readonly defects: ReadonlySet<string>
  readonly outgoingByState: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly arm: Tag; readonly to: string }>
  >
  /** States with zero outgoing admitted transitions (admitted self-loops are NOT dead ends). */
  readonly deadEnds: ReadonlySet<string>
  readonly depthByState: ReadonlyMap<string, number>
  readonly compiled: CompiledTlaMachine
}

export const exploreMachineWithTla = async <M extends AnyMachine>(
  machine: M,
  options: MachineToTlaOptions<M> = {},
): Promise<TlaOracleGraph<TagOf<M>>> => {
  const compiled = translateMachineToTla(machine, options)
  const statesByKey = new Map<string, Readonly<Record<string, FieldValue>>>()
  const depthByState = new Map<string, number>()
  const edges = new Set<string>()
  const defects = new Set<string>()
  const outgoing = new Map<string, Array<{ readonly arm: TagOf<M>; readonly to: string }>>()

  const recordState = (record: Record<string, Value>, level: number): string => {
    const decoded = decodeStateRecord(record, compiled.stateFields)
    const key = canonicalJsonKey(decoded)
    if (!statesByKey.has(key)) statesByKey.set(key, decoded)
    const prevDepth = depthByState.get(key)
    const depth = Math.max(0, level - 1)
    if (prevDepth === undefined || depth < prevDepth) depthByState.set(key, depth)
    if (!outgoing.has(key)) outgoing.set(key, [])
    return key
  }

  const maxDepth = options.maxDepth
  const result = await check({
    source: compiled.source,
    config: parseConfig(compiled.config),
    seed: 1n,
    workers: 1,
    maxStoredValues: (options.maxStates ?? 500) * 100,
    stateGraph: {
      addInitialState: state => {
        recordState(state.getRecord(), state.level)
      },
      addStep: (from, to, action) => {
        const fromDepth = Math.max(0, from.level - 1)
        if (maxDepth !== undefined && fromDepth >= maxDepth) return
        const fromKey = recordState(from.getRecord(), from.level)
        const toKey = recordState(to.getRecord(), to.level)
        const arm = (compiled.actionToArm.get(action?.name ?? '') ??
          action?.name ??
          'unknown') as TagOf<M>
        if (action?.name.startsWith('Defect_') === true) {
          defects.add(defectKey(fromKey, arm))
          return
        }
        const edgeKey = `${fromKey} --[${arm}]--> ${toKey}`
        if (!edges.has(edgeKey)) {
          edges.add(edgeKey)
          outgoing.get(fromKey)!.push({ arm, to: toKey })
        }
      },
    },
    readFile: () => undefined,
    writeFile: () => {},
    makeDirectory: () => {},
  })

  if (result.status !== 'success') {
    throw new Error(
      `[machineToTla] TLC failed with status=${result.status} (${result.failure?.message ?? result.violation?.name ?? 'unknown'})`,
    )
  }

  const deadEnds = new Set<string>()
  for (const [key, out] of outgoing) {
    if (out.length === 0) deadEnds.add(key)
  }

  return {
    reachableStates: new Set(statesByKey.keys()),
    statesByKey,
    edges,
    defects,
    outgoingByState: outgoing,
    deadEnds,
    depthByState,
    compiled,
  }
}
