/**
 * `foldkit-mixins/prose`: the longform-content contract. One class carries
 * the rhythm between unlike elements (a heading and the paragraph after it,
 * a list and the paragraph before it); the measure and each rhythm step are
 * `--fk-prose-*` variables, so every prose container shares the class and
 * options only write variables. Belongs in the `components` layer.
 */
export * from './proseMembers.js'

// This entry as a namespace, so `Prose.style` reads as before and a page keeps only what it reads (rule 29).
export * as Prose from './proseMembers.js'
