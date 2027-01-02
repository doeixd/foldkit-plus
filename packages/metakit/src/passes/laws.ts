/**
 * The laws that hold a lowering pass to the reference: *Same* for a rewrite,
 * *Sound* for an annotation, *Runs* for a lowering and *Prints* for an ending,
 * plus `trace`, which reads a traced pipeline run and names the first pass
 * that broke its law. Each law takes the pass value, the cases and the oracle,
 * so a language author checks a rewrite on their own terms and environments.
 */
import { Data, Option, Result } from 'effect'
import { claimOf } from '../comparedCases.js'
import type { PassMeta } from './error.js'
import type { Annotated, Pass, SyncPass } from './pass.js'
import type { Stage, Trace } from './pipeline.js'

/** Which law a check holds a pass to. */
export type LawKind = 'same' | 'sound' | 'runs' | 'prints'

/** A pass broke its law: what it was given, and what disagreed. */
export class LawFailure extends Data.TaggedError('LawFailure')<{
  readonly pass: PassMeta
  readonly law: LawKind
  readonly detail: string
  readonly counterexample: unknown
}> {
  override get message(): string {
    return `[${this.pass.id}@${this.pass.version}] breaks ${this.law}: ${this.detail}`
  }
}

/**
 * How many environments a law checked, always one or more, and how many cases
 * the pass declined (failed on) and so did not check. Every other case was
 * checked under at least one environment.
 */
export interface Checked {
  readonly checked: number
  readonly declined: number
}

/**
 * A law compared nothing, for some case or for them all: it was given no case,
 * only cases the pass declined, or a case with no environment (`idle` gives
 * the places of those). It says nothing of the pass there, so it is not a success.
 */
export class UncheckedLaw extends Data.TaggedError('UncheckedLaw')<{
  readonly pass: PassMeta
  readonly law: LawKind
  readonly cases: number
  readonly declined: number
  readonly idle: ReadonlyArray<number>
}> {
  override get message(): string {
    if (this.idle.length > 0 && this.idle.length + this.declined < this.cases) {
      return `[${this.pass.id}@${this.pass.version}] ${this.law} compared nothing in case ${this.idle.join(', ')} of ${this.cases}, which was given no environment`
    }
    return `[${this.pass.id}@${this.pass.version}] ${this.law} compared nothing: ${this.cases} cases were given and the pass declined ${this.declined}`
  }
}

/** Why a law did not succeed: the pass broke it, or nothing was compared. */
export type LawProblem = LawFailure | UncheckedLaw

/** One input, and the environments the law runs it under. */
export interface Case<In, Env> {
  readonly input: In
  readonly envs: ReadonlyArray<Env>
}

/**
 * Structural agreement: `Object.is` on leaves, so `NaN` agrees with `NaN` and
 * `-0` does not agree with `0`; arrays by element, objects by own keys.
 */
const agree = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keysA = Object.keys(a)
  if (keysA.length !== Object.keys(b).length) return false
  return keysA.every(
    key =>
      Object.prototype.hasOwnProperty.call(b, key) &&
      agree(
        (a as Readonly<Record<string, unknown>>)[key],
        (b as Readonly<Record<string, unknown>>)[key],
      ),
  )
}

/**
 * Run `pass` on every case and `violation` under every environment; the first
 * violation fails the law. A case the pass fails on is declined, not checked,
 * and a law that checked nothing fails as `UncheckedLaw`.
 */
const holds = <In, Out, E, Env>(
  pass: PassMeta,
  law: LawKind,
  cases: ReadonlyArray<Case<In, Env>>,
  run: (input: In, index: number) => Result.Result<Out, E>,
  violation: (input: In, output: Out, env: Env) => Option.Option<unknown>,
): Result.Result<Checked, LawProblem> => {
  const claim = claimOf(cases)
  let declined = 0
  for (const [index, { input, envs }] of claim.parts.entries()) {
    const output = run(input, index)
    if (Result.isFailure(output)) {
      declined++
      claim.excuse(index, 'the pass declined it')
      continue
    }
    for (const env of envs) {
      claim.compared(index)
      const found = violation(input, output.success, env)
      if (Option.isSome(found)) {
        return Result.fail(
          new LawFailure({
            pass,
            law,
            detail: `case ${index} disagrees with the reference`,
            counterexample: found.value,
          }),
        )
      }
    }
  }
  return Result.mapBoth(claim.settle(), {
    onSuccess: ({ cases: checked }) => ({ checked, declined }),
    onFailure: untested =>
      new UncheckedLaw({
        pass,
        law,
        cases: claim.parts.length,
        declined,
        idle: untested.flatMap(({ at, part }) => (part.envs.length === 0 ? [at] : [])),
      }),
  })
}

const disagreement = <Answer>(
  equal: (expected: Answer, actual: Answer) => boolean,
  input: unknown,
  env: unknown,
  expected: Answer,
  actual: Answer,
): Option.Option<unknown> =>
  equal(expected, actual) ? Option.none() : Option.some({ input, env, expected, actual })

/**
 * *Same*: a rewrite changes no answer. Under every environment, evaluating the
 * input and evaluating the rewritten output agree.
 */
export const same = <In, Out, E, Env, Answer>(spec: {
  readonly pass: SyncPass<In, Out, E>
  readonly cases: ReadonlyArray<Case<NoInfer<In>, Env>>
  readonly evaluateInput: (input: In, env: Env) => Answer
  readonly evaluateOutput: (output: Out, env: Env) => Answer
  readonly equal?: (expected: Answer, actual: Answer) => boolean
}): Result.Result<Checked, LawProblem> =>
  holds(spec.pass.meta, 'same', spec.cases, spec.pass.run, (input, output, env) =>
    disagreement(
      spec.equal ?? agree,
      input,
      env,
      spec.evaluateInput(input, env),
      spec.evaluateOutput(output, env),
    ),
  )

/**
 * *Sound*: what an annotation claims holds on every run. `check` returns the
 * violation it found, or none: a fact may say less than is true, never what is false.
 */
export const sound = <Def, E, Env>(spec: {
  readonly pass: SyncPass<Def, Annotated<Def>, E>
  readonly cases: ReadonlyArray<Case<NoInfer<Def>, Env>>
  readonly check: (annotated: Annotated<Def>, env: Env) => Option.Option<string>
}): Result.Result<Checked, LawProblem> =>
  holds(spec.pass.meta, 'sound', spec.cases, spec.pass.run, (input, annotated, env) =>
    Option.map(spec.check(annotated, env), violation => ({ input, env, violation })),
  )

/**
 * *Runs*: running what a lowering produced agrees with the reference evaluator
 * on every environment, refusals included.
 */
export const runs = <In, Tree, E, Env, Answer>(spec: {
  readonly pass: SyncPass<In, Tree, E>
  readonly cases: ReadonlyArray<Case<NoInfer<In>, Env>>
  readonly reference: (input: In, env: Env) => Answer
  readonly execute: (tree: Tree, env: Env) => Answer
  readonly equal?: (expected: Answer, actual: Answer) => boolean
}): Result.Result<Checked, LawProblem> =>
  holds(spec.pass.meta, 'runs', spec.cases, spec.pass.run, (input, tree, env) =>
    disagreement(
      spec.equal ?? agree,
      input,
      env,
      spec.reference(input, env),
      spec.execute(tree, env),
    ),
  )

/**
 * *Prints*: loading what an ending emitted and running it agrees with running
 * the tree it was emitted from. Loading is asynchronous (a module import).
 */
export const prints = async <Tree, Emitted, E, Env, Answer>(spec: {
  readonly pass: SyncPass<Tree, Emitted, E>
  readonly cases: ReadonlyArray<Case<NoInfer<Tree>, Env>>
  readonly execute: (tree: Tree, env: Env) => Answer
  readonly load: (emitted: Emitted) => Promise<(env: Env) => Answer>
  readonly equal?: (expected: Answer, actual: Answer) => boolean
}): Promise<Result.Result<Checked, LawProblem>> => {
  const loaded: Array<Result.Result<(env: Env) => Answer, E>> = []
  const cases = [...spec.cases]
  for (const { input } of cases) {
    const emitted = spec.pass.run(input)
    loaded.push(
      Result.isSuccess(emitted)
        ? Result.succeed(await spec.load(emitted.success))
        : Result.fail(emitted.failure),
    )
  }
  return holds(
    spec.pass.meta,
    'prints',
    cases,
    (_, index) => loaded[index]!,
    (tree, run, env) =>
      disagreement(spec.equal ?? agree, tree, env, spec.execute(tree, env), run(env)),
  )
}

/** A law for one stage of a traced run, bound to its pass by value. */
export interface Witness {
  readonly pass: Pass<never, unknown, unknown, unknown>
  readonly law: LawKind
  readonly check: (stage: Stage) => Option.Option<string>
}

/** A witness for `pass`: `check` reads the stage's input and output at the pass's own types. */
export const witness = <In, Out, E, R, Id extends string>(spec: {
  readonly pass: Pass<In, Out, E, R, Id>
  readonly law: LawKind
  readonly check: (input: In, output: Result.Result<Out, E>) => Option.Option<string>
}): Witness => ({
  pass: spec.pass,
  law: spec.law,
  // cast: `trace` calls this only on a stage `spec.pass` ran, so the stage holds the pass's types
  check: stage => spec.check(stage.input as In, stage.output as Result.Result<Out, E>),
})

/** The first stage of a trace whose witness failed: its index and the failure. */
export interface StageFailure {
  readonly stage: number
  readonly failure: LawFailure
}

/** A witness's pass was given nothing, as the run failed before it: the law was asked of no stage. */
export class UnreachedWitness extends Data.TaggedError('UnreachedWitness')<{
  readonly pass: PassMeta
  readonly law: LawKind
  /** The pass the run stopped at; none where it ran no stage. */
  readonly stoppedAt: Option.Option<PassMeta>
}> {
  override get message(): string {
    const where = Option.match(this.stoppedAt, {
      onNone: () => 'before its first pass',
      onSome: ({ id, version }) => `at [${id}@${version}]`,
    })
    return `[${this.pass.id}@${this.pass.version}] has a ${this.law} witness, but the run stopped ${where} and gave that pass nothing`
  }
}

/** A witness names a pass the run never ran: the pipeline does not hold it, by value. */
export class UnplacedWitness extends Data.TaggedError('UnplacedWitness')<{
  readonly pass: PassMeta
  readonly law: LawKind
}> {
  override get message(): string {
    return `[${this.pass.id}@${this.pass.version}] has a ${this.law} witness, but the run did not run that pass`
  }
}

/**
 * What `stage` ran of `pass`: the stage itself, or, for a pass of a front lifted
 * over a definition (`Pass.lift`), each term it was given and gave back.
 */
const readings = (stage: Stage, pass: Witness['pass']): ReadonlyArray<Stage> | undefined => {
  if (stage.pass === pass) return [stage]
  const lifting = stage.pass.lifting
  if (lifting?.pass !== pass) return undefined
  const given = lifting.terms(stage.input)
  const gave = Result.isSuccess(stage.output) ? lifting.terms(stage.output.success) : []
  return given.map((input, index) => ({
    pass,
    input,
    output: Result.isSuccess(stage.output) ? Result.succeed(gave[index]) : stage.output,
  }))
}

/**
 * Check each stage of `run` against the witnesses for its pass; the first failure
 * names the pass at fault. A pass of a front placed in a target's pipeline is
 * found by the pass value, and checked on each term the target gave it. Where no
 * stage broke its law, a witness that was asked of no stage is refused, not
 * passed over: `UnplacedWitness` for a finished run, which never ran the pass or
 * gave it no term, and `UnreachedWitness` for a run that failed first.
 */
export const trace = (
  run: Trace<unknown, unknown>,
  witnesses: ReadonlyArray<Witness>,
): Result.Result<Option.Option<StageFailure>, UnplacedWitness | UnreachedWitness> => {
  const asked = witnesses.map(witness => ({ witness, claim: claimOf([witness.law]) }))
  for (const [index, stage] of run.stages.entries()) {
    for (const { witness, claim } of asked) {
      for (const reading of readings(stage, witness.pass) ?? []) {
        claim.compared(0)
        const violation = witness.check(reading)
        if (Option.isSome(violation)) {
          return Result.succeed(
            Option.some({
              stage: index,
              failure: new LawFailure({
                pass: stage.pass.meta,
                law: witness.law,
                detail: violation.value,
                counterexample: { input: reading.input, output: reading.output },
              }),
            }),
          )
        }
      }
    }
  }
  const idle = asked.find(({ claim }) => Result.isFailure(claim.settle()))
  if (idle === undefined) return Result.succeed(Option.none())
  const { pass, law } = idle.witness
  return Result.fail(
    Result.isSuccess(run.result)
      ? new UnplacedWitness({ pass: pass.meta, law })
      : new UnreachedWitness({
          pass: pass.meta,
          law,
          stoppedAt: Option.map(
            Option.fromUndefinedOr(run.stages.at(-1)),
            stage => stage.pass.meta,
          ),
        }),
  )
}
