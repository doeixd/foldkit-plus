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
 * - Compares exact canonical reachable-state sets, labelled edges, dead-end
 *   sets (distinguishing admitted self-loops from dead ends and from TLA+
 *   stuttering), and shortest-path witnesses.
 */
import { Option, SchemaAST } from 'effect'
import { check, parseConfig, type Value } from 'tla'
import type { AnyMachine, StateOf, TagOf } from '../../src/historyTypes.js'
import { isClientArm } from '../../src/machineTypes.js'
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

interface FieldSpec {
  readonly name: string
  readonly nullable: boolean
  readonly kind: 'boolean' | 'int' | 'literal-string' | 'literal-number'
  readonly min?: number
  readonly max?: number
  readonly literals?: ReadonlyArray<string | number>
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

const parseStructSpec = (ast: SchemaAST.AST, role: string): StructSpec => {
  if (!SchemaAST.isObjects(ast) || ast.indexSignatures.length > 0) {
    throw new MachineToTlaUnsupportedError('schema', `${role} must be a closed flat struct`)
  }
  if ((ast.checks ?? []).length > 0) {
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

const tlaScalar = (value: unknown): string => {
  if (value === null || value === undefined) return TLA_NULL
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new MachineToTlaUnsupportedError('literal', `non-integer number ${String(value)}`)
    }
    return String(Object.is(value, -0) ? 0 : value)
  }
  if (typeof value === 'string') {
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
  const clauses: Array<string> = [`(${varRef} \\in Int)`]
  if (field.min !== undefined) clauses.push(`(${varRef} >= ${field.min})`)
  if (field.max !== undefined) clauses.push(`(${varRef} <= ${field.max})`)
  const intCheck = clauses.join(' /\\ ')
  return field.nullable ? `((${varRef} = ${TLA_NULL}) \\/ (${intCheck}))` : `(${intCheck})`
}

const translateNode = (
  node: Node.Node,
  stateVar: (field: string) => string,
  inputVar: (field: string) => string,
  nextVar?: (field: string) => string,
): string => {
  switch (node._tag) {
    case 'Lit':
      return tlaScalar(node.value)
    case 'Path': {
      if (node.bound !== undefined) {
        throw new MachineToTlaUnsupportedError('node', 'bound fold path')
      }
      const [root, field, ...rest] = node.segments
      if (rest.length > 0 || field === undefined) {
        throw new MachineToTlaUnsupportedError('path', `nested path ${node.segments.join('.')}`)
      }
      if (root === 'state') return stateVar(field)
      if (root === 'input') return inputVar(field)
      if (root === 'next' && nextVar !== undefined) return nextVar(field)
      throw new MachineToTlaUnsupportedError('path', `unsupported root "${String(root)}"`)
    }
    case 'If': {
      const c = translateNode(node.cond, stateVar, inputVar, nextVar)
      const t = translateNode(node.then, stateVar, inputVar, nextVar)
      const e = translateNode(node.otherwise, stateVar, inputVar, nextVar)
      return `(IF (${c}) = TRUE THEN (${t}) ELSE IF (${c}) = FALSE THEN (${e}) ELSE ${TLA_NULL})`
    }
    case 'Match': {
      const on = translateNode(node.on, stateVar, inputVar, nextVar)
      let acc = Option.match(node.otherwise, {
        onNone: () => TLA_NULL,
        onSome: other => translateNode(other, stateVar, inputVar, nextVar),
      })
      for (let i = node.cases.length - 1; i >= 0; i--) {
        const [whenVal, thenNode] = node.cases[i]!
        const when = tlaScalar(whenVal)
        const then = translateNode(thenNode, stateVar, inputVar, nextVar)
        acc = `(IF (${on}) = ${when} THEN (${then}) ELSE (${acc}))`
      }
      return acc
    }
    case 'Call': {
      if (Node.isForeign(node.op)) {
        throw new MachineToTlaUnsupportedError('op', `foreign op ${node.op.id}`)
      }
      const args = node.args.map(a => translateNode(a, stateVar, inputVar, nextVar))
      switch (node.op.id) {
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
  readonly armInputOverrides?: Readonly<Record<string, ReadonlyArray<Record<string, ScalarValue>>>>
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
  const stateSpec = parseStructSpec(machine.stateSchema.ast, 'state')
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

    const inputSpec = Option.match(arm.inputSchema, {
      onNone: (): StructSpec => ({ fields: [], byName: new Map() }),
      onSome: schema => parseStructSpec(schema.ast, `input of ${tag}`),
    })

    const iVar = (field: string): string => `i_${field}`
    const guardExpr = translateNode(arm.when.node, sVar, iVar)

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
      writtenFields.set(fieldName, translateNode(write.value.node, sVar, iVar))
    }

    const nextFieldExpr = (field: string): string => writtenFields.get(field) ?? sVar(field)
    const stateAdmitClauses = stateSpec.fields.map(f =>
      fieldAdmissionPredicate(nextFieldExpr(f.name), f),
    )
    const updateClauses = stateFields.map(f => {
      const rhs = writtenFields.get(f)
      return rhs === undefined ? `(${sNext(f)} = ${sVar(f)})` : `(${sNext(f)} = (${rhs}))`
    })

    const bodyCore = [`((${guardExpr}) = TRUE)`, ...stateAdmitClauses, ...updateClauses].join(
      '\n    /\\ ',
    )

    const actionName = `Arm_${tag.replace(/[^A-Za-z0-9_]/g, '_')}`
    actionNames.push(actionName)
    actionToArm.set(actionName, tag)

    const overrideInputs = options.armInputOverrides?.[tag]
    if (overrideInputs !== undefined) {
      const branchBodies = overrideInputs.map(inp => {
        const sub = (field: string) => tlaScalar(inp[field])
        const g = translateNode(arm.when.node, sVar, sub)
        const wf = new Map<string, string>()
        for (const write of arm.writes) {
          const fn = write.target[0]!
          wf.set(fn, translateNode(write.value.node, sVar, sub))
        }
        const nfe = (f: string) => wf.get(f) ?? sVar(f)
        const admits = stateSpec.fields.map(f => fieldAdmissionPredicate(nfe(f.name), f))
        const upd = stateFields.map(f => {
          const rhs = wf.get(f)
          return rhs === undefined ? `(${sNext(f)} = ${sVar(f)})` : `(${sNext(f)} = (${rhs}))`
        })
        return `(\n      (${g}) = TRUE\n      /\\ ${[...admits, ...upd].join('\n      /\\ ')}\n    )`
      })
      actionDefs.push(
        `${actionName} ==\n  ${branchBodies.length === 0 ? 'FALSE' : branchBodies.join('\n  \\/ ')}`,
      )
    } else if (inputSpec.fields.length === 0) {
      actionDefs.push(`${actionName} ==\n    ${bodyCore}`)
    } else {
      const binders = inputSpec.fields.map(f => `${iVar(f.name)} \\in ${fieldDomainExpr(f, true)!}`)
      actionDefs.push(`${actionName} ==\n  \\E ${binders.join(', ')} :\n    ${bodyCore}`)
    }
  }

  const nextBody =
    actionNames.length === 0 ? 'FALSE' : actionNames.map(n => `\\/ ${n}`).join('\n  ')
  const source = [
    `---- MODULE ${moduleName} ----`,
    'EXTENDS Integers',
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

const decodeTlaValue = (value: Value): ScalarValue => {
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return Object.is(value, -0) ? 0 : value
  }
  if (typeof value === 'object' && value !== null && 'name' in value && value.name === TLA_NULL) {
    return null
  }
  throw new MachineToTlaUnsupportedError('tla-value', `unexpected TLC value ${String(value)}`)
}

const decodeStateRecord = (
  record: Record<string, Value>,
  stateFields: ReadonlyArray<string>,
): Record<string, ScalarValue> => {
  const out: Record<string, ScalarValue> = {}
  for (const field of stateFields) {
    out[field] = decodeTlaValue(record[`s_${field}`]!)
  }
  return out
}

export const canonicalJsonKey = (state: Readonly<Record<string, unknown>>): string => {
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(state).sort()) {
    const v = state[key]
    sorted[key] = Object.is(v, -0) ? 0 : v
  }
  return JSON.stringify(sorted)
}

export interface TlaOracleGraph<Tag extends string = string> {
  readonly reachableStates: ReadonlySet<string>
  readonly statesByKey: ReadonlyMap<string, Readonly<Record<string, ScalarValue>>>
  readonly edges: ReadonlySet<string>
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
  const statesByKey = new Map<string, Readonly<Record<string, ScalarValue>>>()
  const depthByState = new Map<string, number>()
  const edges = new Set<string>()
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
    outgoingByState: outgoing,
    deadEnds,
    depthByState,
    compiled,
  }
}
