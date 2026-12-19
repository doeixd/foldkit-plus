/**
 * The interval and zone checker (`@doeixd/metakit/abstract`): a reader of a
 * term, like SQL lowering and the solver, that answers `True`, `False` or
 * `Unknown` from the bounds of each field instead of running the term. It is
 * a separate entry so a page that never asks for it does not carry it.
 *
 * `Abstract` checks an expression or a transition's guard and writes; `Interval`
 * is the bounds it tracks for one number and `Zone` the differences between
 * numbers; `ZERO` names the variable a zone holds the constant `0` in.
 * `domainOf` says whether a value is one a reader's answer covers.
 */
export * as Abstract from './abstract/check.js'
export { domainOf } from './abstract/replay.js'
export * as Interval from './abstract/interval.js'
export { Zone, ZERO } from './abstract/zone.js'
