/** Command ownership shared by immediate upcasts and queued journal migrations. */
import { Data, Option, Result, SchemaAST } from 'effect'
import type { Digest } from './hash.js'
import { snapshotPayloadOnce } from './historyBudget.js'
import type { AnyMachine, SentCommand } from './historyTypes.js'
import type { SegmentWire, WhyWire } from './historyWire.js'
import type { CompiledArmMigration, MachineMigration } from './migrationTypes.js'
import { hasOwn } from './platform.js'
import { stopSegmentsAtRedacted } from './redactedFlow.js'
import { rebuilt } from './schemaRebuild.js'
import { Segment } from './storedPath.js'
import type { Transition } from './transitionShape.js'
import { checkerOf, WholeFailure, type WholeCheck } from './wholeCheck.js'

/** A step refusal an upcast passes on, named by the wire's own tags: a name `Why` lacks is an error. */
type StepWhy<Tag extends WhyWire['_tag']> = Tag

/** Failure during `History.upcastCommand`. */
export class UpcastRefused extends Data.TaggedError('UpcastRefused')<{
  readonly migration: Option.Option<Digest<'machine-migration'>>
  readonly arm: string
  readonly why:
    | 'UnknownArm'
    | 'Retired'
    | StepWhy<'State' | 'Input' | 'Supplied' | 'Guard' | 'GuardRefused' | 'Evaluation' | 'Invalid'>
  readonly at: ReadonlyArray<SegmentWire>
  readonly reason?: string | undefined
}> {}

const toWireSegments = (
  ast: SchemaAST.AST | undefined,
  segments: ReadonlyArray<Segment>,
): ReadonlyArray<SegmentWire> =>
  stopSegmentsAtRedacted(ast, segments).map(seg =>
    Segment.$match(seg, {
      Field: ({ name }) =>
        typeof name === 'symbol'
          ? { _tag: 'SymbolField' as const, key: Symbol.keyFor(name) ?? name.description ?? '' }
          : { _tag: 'Field' as const, name },
      Index: ({ index }) => ({ _tag: 'Index' as const, index }),
      Key: ({ key }) => ({ _tag: 'Key' as const, key }),
    }),
  )

export const checkPart = (
  check: WholeCheck,
  value: unknown,
  ast: SchemaAST.AST | undefined,
  migration: Option.Option<Digest<'machine-migration'>>,
  arm: string,
  why: 'State' | 'Input' | 'Supplied' | 'Invalid',
): Result.Result<unknown, UpcastRefused> => {
  const checked = check(value)
  if (Result.isSuccess(checked)) return Result.succeed(checked.success)
  const at = WholeFailure.$match(checked.failure, {
    Invalid: ({ at: segs }) => toWireSegments(ast, segs),
    Unreadable: ({ at: segs }) => toWireSegments(ast, segs),
    Unavailable: () => [] as ReadonlyArray<SegmentWire>,
  })
  return Result.fail(new UpcastRefused({ migration, arm, why, at }))
}

interface Parts {
  readonly inputCopy: unknown
  readonly suppliedCopy: unknown
}

const readParts = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  command: SentCommand<M1>,
  arm: string,
  disp: CompiledArmMigration,
): Result.Result<Parts, UpcastRefused> => {
  const migration = Option.none<Digest<'machine-migration'>>()
  if (!hasOwn(mm.from.transitions, disp.fromTag)) {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'UnknownArm',
        at: [],
        reason: `unknown arm "${disp.fromTag}"`,
      }),
    )
  }
  const fromArm: Transition<unknown, unknown, unknown, unknown> = mm.from.transitions[disp.fromTag]
  let rawInput: unknown
  try {
    rawInput = command.input
    if (Option.isNone(fromArm.inputSchema)) rawInput = snapshotPayloadOnce(rawInput)
  } catch {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'Input',
        at: [],
        reason: 'command.input could not be read',
      }),
    )
  }
  let inputCopy: unknown = rawInput
  if (Option.isSome(fromArm.inputSchema)) {
    const inSchema = fromArm.inputSchema.value
    const checked = checkPart(
      checkerOf(rebuilt(inSchema)),
      rawInput,
      inSchema.ast,
      migration,
      arm,
      'Input',
    )
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
    inputCopy = checked.success
  }

  let rawSupplied: unknown
  try {
    rawSupplied = command.supplied
    if (Option.isNone(fromArm.suppliedSchema)) rawSupplied = snapshotPayloadOnce(rawSupplied)
  } catch {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'Supplied',
        at: [],
        reason: 'command.supplied could not be read',
      }),
    )
  }
  let suppliedCopy: unknown = rawSupplied ?? {}
  if (Option.isSome(fromArm.suppliedSchema)) {
    const supSchema = fromArm.suppliedSchema.value
    const checked = checkPart(
      checkerOf(rebuilt(supSchema)),
      rawSupplied,
      supSchema.ast,
      migration,
      arm,
      'Supplied',
    )
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
    suppliedCopy = checked.success
  }

  return Result.succeed({ inputCopy, suppliedCopy })
}

export interface Captured {
  readonly arm: string
  readonly disp: CompiledArmMigration
  readonly parts: Result.Result<Parts, UpcastRefused>
}

/** Keep command failures in their original position, even before the migration has a digest. */
export const captureCommand = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  command: SentCommand<M1>,
): Result.Result<Captured, UpcastRefused> => {
  const migration = Option.none<Digest<'machine-migration'>>()
  let arm: string
  try {
    if (command._tag !== 'Sent') throw new Error('expected a sent command')
    arm = command.arm
    // The type stops no JavaScript caller, whose value may be a secret: it is in no error.
    if (typeof arm !== 'string') throw new Error('command.arm must be a text')
  } catch {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm: '',
        why: 'Invalid',
        at: [],
        reason: 'expected a sent command with a readable arm name',
      }),
    )
  }
  const disp = mm.dispositions.get(arm)
  if (disp === undefined) {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'UnknownArm',
        at: [],
        reason: `unknown arm "${arm}"`,
      }),
    )
  }

  return Result.succeed({ arm, disp, parts: readParts(mm, command, arm, disp) })
}
