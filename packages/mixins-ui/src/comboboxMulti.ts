/** The multi combobox: upstream's multi bundle with the forked view. */
import * as UpstreamCombobox from '@foldkit/ui/combobox'
import type { Model as SingleModel, Message } from '@foldkit/ui/combobox'
import type { Html } from 'foldkit/html'
import { defineView, type View as SubmodelView } from 'foldkit/submodel'
import { drawn, makeSharedView } from './comboboxBase.js'
import type { ComboboxRenderInfo, ExtraInputs } from './comboboxShared.js'

const multiShared = makeSharedView({ ariaMultiSelectable: true })

/** Upstream multi view inputs plus the seam and this package's extras. */
export type ViewInputs<Item extends string> = UpstreamCombobox.Multi.ViewInputs<Item> &
  Readonly<{ toView?: (render: ComboboxRenderInfo) => Html }> &
  ExtraInputs

type Model = UpstreamCombobox.Multi.Model

const viewImpl = defineView<Model, Message, ViewInputs<string>>((model, { toView, ...rest }, h) =>
  multiShared(model as unknown as SingleModel, { ...rest, toView }, h),
)

/** Upstream multi `Bundle` with the forked `view`. */
export type Bundle<Item extends string = string> = Omit<
  UpstreamCombobox.Multi.Bundle<Item>,
  'view'
> & {
  readonly view: SubmodelView<Model, Message, ViewInputs<Item>>
}

/** Pairs the forked multi view with upstream's `update` and helpers. */
export const create = <Item extends string = string>(): Bundle<Item> => {
  const bound = UpstreamCombobox.Multi.create<Item>()
  return {
    update: (model, message) => drawn(bound.update(model, message)),
    selectItem: (model, item) => drawn(bound.selectItem(model, item)),
    open: model => drawn(bound.open(model)),
    close: model => drawn(bound.close(model)),
    view: viewImpl as unknown as SubmodelView<Model, Message, ViewInputs<Item>>,
  }
}
