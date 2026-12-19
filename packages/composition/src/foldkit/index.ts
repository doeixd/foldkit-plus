/**
 * `foldkit-composition/foldkit`: a Document drawn as ordinary Foldkit `Html`.
 *
 * A Renderer is one function per Block of a Catalog, from the Block's decoded
 * props and its Regions' drawn children to `Html`. It adds no reconciler, no
 * component runtime and no per-node state, and it takes the builder it is
 * given, so the same Renderer draws a page in the browser and inside a
 * `foldkit-ssr` static region on the server.
 *
 * Production and the editor's canvas use the same Renderer. Edit mode adds two
 * things: each node is wrapped in a `display: contents` element that carries
 * `data-composition-node`, so an editor can find the node under the pointer,
 * and a text prop a view draws with `field` is marked, so it can be edited in place.
 */
export {
  DROP_ATTRIBUTE,
  FIELD_ATTRIBUTE,
  HIDDEN_ATTRIBUTE,
  MARK_ATTRIBUTE,
  NODE_ATTRIBUTE,
  PAGE_CONTAINER,
  PLACEHOLDER_ATTRIBUTE,
  REGION_ATTRIBUTE,
  Renderer,
  Stateful,
  fieldName,
  fieldOf,
  type Editing,
  type Entries,
  type Mode,
  type RenderContext,
  type StatefulCollection,
  type TextKey,
} from './core.js'
