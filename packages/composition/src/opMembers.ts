/** The members of `Op`: Operation constructors, `Composition.Op.insert({ id, block, props, at })`. */
export {
  opBatch as batch,
  opDuplicate as duplicate,
  opInsert as insert,
  opInsertTree as insertTree,
  opMove as move,
  opRemove as remove,
  opSetAction as setAction,
  opSetAppearance as setAppearance,
  opSetProp as setProp,
  opSetWhen as setWhen,
  opUnsetProp as unsetProp,
  opUsePattern as usePattern,
} from './operation.js'
