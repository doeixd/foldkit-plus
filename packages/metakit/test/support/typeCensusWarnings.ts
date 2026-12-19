/**
 * The type census's warn-only list (W12 item 69 phase 1, design §3.4): each
 * published signature that spells a consumed generic by its defaults, with
 * `any` or at an extreme its annotations do not make its top, each `any` in a
 * published parameter or exported alias, and each consumed generic that
 * declares no variance record, with the reason it is still listed. The list
 * only falls: a new offence fails the census, and so does a listed entry that
 * is no longer one. The step that fixes a family deletes its entries; step 6
 * of the design (§4) turns the warning into a failure for every published
 * signature, so the list is empty then.
 *
 * Generated once from the census's first run (`step 1`); edited by hand since.
 */

/** Why an entry is listed: a row of the type composition table, or the step of the design that fixes it. */
export const reasons = {
  phase2:
    'W12 item 69 phase 2 (checks carry their readings) owns the reading of an Effect `Check<any>`',
  step3: 'design §4 step 3: Relation, Operation and Fn (annotations, records, tops, accessors)',
  step4: 'design §4 step 4: Transition (annotations, record, Top, Over, accessors, parts)',
  step5: 'design §4 step 5: Machine, Migration, Policy, TransitionContract and Language tops',
  step6: 'design §4 step 6: Path.Top replaces the written extremes',
} as const

export type Reason = keyof typeof reasons

export const warnings: Readonly<Record<string, Reason>> = {
  '/#Expr.opaque :: options :: extreme Path': 'step6',
  '/#For.fields :: <P> :: extreme Path': 'step6',
  '/#Path.reroot :: path :: extreme Path': 'step6',
  '/#Transition.assertLiftablePath :: path :: extreme Path': 'step6',
  '/#Transition.can :: transition :: defaulted Transition': 'step4',
  '/#Transition.evaluateStep :: transition :: defaulted Transition': 'step4',
  '/#Transition.explain :: transition :: defaulted Transition': 'step4',
  '/#Transition.lazy :: loader :: defaulted Transition': 'step4',
  '/#Transition.opaque :: config :: extreme Path': 'step6',
  '/#Transition.readingNodes :: transition :: defaulted Transition': 'step4',
  '/#Transition.refusal :: transition :: defaulted Transition': 'step4',
  '/#Transition.run :: transition :: defaulted Transition': 'step4',
  '/#Transition.step :: transition :: defaulted Transition': 'step4',
  '/#Transition.stepWith :: transition :: defaulted Transition': 'step4',
  '/abstract#Abstract.checkGoal :: transition :: defaulted Transition': 'step4',
  '/abstract#Abstract.checkTransition :: transition :: defaulted Transition': 'step4',
  '/build#readCheck :: check :: any': 'phase2',
  '/change#plan :: transition :: defaulted Transition': 'step4',
  '/compile/stored#transition :: definition :: defaulted Transition': 'step4',
  '/compile#transition :: definition :: defaulted Transition': 'step4',
  '/conformance#bundleVectors :: rule :: defaulted Transition': 'step4',
  '/conformance#checkTransitionMutants :: transition :: defaulted Transition': 'step4',
  '/conformance#lawObligations :: from :: defaulted Language': 'step5',
  '/conformance#proveTransitionEquivalent :: mutant :: defaulted Transition': 'step4',
  '/conformance#proveTransitionEquivalent :: original :: defaulted Transition': 'step4',
  '/graph#access :: path :: extreme Path': 'step6',
  '/history#AnyMachine :: anyAlias': 'step5',
  '/history#PostPredicate :: anyAlias': 'step5',
  '/history#StateOf :: anyAlias': 'step5',
  '/history#TransitionsOf :: anyAlias': 'step5',
  '/history#verifyContract :: <T> :: anyArgument Transition': 'step4',
  '/history#verifyContract :: contract :: anyArgument TransitionContract': 'step5',
  '/interpreter#allow :: policy :: defaulted Policy': 'step5',
  '/interpreter#memoryBackend.allow :: policy :: defaulted Policy': 'step5',
  '/interpreter#memoryBackend.step :: transition :: defaulted Transition': 'step4',
  '/interpreter#run :: transition :: defaulted Transition': 'step4',
  '/interpreter#step :: transition :: defaulted Transition': 'step4',
  '/journal/visible#DerivedValues :: anyAlias': 'step5',
  '/journal/visible#make :: options :: any': 'step4',
  '/journal#replayAcross :: migrations :: anyArgument MachineMigration': 'step5',
  '/language/sql#sql :: language :: defaulted Language': 'step5',
  '/language#describe :: language :: defaulted Language': 'step5',
  '/machine#InputServicesOf :: anyAlias': 'step4',
  '/machine#records :: transition :: defaulted Transition': 'step4',
  '/machine#startsOf :: machine :: extreme Machine': 'step5',
  '/machine#States.[lowerStates] :: make.machine :: extreme Machine': 'step5',
  '/machine#stepObserved :: transition :: defaulted Transition': 'step4',
  '/migration#AnyMachine :: anyAlias': 'step5',
  '/migration#runChain :: chain.steps :: extreme Migration': 'step5',
  '/pairs#commutes :: a :: defaulted Transition': 'step4',
  '/pairs#commutes :: b :: defaulted Transition': 'step4',
  '/pairs#idempotent :: transition :: defaulted Transition': 'step4',
  '/prove#implements :: contract :: anyArgument TransitionContract': 'step5',
  '/prove#implements :: transition :: anyArgument Transition': 'step4',
  '/prove#transition :: tr :: defaulted Transition': 'step4',
  '/temporal#narrow :: arm :: defaulted Transition': 'step4',
  '/tooling#Definition.expr :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.fn :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.kept :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.language :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.machine :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.migration :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.operation :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.policy :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.relation :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.transition :: options.implements :: anyArgument TransitionContract': 'step5',
  '/tooling#Definition.transition :: ref :: defaulted Transition': 'step4',
  '/tooling#Definition.transitionContract :: options.implements :: anyArgument TransitionContract':
    'step5',
  '/tooling#DefinitionEntry :: anyAlias': 'step5',
  'Fn :: noRecord Fn': 'step3',
  'Language :: noRecord Language': 'step5',
  'Machine :: noRecord Machine': 'step5',
  'MachineMigration :: noRecord MachineMigration': 'step5',
  'Migration :: noRecord Migration': 'step5',
  'Operation :: noRecord Operation': 'step3',
  'Policy :: noRecord Policy': 'step5',
  'Relation :: noRecord Relation': 'step3',
  'RelationSource :: noRecord RelationSource': 'step3',
  'ReversibleMigration :: noRecord ReversibleMigration': 'step5',
  'Transition :: noRecord Transition': 'step4',
  'TransitionContract :: noRecord TransitionContract': 'step5',
}
