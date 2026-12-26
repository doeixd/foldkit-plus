/**
 * `foldkit-data-grid/crud` — a grid over a `foldkit-crud` list and the Remote
 * page it reads. The list says the columns, their labels and how each value
 * shows; Remote owns the page, its loading and its retries. This module only
 * reads both into the grid's terms: columns, a row model, and a status. It
 * fetches nothing and holds nothing.
 */
export * as GridCrud from './crudMembers.js'
