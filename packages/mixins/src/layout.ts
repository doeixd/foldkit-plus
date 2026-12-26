/**
 * `foldkit-mixins/layout`: layout pieces (stack, cluster, sidebar, …) as
 * `StyleValue`s. Each entry's rule text is the same for every caller: the
 * rules read `--fk-l-*` custom properties with token fallbacks, and the
 * options only write those properties inline. Ten stacks with ten gaps are
 * one rule and ten inline variables. The pieces are unlayered; a page puts
 * them in `layouts` with `Layers.standard.in`.
 *
 * Two things a query cannot read from a variable are structural instead:
 * `split`'s breakpoint (a `@container` or `@media` query) and `stack`'s
 * `split` index (an `:nth-child`). Those are part of the rule text, so each
 * distinct value is its own class.
 */
export * from './layoutMembers.js'

// This entry as a namespace, so `Layout.stack` reads as before and a page keeps only what it reads (rule 29).
export * as Layout from './layoutMembers.js'
