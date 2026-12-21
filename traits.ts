import { OpenAiClient, OpenAiLanguageModel } from '@effect/ai-openai'
import { TypeSafeClient, TypeSafeDecisionModel } from '@effect/ai-typesafe'
import { Config, Layer, Redacted } from 'effect'
import type { TraitsConfig } from 'traits'
import { layerCliCyclingLanguageModel } from './.agents/traits/cli-language-model.ts'

const layerTypeSafeClient = TypeSafeClient.layerConfig({
  apiKey: Config.Redacted('TYPESAFE_API_KEY'),
})

const hasOpenAiOverride = Boolean(process.env.OPENAI_BASE_URL || process.env.OPENAI_API_KEY)

const layerLanguageModel = hasOpenAiOverride
  ? OpenAiLanguageModel.layer({
      model: (process.env.TRAITS_OPENAI_MODEL as OpenAiLanguageModel.Model) || 'gpt-5.4-mini',
      config: { strictJsonSchema: true },
    }).pipe(
      Layer.provide(
        OpenAiClient.layer({
          apiKey: process.env.OPENAI_API_KEY
            ? Redacted.make(process.env.OPENAI_API_KEY)
            : Redacted.make('local'),
          apiUrl: process.env.OPENAI_BASE_URL || undefined,
        }),
      ),
    )
  : layerCliCyclingLanguageModel()

export default {
  layerDecisionModel: TypeSafeDecisionModel.layer({
    model: 'jev-latest',
  }).pipe(Layer.provide(layerTypeSafeClient)),
  layerLanguageModel,
  excludes: [
    '**/dist/**',
    '**/dist-server/**',
    '**/.tsbuild/**',
    '**/.rules-tree-*/**',
    '**/coverage/**',
    'packages/metakit/docs/inventory.generated.md',
    'examples/site/public/**',
    'examples/chirp/foldkit-icons.d.ts',
    '**/*.d.ts',
    '**/*.d.ts.map',
  ],
} satisfies TraitsConfig
