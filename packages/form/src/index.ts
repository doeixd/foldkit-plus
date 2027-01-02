/**
 * `foldkit-form` — a form as a Bundle over Foldkit's own field validation.
 *
 * A form is built from an operation's input (`Entity.input`): the struct says
 * what may be submitted, and the Entity says what each key means. The Model
 * holds one `fieldValidation` Field per key, carrying the draft the control
 * edits. `Submitted` leaves as an out Message with the decoded value; what
 * happens to it (a Remote mutation, a Sync operation, a plain `update`) is the
 * parent's.
 */
export {
  Input,
  type BundleControl,
  type BundleControlSpec,
  type BundleData,
  type Control,
  type ControlChange,
  type ControlKind,
  type Draft,
  type DraftKind,
  type Follows,
  type FormRow,
  type NestedData,
  type NestedForm,
  type RelationData,
} from './input.js'
export {
  fillWords,
  type ChecksFor,
  type ControlMessageOf,
  type ControlResourcesOf,
  type ControlsOf,
  type DraftOf,
  type FormCheck,
  type FormControl,
  type FormFor,
  type FormMessages,
  type FormModel,
  type FormOptions,
  type InputsFor,
  type MessageField,
  type NestedForms,
  type NestedKey,
  type NestedModel,
  type RequirementOf,
  type RowHandle,
  type Submitted,
} from './form.js'
// A namespace, not an object, so a page keeps only the members it reads (rule 29).
export * as Form from './formMembers.js'
