import { Path, Transition } from '@doeixd/metakit'

declare const refused: Transition.Refused

const cases = {
  Input: () => 'input',
  Supplied: () => 'supplied',
  State: ({ at }: { readonly at: ReadonlyArray<Path.Segment> }) => Path.formatPlace(at),
  UnknownMessage: ({ tag }: { readonly tag: string }) => tag,
  Guard: ({ answer }: { readonly answer: false | null }) => String(answer),
  GuardRefused: () => 'guard refused',
  Evaluation: () => 'evaluation refused',
  Invalid: ({ at }: { readonly at: ReadonlyArray<Path.Segment> }) => Path.formatPlace(at),
  Unreadable: ({ kind }: { readonly kind: string }) => kind,
  Unavailable: ({ stage }: { readonly stage: Transition.CheckingStage }) => stage,
  Unobservable: ({ at }: { readonly at: ReadonlyArray<Path.Segment> }) => Path.formatPlace(at),
}

Transition.Why.$match(refused.why, {
  ...cases,
  Unwritable: ({ target, detail }) => `${target.join('.')}: ${detail}`,
})

// @ts-expect-error A matcher must handle Unwritable too.
Transition.Why.$match(refused.why, cases)
