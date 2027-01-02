/**
 * What an opaque write gives for a key its body left out: the step deletes
 * that key. Evaluation reads an absent key as null, so null cannot say it;
 * only a write equation's value (`Transition.opaque`) gives this, and only a
 * write (`putAt` of a step, a `patch` fold) takes it.
 */
export const Absent: unique symbol = /*#__PURE__*/ Symbol('metakit/Absent') // local: a registered symbol can come out of decoded data, which would then delete the key it is written to
