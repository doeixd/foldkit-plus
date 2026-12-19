import { expectTypeOf } from 'vitest'
import type { Node } from '@doeixd/metakit'
import { DEFAULT_LIMITS } from '@doeixd/metakit/artifact'
import * as Language from '@doeixd/metakit/language'

// Each operator id of the profile is a core operator: a renamed operator fails to compile here.
expectTypeOf<(typeof Language.safeIntK3.operators)[number]>().toExtend<Node.CoreOpId>()
expectTypeOf(Language.safeIntK3).toExtend<Language.ReadinessTarget>()

export const unknownOperator: Language.ReadinessProfile = {
  _tag: 'profile',
  id: 'test/p@1',
  // @ts-expect-error 'num.divide' is not a core operator id.
  operators: ['num.divide'],
  nodes: ['Lit'],
  limits: DEFAULT_LIMITS,
}

export const foldInProfile: Language.ReadinessProfile = {
  _tag: 'profile',
  id: 'test/p@1',
  operators: [],
  // @ts-expect-error A profile cannot admit a fold.
  nodes: ['Rows'],
  limits: DEFAULT_LIMITS,
}
