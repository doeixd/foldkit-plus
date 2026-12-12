/**
 * Cascade layers as a value. `define` names an order; the result declares
 * it (`declare`) and places a piece in one of its layers (`in`), typed to
 * those names so a misspelled layer is a type error. `standard` is the
 * order a design system built on the `/theme`, `/layout`, `/defaults`, and
 * `/prose` subpaths expects; the pieces those ship are unlayered until a
 * page wraps them, so a different order needs no different generators.
 */
import * as LayersMembers from './layersMembers.js'
import type { Layers as LayersShape } from './layersCore.js'

export type Layers<Name extends string> = LayersShape<Name>
// `Layers` is an alias, so the interface a member returns is exported under its own name too: a
// declaration file that names an inferred `Layers` needs a path to that symbol.
export type { Placement, Layers as LayersShape } from './layersCore.js'
export { LayersMembers as Layers }
