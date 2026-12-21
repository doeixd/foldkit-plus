import { OpenAiClient, OpenAiLanguageModel } from '@effect/ai-openai'
import { TypeSafeClient, TypeSafeDecisionModel } from '@effect/ai-typesafe'
import { Config, Effect, Layer, Option, Redacted, Schema } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'
import type { TraitsConfig } from 'traits'
import { layerCliCyclingLanguageModel } from './.agents/traits/cli-language-model.ts'

const OpenAiEnvSchema = Schema.Struct({
  baseUrl: Schema.optionalKey(Schema.NonEmptyString),
  apiKey: Schema.optionalKey(Schema.NonEmptyString),
  model: Schema.optionalKey(Schema.NonEmptyString),
})

const layerTypeSafeClient = TypeSafeClient.layerConfig({
  apiKey: Config.Redacted('TYPESAFE_API_KEY'),
  transformClient: HttpClient.mapRequest(
    HttpClientRequest.setHeader('TypeSafe-Danger-Zone-Long-Context', 'true'),
  ),
})

const layerLanguageModel = Layer.unwrap(
  Effect.gen(function* () {
    const rawBaseUrl = yield* Config.option(Config.String('OPENAI_BASE_URL'))
    const rawApiKey = yield* Config.option(Config.Redacted('OPENAI_API_KEY'))
    const rawModel = yield* Config.option(Config.String('TRAITS_OPENAI_MODEL'))

    const parsed = yield* Schema.decodeUnknownEffect(OpenAiEnvSchema)({
      ...(Option.isSome(rawBaseUrl) && rawBaseUrl.value.length > 0
        ? { baseUrl: rawBaseUrl.value }
        : {}),
      ...(Option.isSome(rawApiKey) && Redacted.value(rawApiKey.value).length > 0
        ? { apiKey: Redacted.value(rawApiKey.value) }
        : {}),
      ...(Option.isSome(rawModel) && rawModel.value.length > 0 ? { model: rawModel.value } : {}),
    })

    if (parsed.baseUrl === undefined && parsed.apiKey === undefined) {
      return layerCliCyclingLanguageModel()
    }

    if (parsed.baseUrl !== undefined && !URL.canParse(parsed.baseUrl)) {
      return yield* Effect.fail(new Error('Invalid OPENAI_BASE_URL'))
    }

    return OpenAiLanguageModel.layer({
      model: (parsed.model ?? 'gpt-5.4-mini') as OpenAiLanguageModel.Model,
      config: { strictJsonSchema: true },
    }).pipe(
      Layer.provide(
        OpenAiClient.layer({
          apiKey: Redacted.make(parsed.apiKey ?? 'local'),
          ...(parsed.baseUrl !== undefined ? { apiUrl: parsed.baseUrl } : {}),
        }),
      ),
    )
  }),
)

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
