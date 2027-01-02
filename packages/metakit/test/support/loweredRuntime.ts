/**
 * The modules a lowered step may load on a page: the one list for every test of
 * what `./lowered` and the pages built on it keep. None imports Effect. A module
 * the runtime gains is named here once, with why it is there; `entry-closures`
 * fails on a name the runtime does not load.
 */

/** What a page that only applies observed writes loads none of: it adds and drops rows by key alone. */
export const loweredUnobserved = [
  // Row 329. An observed write has already placed every field.
  'storedOrder',
  // The one order of a set's members, which evaluation reads too, and the order of text it is made
  // of: observed writes give a set's members in the order they are written.
  'nodeOrder',
  'textOrder',
  // Where an item stands in a list and whether two lists are one, asked with no method of the list, as evaluation asks.
  'listItems',
]

/** What each lowered entry has beside its own `lowered*` modules: the keyed table and the leaves both read. */
export const loweredLeaves = [
  // The one marker of a key left out (#887).
  'absent',
  // Tells a value Effect made from data that spells its key; it imports only types of Effect.
  'effectValue',
  // A key's text, and the refusal of two rows of one key, as evaluation has them (#900).
  'keyRow',
  // The keyed table, with its index and its tree.
  'keyedIndex',
  'keyedTable',
  'keyedTree',
  ...loweredUnobserved,
  // The plain forms of an `Option`, as the equality kernel reads them (#903).
  'plainOption',
  // Structural equality shared with the evaluator, parameterized by the page's built-ins.
  'valueEquality',
  // The built-ins captured at load (rows 241 and 243).
  'platform',
  // Whether text is portable (#899).
  'portable',
  // Terminal reads share the evaluator’s normalization of nested text and record keys, and let
  // through the symbols a relation's rows are held under.
  'termText',
  'relationSlots',
]

/** The observed-write fold needs the selector shared with keyed holds, but no
 * state copier, step or whole check. */
export const observedModules = [
  'loweredBase',
  'loweredKey',
  'loweredObserved',
  'loweredObservedTable',
  'loweredOption',
  'loweredRefusal',
  'loweredScreen',
  'loweredSelector',
  'loweredTable',
  'observedOwn',
]

/** What a lowered step has beside those, to copy the state it checks and to write it. */
export const loweredCopying = [
  // The one conversion of a value a read with no Schema gives, and its guide on a page.
  'logicalWalk',
  'logicalGuide',
  // The guide of a place as data, followed, and the member of a union that takes a value or a write.
  'placeGuideRead',
  'placeChoice',
  'unionProjection',
  // When one flat union member covers every key, the read and the hold use the same test.
  'unopposed',
  // What that guide says of a value passed on, for the walk that keeps each part as it is held.
  'heldPlace',
  'valueAdmits',
  'storeChoice',
  // What each reason a step gives carries, and a row's reason named under its list, as the reference step has them (#898).
  'stepWhy',
  // The one walk over own data, on which both copies build, and what an array's keys say, which it
  // and the conversion both ask.
  'copyWalk',
  'copyMarks',
  'arrayLayout',
  // What stood where a write goes, and so the absence a null stores there.
  'placeBefore',
  // An expression's one read of its environment, as evaluation has it.
  'readOnce',
  // Row 331. Only the in-process expression reader tests the private host stamp.
  // Like readOnce, this leaf must shake out of standalone lowered steps.
  'made',
  // The copy a whole check reads its state through (row 240): its built-in copiers, marks and refusal.
  'stateCopy',
  'stateCopyBuiltins',
  'stateCopyMarks',
  'stateCopyStop',
  // The reference and lowered copies both rebuild page tables through the maker's row reader.
  'tableRowsCopy',
]

/** Matches a module, with or without `.ts`, that none of `names` (regular expressions) is. */
export const outside = (names: ReadonlyArray<string>): RegExp =>
  new RegExp(`^(?!(?:${names.join('|')})(?:\\.ts)?$)`)

/** Matches a module that is none of a lowered step's. */
export const outsideLowered = outside(['lowered\\w*', ...loweredLeaves, ...loweredCopying])
