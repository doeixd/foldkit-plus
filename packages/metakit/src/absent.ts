/**
 * What an opaque write gives for a key its body left out: the step deletes
 * that key. Evaluation reads an absent key as null, so null cannot say it;
 * only a write equation's value (`Transition.opaque`) gives this, and only a
 * write (`writeAt` of a step, a `patch` fold) takes it.
 */
export const Absent: unique symbol = Symbol.for('metakit/Absent') // global: a step of one copy of the package writes what an opaque transition of another gives
