/**
 * Loading a definition the page already trusts (`Interpreter.load`): a
 * transition's bundle and the records its step reads, made into a
 * `Transition` with the operators the caller gives and none other. It
 * imports no module of Effect's Schema and no table of every operator, so a
 * page that loads and steps holds the step, the evaluator and the operators
 * it named.
 */
import { Data, Option, Result } from 'effect'
import type { ArtifactEntry, PortableOpRef } from './artifactSchema.js'
import type { PortableTransitionBundle, WriteRequirement } from './bundleSchema.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import type { Accepts, Transition, TransitionWrite, VariantWrite } from './transitionShape.js'
import { recorded } from './transitionRecorded.js'

/**
 * A transition as a page loads it: its bundle (`docs/bundles.md`) and what
 * its step checks of its input and supplied values. `Artifact.encodeLoadable`
 * writes one at build time, where `accepts` is plain data the build writes
 * into a module; `Artifact.decodeLoadable` makes one from a bundle received
 * from elsewhere, after every check `decodeBundle` makes, with `accepts` read
 * from the receiver's own Schemas. Nothing else should make one: `load`
 * believes it.
 */
export interface Loadable<State = unknown, Input = unknown, Emit = unknown, Supplied = unknown> {
  readonly bundle: PortableTransitionBundle
  readonly accepts: Accepts
  readonly _types?: (state: State, input: Input, supplied: Supplied) => Emit
}

/** The definition calls `op` (an operator id, or `id@version`), which `load` was not given. */
export class MissingOperator extends Data.TaggedError('MissingOperator')<{
  readonly op: string
}> {
  override get message(): string {
    return `the definition calls ${this.op}, which this load was not given`
  }
}

const nameOf = (op: Node.AnyOp): string => (Node.isForeign(op) ? Node.foreignName(op) : op.id)

/** What a write requires of the state, as the bundle states it, back in the form the step reads. */
const variantOf = (
  target: ReadonlyArray<string>,
  requires: ReadonlyArray<WriteRequirement>,
): VariantWrite => {
  // A requirement's slot is `['state', ...at, tag]`; `Present` the step refuses by itself.
  const place = (slot: ReadonlyArray<string>) => ({ at: slot.slice(1, -1), tag: slot.at(-1)! })
  const variants = requires.filter(
    (each): each is Extract<WriteRequirement, { readonly _tag: 'Variant' }> =>
      each._tag === 'Variant',
  )
  const kept = requires.find(each => each._tag === 'KeepsTag')
  return {
    checks: variants.map(each => ({
      ...place(each.slot),
      field: target[each.slot.length - 2]!,
      allowed: each.allowed,
    })),
    tagWrite: Option.map(Option.fromUndefinedOr(kept), each => place(each.slot)),
  }
}

const refNames: {
  readonly [Tag in PortableOpRef['_tag']]: (
    ref: Extract<PortableOpRef, { readonly _tag: Tag }>,
  ) => string
} = { Core: ({ id }) => id, Foreign: Node.foreignName }

/** An operator reference's name: a core operator's id, a foreign one's `id@version`. */
// cast: `refNames` holds one reader per tag, each taking its own variant.
export const refName = (ref: PortableOpRef): string =>
  (refNames[ref._tag] as (ref: PortableOpRef) => string)(ref)

type Builders = {
  readonly [Tag in ArtifactEntry['_tag']]: (
    entry: Extract<ArtifactEntry, { readonly _tag: Tag }>,
    at: (index: number) => Node.Node,
    operator: (name: string) => Result.Result<Node.AnyOp, MissingOperator>,
  ) => Result.Result<Node.Node, MissingOperator>
}

const builders: Builders = {
  Lit: ({ value }) => Result.succeed(Node.Lit({ value })),
  // A trusted step reads a path by its segments; no Schema is needed.
  Path: ({ segments }) => Result.succeed(Node.Path({ segments, ast: Option.none() })),
  Call: ({ op, args }, at, operator) =>
    Result.map(operator(refName(op)), found => Node.Call({ op: found, args: args.map(at) })),
  If: ({ cond, then: t, otherwise }, at) =>
    Result.succeed(Node.If({ cond: at(cond), then: at(t), otherwise: at(otherwise) })),
  Match: ({ on, cases, otherwise }, at) =>
    Result.succeed(
      Node.Match({
        on: at(on),
        cases: cases.map(([label, index]) => [label, at(index)] as const),
        otherwise: Option.map(Option.fromUndefinedOr(otherwise), at),
      }),
    ),
  // No bundle holds a fold, and no operator given here is one.
  Rows: ({ fold }) => Result.fail(new MissingOperator({ op: `the fold ${fold}` })),
}

/**
 * The `Transition` of `definition`, its calls bound to `operators` (core
 * operators' descriptors such as `Num.addOp`, or foreign operations'), and
 * `MissingOperator` naming the first operator its table calls that
 * `operators` lacks. Nothing is decoded and nothing is checked against a
 * Schema: the definition's records are believed, which is right for one this
 * build wrote and wrong for anything received; decode those with
 * `Artifact.decodeLoadable` first. Step the result with `Transition.step`.
 */
export const load = <State, Input, Emit, Supplied>(
  definition: Loadable<State, Input, Emit, Supplied>,
  operators: ReadonlyArray<Node.AnyOp>,
): Result.Result<Transition<State, Input, Emit, Supplied>, MissingOperator> => {
  const given = new Map(operators.map(op => [nameOf(op), op] as const))
  const operator = (name: string) =>
    Option.match(Option.fromUndefinedOr(given.get(name)), {
      onNone: () => Result.fail(new MissingOperator({ op: name })),
      onSome: Result.succeed,
    })
  const { bundle } = definition
  const live: Array<Node.Node> = []
  const at = (index: number) => live[index]!
  for (const entry of bundle.nodes) {
    // cast: `builders` holds one builder per tag, each taking its own variant.
    const build = builders[entry._tag] as (
      entry: ArtifactEntry,
      at: (index: number) => Node.Node,
      operator: (name: string) => Result.Result<Node.AnyOp, MissingOperator>,
    ) => Result.Result<Node.Node, MissingOperator>
    const node = build(entry, at, operator)
    if (Result.isFailure(node)) return Result.fail(node.failure)
    live.push(node.success)
  }
  const writes: ReadonlyArray<TransitionWrite<State, Input, unknown, Supplied>> = bundle.writes.map(
    write => ({
      _tag: 'WriteEquation',
      target: write.target,
      value: wrap(at(write.value)),
      variant: Result.succeed(variantOf(write.target, write.requires ?? [])),
    }),
  )
  return Result.succeed(
    recorded<State, Input, Emit, Supplied>({
      stateSchema: Option.none(),
      inputSchema: Option.none(),
      suppliedSchema: Option.none(),
      accepts: definition.accepts,
      when: wrap(at(bundle.when)),
      writes,
      emits: bundle.emits.map(emit => ({
        tag: emit.tag,
        when: Option.map(Option.fromUndefinedOr(emit.when), at),
        fields: emit.fields.map(([name, index]) => [name, at(index)] as const),
      })),
      ensures: Option.none(),
    }),
  )
}
