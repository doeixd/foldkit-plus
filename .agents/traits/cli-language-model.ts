import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect, Layer, Schema, Stream } from 'effect'
import { AiError, LanguageModel, type Prompt, type Response } from 'effect/ai'

export interface CliBackend {
  readonly id: string
  readonly kind: 'opencode' | 'claude' | 'codex'
  readonly model: string
}

export const defaultCliBackends: ReadonlyArray<CliBackend> = [
  { id: 'opencode-deepseek-free', kind: 'opencode', model: 'opencode/deepseek-v4.1-flash-free' },
  { id: 'claude-sonnet', kind: 'claude', model: 'sonnet' },
  { id: 'codex-terra', kind: 'codex', model: 'gpt-6.1-terra' },
]

const RATE_LIMIT_MS = 15 * 60 * 1000
const TRANSIENT_COOLDOWN_MS = 60 * 1000
const CLI_TIMEOUT_MS = 180 * 1000

const RATE_LIMIT_RE =
  /rate[\s_-]?limit|too many requests|\b429\b|quota|usage[\s_-]?limit|overloaded|capacity|credits|billing|limit reached/i

const cooldownUntil = new Map<string, number>()

const shellCommand = (command: string, args: ReadonlyArray<string>): [string, Array<string>] =>
  process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/s', '/c', command, ...args]]
    : [command, [...args]]

const runProcess = (
  command: string,
  args: ReadonlyArray<string>,
  stdinText: string,
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> =>
  new Promise((resolve, reject) => {
    const [bin, binArgs] = shellCommand(command, args)
    const child = spawn(bin, binArgs, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill()
      reject(new Error(`${command} timed out after ${CLI_TIMEOUT_MS}ms`))
    }, CLI_TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    child.on('error', error => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code: code ?? 1, stdout, stderr })
    })
    child.stdin.end(stdinText, 'utf8')
  })

const renderPrompt = (prompt: Prompt.Prompt): string => {
  const parts: Array<string> = []
  for (const message of prompt.content) {
    if (message.role === 'system') {
      parts.push(`[SYSTEM]\n${message.content}`)
      continue
    }
    if (message.role === 'user' || message.role === 'assistant') {
      const text = message.content
        .map(part => {
          if (part.type === 'text') return part.text
          if (part.type === 'reasoning') return part.text
          if (part.type === 'tool-call') {
            return `[tool-call ${part.name}]: ${JSON.stringify(part.params)}`
          }
          return ''
        })
        .filter(Boolean)
        .join('\n')
      if (text.length > 0) parts.push(`[${message.role.toUpperCase()}]\n${text}`)
    }
  }
  return parts.join('\n\n')
}

const jsonSchemaOf = (schema: Schema.Top): Record<string, unknown> => {
  const doc = Schema.toJsonSchemaDocument(schema)
  if (Object.keys(doc.definitions).length === 0) {
    return doc.schema as Record<string, unknown>
  }
  return {
    ...(doc.schema as Record<string, unknown>),
    $defs: doc.definitions,
  }
}

const extractJsonText = (raw: string): string => {
  const trimmed = raw.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  const candidate = fenced?.[1]?.trim() ?? trimmed
  try {
    JSON.parse(candidate)
    return candidate
  } catch {
    const start = candidate.indexOf('{')
    const end = candidate.lastIndexOf('}')
    if (start !== -1 && end > start) {
      const slice = candidate.slice(start, end + 1)
      try {
        JSON.parse(slice)
        return slice
      } catch {
        return candidate
      }
    }
    return candidate
  }
}

const invokeBackend = async (
  backend: CliBackend,
  promptText: string,
  jsonSchema: Record<string, unknown> | undefined,
): Promise<string> => {
  const fullPrompt =
    jsonSchema === undefined
      ? promptText
      : `${promptText}\n\nRespond ONLY with a single valid JSON object matching this JSON Schema (no markdown fences, no commentary):\n${JSON.stringify(jsonSchema)}`

  if (backend.kind === 'opencode') {
    const res = await runProcess(
      'opencode',
      ['run', '--archived', '--model', backend.model],
      fullPrompt,
    )
    if (res.code !== 0) {
      throw new Error(`opencode exited ${res.code}: ${res.stderr || res.stdout}`)
    }
    const text = jsonSchema ? extractJsonText(res.stdout) : res.stdout.trim()
    if (text.length === 0) throw new Error(`opencode returned empty output: ${res.stderr}`)
    return text
  }

  if (backend.kind === 'claude') {
    const args = [
      '-p',
      '--model',
      backend.model,
      '--tools',
      '',
      '--no-session-persistence',
      '--output-format',
      'json',
    ]
    if (jsonSchema !== undefined) {
      args.push('--json-schema', JSON.stringify(jsonSchema))
    }
    const res = await runProcess('claude', args, promptText)
    if (res.code !== 0) {
      throw new Error(`claude exited ${res.code}: ${res.stderr || res.stdout}`)
    }
    const parsed = JSON.parse(res.stdout) as {
      readonly is_error?: boolean
      readonly structured_output?: unknown
      readonly result?: string
    }
    if (parsed.is_error) {
      throw new Error(`claude returned error: ${parsed.result ?? res.stdout}`)
    }
    if (jsonSchema !== undefined && parsed.structured_output !== undefined) {
      return JSON.stringify(parsed.structured_output)
    }
    const text = parsed.result ?? ''
    return jsonSchema ? extractJsonText(text) : text.trim()
  }

  // codex
  const dir = mkdtempSync(join(tmpdir(), 'traits-codex-'))
  try {
    const outPath = join(dir, 'out.txt')
    const args = ['exec', '--ephemeral', '-s', 'read-only', '-m', backend.model, '-o', outPath]
    if (jsonSchema !== undefined) {
      const schemaPath = join(dir, 'schema.json')
      writeFileSync(schemaPath, JSON.stringify(jsonSchema), 'utf8')
      args.push('--output-schema', schemaPath)
    }
    args.push('-')
    const res = await runProcess('codex', args, fullPrompt)
    if (res.code !== 0) {
      throw new Error(`codex exited ${res.code}: ${res.stderr || res.stdout}`)
    }
    const raw = readFileSync(outPath, 'utf8')
    const text = jsonSchema ? extractJsonText(raw) : raw.trim()
    if (text.length === 0) throw new Error(`codex returned empty output: ${res.stderr}`)
    return text
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const generateViaBackends = async (
  backends: ReadonlyArray<CliBackend>,
  promptText: string,
  jsonSchema: Record<string, unknown> | undefined,
): Promise<{ readonly text: string; readonly modelId: string }> => {
  const now = Date.now()
  const ready = backends.filter(b => (cooldownUntil.get(b.id) ?? 0) <= now)
  const ordered =
    ready.length > 0 ? [...ready, ...backends.filter(b => !ready.includes(b))] : backends
  const errors: Array<string> = []

  for (const backend of ordered) {
    try {
      const text = await invokeBackend(backend, promptText, jsonSchema)
      if (jsonSchema !== undefined) {
        JSON.parse(text)
      }
      cooldownUntil.delete(backend.id)
      return { text, modelId: `${backend.kind}:${backend.model}` }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const wait = RATE_LIMIT_RE.test(message) ? RATE_LIMIT_MS : TRANSIENT_COOLDOWN_MS
      cooldownUntil.set(backend.id, Date.now() + wait)
      errors.push(`${backend.id}: ${message}`)
    }
  }

  throw new Error(`All CLI backends failed:\n${errors.join('\n')}`)
}

export const layerCliCyclingLanguageModel = (
  backends: ReadonlyArray<CliBackend> = defaultCliBackends,
): Layer.Layer<LanguageModel.LanguageModel> =>
  Layer.effect(
    LanguageModel.LanguageModel,
    LanguageModel.make({
      generateText: options =>
        Effect.tryPromise({
          try: async () => {
            const promptText = renderPrompt(options.prompt)
            const jsonSchema =
              options.responseFormat.type === 'json'
                ? jsonSchemaOf(options.responseFormat.schema)
                : undefined
            const { text, modelId } = await generateViaBackends(backends, promptText, jsonSchema)
            const parts: Array<Response.PartEncoded> = [
              {
                type: 'response-metadata',
                modelId,
                timestamp: new Date().toISOString(),
              },
              { type: 'text', text },
              {
                type: 'finish',
                reason: 'stop',
                usage: {
                  inputTokens: {
                    uncached: undefined,
                    total: undefined,
                    cacheRead: undefined,
                    cacheWrite: undefined,
                  },
                  outputTokens: {
                    total: undefined,
                    text: undefined,
                    reasoning: undefined,
                  },
                },
              },
            ]
            return parts
          },
          catch: error =>
            AiError.make({
              module: 'CliCyclingLanguageModel',
              method: 'generateText',
              reason: new AiError.UnknownError({
                description: error instanceof Error ? error.message : String(error),
              }),
            }),
        }),
      streamText: () => Stream.empty,
    }),
  )
