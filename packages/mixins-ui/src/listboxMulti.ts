/** The multi listbox: upstream's multi bundle with the forked view. */
import * as UpstreamListbox from '@foldkit/ui/listbox'
import type { Model as SingleModel, Message } from '@foldkit/ui/listbox'
import type { Html } from 'foldkit/html'
import { defineView, type View as SubmodelView } from 'foldkit/submodel'
import { drawn, makeSharedView } from './listboxBase.js'
import type { DirectionInput, ListboxRenderInfo } from './listboxShared.js'

const multiShared = makeSharedView({ ariaMultiSelectable: true })

/** Upstream multi view inputs plus the seam and `direction`. */
export type ViewInputs<
  Item = string,
  Value extends string = Item extends string ? Item : string,
> = UpstreamListbox.Multi.ViewInputs<Item, Value> &
  Readonly<{ toView?: (render: ListboxRenderInfo) => Html }> &
  DirectionInput

type Model = UpstreamListbox.Multi.Model

const viewImpl = defineView<Model, Message, ViewInputs<unknown, string>>(
  (model, { toView, ...rest }, h) =>
    multiShared(model as unknown as SingleModel, { ...rest, toView }, h),
)

/** Upstream multi `Bundle` with the forked `view`. */
export type Bundle<
  Item = string,
  Value extends string = Item extends string ? Item : string,
> = Omit<UpstreamListbox.Multi.Bundle<Item, Value>, 'view'> & {
  readonly view: SubmodelView<Model, Message, ViewInputs<Item, Value>>
}

/** Pairs the forked multi view with upstream's `update` and helpers. */
export const create = <
  Item = string,
  Value extends string = Item extends string ? Item : string,
>(): Bundle<Item, Value> => {
  const bound = UpstreamListbox.Multi.create<Item, Value>()
  return {
    update: (model, message) => drawn(bound.update(model, message)),
    selectItem: (model, item) => drawn(bound.selectItem(model, item)),
    open: model => drawn(bound.open(model)),
    close: model => drawn(bound.close(model)),
    view: viewImpl as unknown as SubmodelView<Model, Message, ViewInputs<Item, Value>>,
  }
}
