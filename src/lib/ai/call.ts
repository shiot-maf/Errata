/**
 * 제공자에게 첨삭을 부탁하는 일 자체.
 *
 * 이 파일에는 브라우저에만 있는 것이 없다. 키를 어디서 가져왔는지도 묻지
 * 않는다 — 설정을 인자로 받는다. 부르는 쪽이 둘이기 때문이다.
 *
 *   client.ts        개인 사용자. 브라우저에 넣어둔 자기 키로 직접 부른다.
 *   /api/feedback    학원 학생. 서버가 학원 키로 대신 부른다.
 *
 * 떼어내기 전에는 호출부가 localStorage를 직접 읽었다. 그대로 두고 서버에서
 * 쓰려면 같은 코드를 한 벌 더 써야 했고, 그러면 프롬프트나 스키마를 고칠 때
 * 한쪽만 고치는 날이 반드시 온다.
 */

import { FEEDBACK_TOOL } from "./schema"
import { buildSystemPrompt, buildUserMessage } from "./prompt"
import type { Mistake, RawFeedback } from "../types"
import { CATEGORY_SLUGS, SEVERITIES, type Severity } from "../taxonomy"
import { presetFor, trimSlash, type ProviderId } from "./presets"

/**
 * 한 번 부르는 데 필요한 전부. 어디서 왔는지는 묻지 않는다.
 */
export interface CallConfig {
  provider: ProviderId
  apiKey: string
  model: string
  /** compat일 때만. /chat/completions 앞까지 */
  baseUrl?: string
  /** Anthropic에서 계정에 매인 키를 쓸 때만 */
  workspaceId?: string | null
}

/** 쓴 토큰. 제공자가 알려주지 않으면 0이다. */
export interface TokenUsage {
  in: number
  out: number
}

export interface CallResult {
  feedback: RawFeedback
  model: string
  /** 학원 쪽에서 쓴 양을 적어두려고 받는다. 개인 사용자 화면은 쓰지 않는다. */
  tokens: TokenUsage
}

/** 무엇을 첨삭할 것인가. */
export interface FeedbackInput {
  text: string
  dateKey: string
  recentMistakes: Mistake[]
  signal?: AbortSignal
}

export class FeedbackError extends Error {
  constructor(
    message: string,
    readonly kind:
      | "no_key"
      | "auth"
      | "workspace"
      | "billing"
      | "config"
      | "rate_limit"
      | "network"
      | "malformed"
      | "server",
  ) {
    super(message)
    this.name = "FeedbackError"
  }
}

interface AnthropicContentBlock {
  type: string
  name?: string
  input?: unknown
}

/** 제공자에 맞는 쪽으로 보낸다. */
export async function callProvider(
  cfg: CallConfig,
  input: FeedbackInput,
): Promise<CallResult> {
  return cfg.provider === "compat" ? callCompat(cfg, input) : callAnthropic(cfg, input)
}

// ── Anthropic ─────────────────────────────────────────────────────

async function callAnthropic(cfg: CallConfig, input: FeedbackInput): Promise<CallResult> {
  const { apiKey, model } = cfg
  const workspaceId = cfg.workspaceId ?? null

  const res = await send(
    "https://api.anthropic.com/v1/messages",
    {
      method: "POST",
      signal: input.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        /*
         * 브라우저에서 직접 호출하려면 이 헤더가 필요하다. 서버에서는 의미가
         * 없지만 보낸다고 거절당하지도 않는다 — 부르는 쪽마다 헤더를
         * 갈라두면 "브라우저에서만 되는 버그"가 생긴다.
         */
        "anthropic-dangerous-direct-browser-access": "true",
        // 사람 계정에 매인 키만 이게 필요하다. 워크스페이스 키에 붙이면
        // 거절당할 수 있으므로 사용자가 넣어둔 경우에만 보낸다.
        ...(workspaceId ? { "anthropic-workspace-id": workspaceId } : {}),
      },
      body: JSON.stringify({
        model,
        // 교정본 전체 + 교정 항목 + 한국어 설명이 한 번에 나온다. 게다가
        // 요즘 모델은 생각하는 토큰도 이 한도를 함께 쓴다. 4000으로는 긴
        // 일기에서 결과가 중간에 잘린다.
        max_tokens: 16000,
        system: buildSystemPrompt(input.recentMistakes),
        messages: [{ role: "user", content: buildUserMessage(input.text, input.dateKey) }],
        tools: [FEEDBACK_TOOL],
        tool_choice: { type: "tool", name: FEEDBACK_TOOL.name },
      }),
    },
    "Anthropic",
  )

  if (!res.ok) throw await httpError(res, "Anthropic", workspaceId)

  const data = (await res.json()) as {
    content?: AnthropicContentBlock[]
    stop_reason?: string
    usage?: { input_tokens?: number; output_tokens?: number }
  }
  const block = data.content?.find(
    (c) => c.type === "tool_use" && c.name === FEEDBACK_TOOL.name,
  )
  if (!block?.input) throw noResult(data.stop_reason === "max_tokens")

  return {
    feedback: normalize(block.input, input.text),
    model,
    tokens: { in: num(data.usage?.input_tokens), out: num(data.usage?.output_tokens) },
  }
}

// ── OpenAI 호환 ───────────────────────────────────────────────────
/*
 * Gemini(AI Studio)·Groq·OpenRouter·Cerebras·Ollama가 모두 이 모양이다.
 * 스키마는 Anthropic 쪽과 같은 것을 쓴다 — tool 정의의 input_schema가
 * 그대로 function.parameters로 들어간다.
 */

async function callCompat(cfg: CallConfig, input: FeedbackInput): Promise<CallResult> {
  const { apiKey } = cfg
  const baseUrl = trimSlash(cfg.baseUrl ?? "")
  const model = cfg.model
  if (!baseUrl || !model) {
    // 키는 있는데 어디로 보낼지가 없다. 키 입력창을 다시 띄우면 엉뚱한
    // 곳을 고치게 되므로 설정으로 보낸다.
    throw new FeedbackError("제공자 주소와 모델을 먼저 설정해주세요.", "config")
  }

  const res = await send(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      signal: input.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 16000,
        messages: [
          { role: "system", content: buildSystemPrompt(input.recentMistakes) },
          { role: "user", content: buildUserMessage(input.text, input.dateKey) },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: FEEDBACK_TOOL.name,
              description: FEEDBACK_TOOL.description,
              parameters: FEEDBACK_TOOL.input_schema,
            },
          },
        ],
        tool_choice: { type: "function", function: { name: FEEDBACK_TOOL.name } },
      }),
    },
    who(baseUrl),
  )

  if (!res.ok) throw await httpError(res, who(baseUrl), null)

  const data = (await res.json()) as {
    usage?: { prompt_tokens?: number; completion_tokens?: number }
    choices?: {
      finish_reason?: string
      message?: {
        content?: string | null
        tool_calls?: { function?: { name?: string; arguments?: unknown } }[]
      }
    }[]
  }
  const choice = data.choices?.[0]
  const call = choice?.message?.tool_calls?.[0]

  /*
   * 제대로 된 응답은 tool_calls로 온다. 그런데 작은 모델은 도구를 부르지
   * 않고 본문에 JSON을 그냥 적어놓기도 한다. 그것까지는 받아준다 —
   * 스키마를 지켰다면 형식이 어디에 실려 왔는지는 중요하지 않다.
   */
  const raw = call?.function?.arguments ?? choice?.message?.content
  const parsed = parseArguments(raw)
  if (!parsed) throw noResult(choice?.finish_reason === "length")

  return {
    feedback: normalize(parsed, input.text),
    model,
    tokens: { in: num(data.usage?.prompt_tokens), out: num(data.usage?.completion_tokens) },
  }
}

/** 오류 문구에 쓸 제공자 이름 — 아는 곳이면 이름으로, 아니면 주소로 */
function who(baseUrl: string): string {
  const preset = presetFor(baseUrl)
  if (preset) return preset.label
  try {
    return new URL(baseUrl).host
  } catch {
    return "제공자"
  }
}

/**
 * 제공자에게 모델 목록을 물어본다.
 *
 * 모델 이름은 자주 바뀌어서 앱이 목록을 들고 있으면 금방 거짓말이 된다.
 * OpenAI 호환 제공자는 대부분 /models를 그대로 열어두므로 직접 물어본다.
 */
export async function listCompatModels(
  baseUrl: string,
  apiKey: string,
): Promise<string[]> {
  const url = `${trimSlash(baseUrl)}/models`
  const res = await send(url, { headers: { authorization: `Bearer ${apiKey}` } }, "제공자")
  if (!res.ok) throw await httpError(res, "제공자", null)

  const data = (await res.json()) as { data?: { id?: unknown }[] }
  return (data.data ?? [])
    .map((m) => (typeof m.id === "string" ? m.id : ""))
    .filter(Boolean)
    .sort()
}

/** tool 인자는 보통 JSON 문자열이지만, 객체로 그냥 주는 제공자도 있다 */
function parseArguments(raw: unknown): unknown | null {
  if (raw && typeof raw === "object") return raw
  if (typeof raw !== "string") return null

  const text = raw.trim()
  const start = text.indexOf("{")
  const finish = text.lastIndexOf("}")
  if (start === -1 || finish <= start) return null
  try {
    // 앞뒤에 ```json 같은 것이 붙어 오는 경우가 있어 중괄호 안만 읽는다
    return JSON.parse(text.slice(start, finish + 1))
  } catch {
    return null
  }
}

// ── 공통 ──────────────────────────────────────────────────────────

/** 네트워크 단계에서 죽은 것과 응답이 온 것을 갈라둔다 */
async function send(url: string, init: RequestInit, who: string): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e
    throw new FeedbackError(
      `${who}에 연결하지 못했어요. 주소와 네트워크를 확인해주세요. (브라우저가 막은 요청일 수도 있어요.)`,
      "network",
    )
  }
}

function noResult(truncated: boolean): FeedbackError {
  // 한도에 걸려 잘린 것이면 다시 눌러도 같은 자리에서 잘린다.
  // 무엇을 해야 하는지 말해주는 편이 낫다.
  return new FeedbackError(
    truncated
      ? "일기가 길어서 첨삭이 중간에 잘렸어요. 조금 나눠서 써보세요."
      : "첨삭 결과를 읽지 못했어요. 모델이 형식을 지키지 못했을 수 있어요 — 다시 시도하거나 다른 모델을 골라보세요.",
    "malformed",
  )
}

async function httpError(
  res: Response,
  who: string,
  workspaceId: string | null,
): Promise<FeedbackError> {
  const body = await res.text().catch(() => "")

  // 크레딧이 없다. 코드로 고칠 수 없는 것이므로 어디로 가야 하는지만
  // 정확히 말해준다. 구독료와 API 크레딧은 지갑이 다르다.
  if (body.includes("credit balance")) {
    return new FeedbackError(
      "이 계정의 API 크레딧이 부족해요. 콘솔에서 충전하면 바로 됩니다. (Claude 구독료와 API 크레딧은 별개예요.)",
      "billing",
    )
  }
  if (/quota|billing|insufficient/i.test(body) && res.status !== 401) {
    return new FeedbackError(
      `${who}가 한도·결제 문제로 거절했어요. ${apiMessage(body) ?? ""}`.trim(),
      "billing",
    )
  }
  // 키는 멀쩡한데 워크스페이스를 안 정한 경우. 400 본문에만 적혀 오므로
  // 여기서 가려내지 않으면 "Anthropic API 오류 (400)"이라는, 무엇을 해야
  // 하는지 알 수 없는 말만 남는다.
  if (body.includes("anthropic-workspace-id")) {
    return new FeedbackError(
      workspaceId
        ? `워크스페이스 ID(${workspaceId})를 이 키로는 쓸 수 없어요. 설정에서 다시 확인해주세요.`
        : "이 키는 계정에 매인 키라서 어느 워크스페이스로 쓸지 함께 알려줘야 해요. 설정 → Anthropic API 키에서 워크스페이스 ID를 넣어주세요.",
      "workspace",
    )
  }
  if (res.status === 401 || res.status === 403) {
    return new FeedbackError("API 키가 올바르지 않거나 권한이 없어요.", "auth")
  }
  if (res.status === 429) {
    return new FeedbackError(
      "요청이 너무 잦아요. 잠시 후 다시 시도해주세요. (무료 티어는 분당 요청 수가 적어요.)",
      "rate_limit",
    )
  }
  if (res.status === 404) {
    // 모델 이름이 낡아서 나는 경우가 대부분이다. 이름을 지어내지 말고
    // 제공자에게 물어보라고 알려준다 — 설정에 그 버튼이 있다.
    return new FeedbackError(
      `${who}에 그 모델이 없어요. 설정에서 “모델 목록 불러오기”를 눌러 지금 쓸 수 있는 이름을 골라주세요. ${apiMessage(body) ?? ""}`.trim(),
      "config",
    )
  }
  /*
   * 남은 것들. 예전에는 응답 본문을 통째로 붙여서 JSON 덩어리가 그대로
   * 화면에 나왔다. 안에 사람이 읽을 문장이 이미 들어 있으므로 그것만
   * 꺼내 쓴다. 모양이 다르면 그때만 원문 앞부분을 보여준다.
   */
  return new FeedbackError(
    `${who} 오류 (${res.status}). ${apiMessage(body) ?? body.slice(0, 200)}`,
    "server",
  )
}

/** 오류 본문에서 사람이 읽을 문장만 꺼낸다 */
function apiMessage(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } }
    const message = parsed.error?.message
    return typeof message === "string" && message ? message : null
  } catch {
    return null
  }
}

/**
 * 모델 출력은 스키마를 따르지만, 저장 전에 한 번 더 조인다.
 * 특히 category가 택소노미 밖으로 나가면 통계가 조용히 망가지므로
 * 여기서 반드시 걸러낸다.
 */
function normalize(input: unknown, originalText: string): RawFeedback {
  const raw = input as Record<string, unknown>
  const scores = (raw.scores ?? {}) as Record<string, unknown>

  const corrections = Array.isArray(raw.corrections) ? raw.corrections : []
  const upgrades = Array.isArray(raw.upgrades) ? raw.upgrades : []

  return {
    correctedText: str(raw.correctedText) || originalText,
    overallComment: str(raw.overallComment),
    praise: Array.isArray(raw.praise) ? raw.praise.map(str).filter(Boolean) : [],
    level: str(raw.level) || "B1",
    scores: {
      grammar: clampScore(scores.grammar),
      vocabulary: clampScore(scores.vocabulary),
      fluency: clampScore(scores.fluency),
    },
    corrections: corrections
      .map((c) => {
        const item = c as Record<string, unknown>
        const original = str(item.original)
        const corrected = str(item.corrected)
        if (!original || !corrected) return null
        return {
          original,
          corrected,
          category: CATEGORY_SLUGS.includes(str(item.category))
            ? str(item.category)
            : "word-choice",
          severity: (SEVERITIES as readonly string[]).includes(str(item.severity))
            ? (str(item.severity) as Severity)
            : "moderate",
          explanation: str(item.explanation),
          ...(str(item.tip) ? { tip: str(item.tip) } : {}),
        }
      })
      .filter((c): c is NonNullable<typeof c> => c !== null),
    upgrades: upgrades
      .map((u) => {
        const item = u as Record<string, unknown>
        return {
          original: str(item.original),
          better: str(item.better),
          note: str(item.note),
        }
      })
      .filter((u) => u.original && u.better),
  }
}

/** 제공자가 안 주거나 이상한 값을 주면 0으로 본다. 집계용이지 과금용이 아니다. */
function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : ""
}

function clampScore(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}
