/**
 * The kernel's functions over nodes (`@doeixd/metakit/build`), for a language written
 * on metakit that builds its own constructors: `foldkit-entity`'s `Expr`
 * builds metakit nodes through these.
 *
 * `wrap` types a node as an `Expr`, `toNode` takes an `Expr` or a literal to
 * its node, and `call` builds a call of a core or foreign operator.
 * `evalNode`, `residualizeNode`, `judgeNode` and `readsOfNode` are the
 * readers `Expr.evaluate`, `Expr.residualize`, `Expr.judge` and `Expr.reads`
 * run, over a node; `settleNode` is the value `judgeNode` decides from, for a
 * node that is not a predicate. A second reader shares the reference's rules
 * through `normalizeRead` (a read of `-0` is `0`), `matchArm` (the case a
 * `Match` takes), `applyForeign` (a foreign call's refusals and Schema checks)
 * and `formatValue` (a value in a refusal's detail); a reader that prepares
 * its evaluation ahead of the call also shares `applyCallOp` (a core call's
 * values, with its argument nodes for Schema-aware builders), `readsRows`
 * (whether a call takes its list by its positions) and `readSegment`
 * (one step of a path read), `readLiteral` (the literal a read gives of a value known
 * when the term is built), `replaceReads` (a term where a read was, read as that read
 * reads), `withValues` (the same of values you know), `valueOf` (what a literal or an opaque result
 * reads as) and `readHeld` (a held value as a read gives it), so it cannot
 * drift from evaluation. `readWhole` gives what a place holds, by its Schema and to every depth, as
 * a term reads it. `sameRead` compares two such reads or gives the refusal.
 * `readBy` gives the same unconverted, for a reader that passes the value on:
 * `givenTo` says what a write takes of it, `openedFor` what a reader outside of terms does,
 * `madeOf` makes a record of such parts, and `movesAsHeld` says whether a value moved between two
 * places stays as it is held. `heldAs` is the declaration behind the list a path reads in place of
 * a set or a keyed list, `unheld` a value with each table in it as its rows, `carriedRecords` the
 * record Schemas a term carries, and `passesRefusal` whether evaluation may answer a call one of
 * whose values is refused. `dataCheckOf` and `keyCheckOf` give a Schema's check, and the check of
 * a record's keys, as data. A decoder rebuilds what a builder makes through
 * `pathReadOf` (what a path's reads and writes need of its Schema), refuses
 * what a builder refuses through `emitFieldsProblem` and `writeTargetsProblem`
 * (an emitted record's field names, one step's write targets), and names a
 * list's element by `ARRAY_INDEX`; `isPlainObject` says whether a value is a
 * record a reader may walk as fields, and `isEffectOption`, `isEffectRedacted`
 * and `isEffectCause` whether Effect made it, where `Option.isOption` takes data that spells its key
 * for one. A decoder also applies the
 * builder's checks through `caseProblem` (a `Match`'s case labels) and
 * `declaresNoNul` (a check that refuses text holding a NUL). `coreOps` holds the
 * descriptor of every core operator by id, `coreArity` its argument count and
 * `isCoreOpId` says whether a string names one of them. One operator's
 * descriptor comes from its family's entry (`Str.ltOp` of `@doeixd/metakit/str`
 * is `str.lt`), so a bundle keeps only the descriptors it names.
 * A rewrite goes through a node with `mapNodes` and gives a node it builds again
 * its label with `labelled`: a copy of a node is no node, and `ownNode` refuses
 * one. `scalar`, `scalarNode` and `scalarCall` build a term of scalars alone.
 * A function of a library that takes `foreign` or `rewritePolicy` from its caller
 * asks `checkReaderOptions` once, where they are given, and hands on its answer.
 * `Facts` exposes what a reader can establish about a term, Schema or value.
 */
export { absenceOf, type AbsenceForms, type AbsenceInfo } from './absence.js'
export { mayHold, nullWriteOf, takenForms, type MayHold, type NullWritePolicy } from './mayHold.js'
export { HeldForm, heldFormOf, readBigDecimal, readHeldValue } from './heldForms.js'
export {
  checkKindOfId,
  CheckMeaning,
  KNOWN_CHECK_IDS,
  readCheck,
  type CheckKind,
} from './schemaChecks.js'
export {
  discriminantOf,
  discriminantOfSchema,
  type DiscriminatedUnion,
  type DiscriminantKey,
  type UnionVariant,
} from './unionDiscriminant.js'
export {
  carriedRecords,
  isExpr,
  nodeOf,
  refuseClaim,
  scalarCall,
  scalarNode,
  toNode,
  wrap,
  type EnvOfEach,
  type EnvOfInput,
  type ExprInput,
  type NullIn,
  type NullOf,
  type UnionToIntersection,
  type ValueOfInput,
} from './ops/core.js'
export { ownNode, scalar } from './nodeTree.js'
export { labelled, mapNodes } from './nodeWalks.js'
export { applyForeign, EMPTY_FOREIGN } from './implementationTable.js'
export { checkReaderOptions, type AskedOptions, type CheckedReaderOptions } from './optionReads.js'
export type { Authentic } from './made.js'
export {
  applyCallOp,
  evalNode,
  evaluateWith,
  matchSubject,
  normalizeRead,
  passesRefusal,
  readPath,
  readsRows,
  takesReading,
  valueOf,
  type ForeignImplementation,
  type ForeignImplementations,
} from './ops/eval.js'
export { matchArm } from './ops/matchArm.js'
export { readSegment, readSegments } from './pathRead.js'
export { openedFor, selectionOf } from './openedFor.js'
export { givenTo, madeOf } from './termValue.js'
export { readBy, readWhole, sameRead } from './readBySchema.js'
export { movesAsHeld } from './placeGuide.js'
export { heldAs } from './pathSchemaLists.js'
export { dataCheckOf, keyCheckOf } from './checkOf.js'
export { readLiteral } from './readLiteral.js'
export { type ReadReplacement, replaceReads, withValues } from './replaceReads.js'
export { compareCanonical } from './nodeOrder.js'
export { unheld } from './unheld.js'
export { readHeld, same } from './nodeText.js'
export { canonicalDistinctKey } from './ops/rows.js'
export { isEffectCause, isEffectOption, isEffectRedacted } from './effectValue.js'
export { isPlainObject } from './platform.js'
export {
  ARRAY_INDEX,
  foldList,
  isRecord as isRowObject,
  partialListAt,
  pinnedAt,
} from './pathStore.js'
export { describedPath, joinedReadForms, readForms, readOf as pathReadOf } from './pathReadOf.js'
export { emitFieldsProblem, writeTargetsProblem } from './transitionMake.js'
export { askedAdmission as admission } from './transitionStep.js'
export { formatValue } from './ops/format.js'
export * as Facts from './facts.js'
/** `knownVerdict` is the verdict a fully known value gives; `residualVerdict` reads it off a residual literal. */
export { judgeNode, knownVerdict, settleNode, Settled } from './ops/judge.js'
export { attestClaims, ClaimResult, type ClaimSamples } from './ops/lawEquations.js'
export { readsOfNode, readsOfTerm } from './ops/reads.js'
export { caseProblem } from './exprMatch.js'
export { declaresNoNul } from './schemaAdmits.js'
export { call, coreArity } from './ops/arity.js'
export { coreOps, isCoreOpId } from './ops/table.js'
export * as RewritePolicy from './ops/rewritePolicy.js'
export type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
export { reduceProperties } from './ops/reduceProperties.js'
export { foreignArgsWithin } from './ops/lawsForeign.js'
export { residualizeNode } from './ops/residualize.js'
export { sameAnswer, sameLawAnswer } from './ops/sameAnswer.js'
