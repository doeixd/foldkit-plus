/**
 * `foldkit-mixins/testing`: queries over a view drawn with the inert builder
 * (`SlotView.inertBuilder()`), for tests that check what a view draws without
 * a DOM. They read an element as the browser would: an attribute or a
 * property, whichever the builder wrote, so a test need not know that `title`
 * and `value` are properties while `aria-label` is an attribute. `Frames.hold`
 * is for tests on the real runtime: input faster than a frame.
 */
export * as Frames from './framesMembers.js'
export * as Inert from './inertMembers.js'
export type { Node, Settles, TrackedFrames } from './testingCore.js'

/** Rendered conformance scenarios over a widget in a real browser, and their server half. */
export * as Conformance from './conformance.js'
