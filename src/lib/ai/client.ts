"use client"

import type { RawFeedback } from "../types"
import { demoFeedback, isDemo } from "../demo/store"
import { FeedbackError, callProvider, type FeedbackInput } from "./call"
import { STORAGE_KEYS } from "../storageKeys"
import {
  getCompatBaseUrl,
  getCompatModel,
  getProvider,
  trimSlash,
  type ProviderId,
} from "./provider"
import { notifyStoredValueChanged } from "../browserStore"

/*
 * 호출부는 call.ts로 갔다. 부르는 화면들이 여기서 함께 가져다 쓰고 있었으므로
 * 그대로 내보낸다 — import 경로를 바꾸는 것은 이 변경과 아무 상관이 없다.
 */
export { FeedbackError, listCompatModels } from "./call"
export type { FeedbackInput, FeedbackInput as FeedbackRequest } from "./call"

/**
 * BYO(Bring Your Own) 키 방식.
 *
 * 사용자의 Anthropic 키는 브라우저 밖으로 나가지 않는다 — 우리 서버를
 * 거치지 않고 브라우저에서 api.anthropic.com으로 바로 간다. 그래서 서버에
 * 키를 저장할 일도, 유출될 일도 없다.
 *
 * 나중에 서버 프록시로 바꾸고 싶으면 이 파일의 requestFeedback 하나만
 * /api/feedback 호출로 갈아끼우면 된다. 나머지 코드는 손댈 게 없다.
 */

/**
 * 모델.
 *
 * 날짜 접미사가 붙지 않은 id를 쓴다 — 이쪽이 현재 세대를 가리킨다.
 * 첨삭은 하루 한 번, 200단어 남짓을 보는 일이라 요청 수가 적다. 그래서
 * 기본값을 가장 싼 쪽이 아니라 가장 꼼꼼한 쪽에 둔다. 문법을 잘못 짚으면
 * 그게 그대로 통계에 쌓여서 없는 약점을 만들어내기 때문이다.
 */
export const DEFAULT_MODEL = "claude-opus-5"

export const MODELS = [
  { id: "claude-opus-5", label: "Opus 5 — 가장 꼼꼼함 (추천)" },
  { id: "claude-sonnet-5", label: "Sonnet 5 — 균형" },
  { id: "claude-haiku-4-5", label: "Haiku 4.5 — 빠르고 저렴" },
]

const KEY_STORAGE = STORAGE_KEYS.apiKey
const MODEL_STORAGE = STORAGE_KEYS.model
const REMEMBER_STORAGE = STORAGE_KEYS.rememberKey
const WORKSPACE_STORAGE = STORAGE_KEYS.workspaceId

// ── 키 보관 ───────────────────────────────────────────────────────
// 기본값은 sessionStorage(탭 닫으면 사라짐). 사용자가 "이 기기에서 기억"을
// 켜면 localStorage로 옮긴다. 본인 기기에서의 편의와 안전 사이 선택은
// 사용자가 하게 둔다.

/** 제공자마다 키가 다르다 — 오가며 쓰다가 서로 지우지 않게 따로 둔다 */
const keyStorageFor = (provider: ProviderId) =>
  provider === "compat" ? STORAGE_KEYS.compatKey : KEY_STORAGE

/** 키가 들어 있는지만 알려준다 — 화면은 값 자체를 다시 보여줄 일이 없다. */
export function hasApiKey(provider: ProviderId = getProvider()): boolean {
  return getApiKey(provider) !== null
}

/**
 * 첨삭을 하려면 키를 먼저 받아야 하는 상태인가.
 *
 * 데모 모드는 모델을 부르지 않으므로 키가 필요 없다. 화면 쪽에서
 * `!getApiKey()`만 보고 판단하면, 데모로 둘러보는 사람이 "첨삭 실행"을
 * 눌렀을 때 있지도 않은 키를 내놓으라는 화면을 만난다.
 */
export function needsApiKey(): boolean {
  return !isDemo() && !hasApiKey()
}

export function getApiKey(provider: ProviderId = getProvider()): string | null {
  if (typeof window === "undefined") return null
  const storage = keyStorageFor(provider)
  return (
    window.sessionStorage.getItem(storage) ?? window.localStorage.getItem(storage)
  )
}

export function setApiKey(
  key: string,
  remember: boolean,
  provider: ProviderId = getProvider(),
): void {
  if (typeof window === "undefined") return
  const storage = keyStorageFor(provider)
  window.sessionStorage.removeItem(storage)
  window.localStorage.removeItem(storage)
  const store = remember ? window.localStorage : window.sessionStorage
  store.setItem(storage, key.trim())
  window.localStorage.setItem(REMEMBER_STORAGE, remember ? "1" : "0")
  notifyStoredValueChanged()
}

export function clearApiKey(provider: ProviderId = getProvider()): void {
  if (typeof window === "undefined") return
  const storage = keyStorageFor(provider)
  window.sessionStorage.removeItem(storage)
  window.localStorage.removeItem(storage)
  notifyStoredValueChanged()
}

/**
 * "이 기기에서 기억"을 켜고 끈다.
 * 예전에는 이 체크박스가 저장 버튼을 누를 때까지 아무 일도 하지 않아서,
 * 이미 키를 넣어둔 사람이 껐다 켜도 키는 원래 자리에 그대로 있었다.
 * 이제 켜는 즉시 키를 옮긴다.
 */
export function rememberKeyOnThisDevice(remember: boolean): void {
  if (typeof window === "undefined") return
  // 넣어둔 키가 둘일 수 있다. 한쪽만 옮기면 제공자를 바꾼 순간
  // 껐다고 생각한 키가 기기에 남아 있게 된다.
  let moved = false
  for (const provider of ["anthropic", "compat"] as const) {
    const key = getApiKey(provider)
    if (!key) continue
    setApiKey(key, remember, provider)
    moved = true
  }
  if (moved) return
  window.localStorage.setItem(REMEMBER_STORAGE, remember ? "1" : "0")
  notifyStoredValueChanged()
}

export function isKeyRemembered(): boolean {
  if (typeof window === "undefined") return false
  return window.localStorage.getItem(REMEMBER_STORAGE) === "1"
}

// ── 워크스페이스 ──────────────────────────────────────────────────
/*
 * 콘솔에서 발급하는 키에는 두 종류가 있다.
 *
 * 워크스페이스에 매인 키는 어디로 청구할지가 키 자체에 적혀 있어서 그냥
 * 쓰면 된다. 반면 사람 계정에 매인 키(identity-linked)는 여러 워크스페이스에
 * 걸쳐 있어서, 이번 요청이 어느 워크스페이스의 몫인지 헤더로 알려줘야 한다.
 * 안 보내면 400과 함께 "anthropic-workspace-id is required"가 돌아온다.
 *
 * 값은 비밀이 아니다 — 키가 없으면 아무것도 못 한다. 그래서 기기에 그냥 둔다.
 */

export function getWorkspaceId(): string | null {
  if (typeof window === "undefined") return null
  return window.localStorage.getItem(WORKSPACE_STORAGE)?.trim() || null
}

export function setWorkspaceId(id: string): void {
  if (typeof window === "undefined") return
  const value = id.trim()
  if (value) window.localStorage.setItem(WORKSPACE_STORAGE, value)
  else window.localStorage.removeItem(WORKSPACE_STORAGE)
  notifyStoredValueChanged()
}

export function getModel(): string {
  if (typeof window === "undefined") return DEFAULT_MODEL
  const stored = window.localStorage.getItem(MODEL_STORAGE)
  // 예전에 고른 모델이 목록에서 빠졌을 수 있다(세대 교체). 그대로 보내면
  // 첨삭이 404로 죽으므로, 모르는 값이면 기본값으로 돌아간다.
  return MODELS.some((m) => m.id === stored) ? stored! : DEFAULT_MODEL
}

export function setModel(model: string): void {
  if (typeof window === "undefined") return
  window.localStorage.setItem(MODEL_STORAGE, model)
  notifyStoredValueChanged()
}

// ── 호출 ──────────────────────────────────────────────────────────

/**
 * 내 키로 첨삭을 부탁한다.
 *
 * 학원 학생은 이 길로 오지 않는다 — 학원 키는 브라우저에 내려오지 않으므로
 * /api/feedback을 거친다. 어느 길로 갈지는 부르는 화면이 정한다.
 */
export async function requestFeedback(
  args: FeedbackInput,
): Promise<{ feedback: RawFeedback; model: string }> {
  if (isDemo()) {
    // 첨삭이 도는 느낌은 살리되 실제 요청은 보내지 않는다.
    await new Promise((r) => setTimeout(r, 900))
    return { feedback: demoFeedback(args.text), model: "demo" }
  }

  const provider = getProvider()
  const apiKey = getApiKey(provider)
  if (!apiKey) {
    throw new FeedbackError(
      provider === "compat"
        ? "제공자 API 키가 설정되지 않았어요."
        : "Anthropic API 키가 설정되지 않았어요.",
      "no_key",
    )
  }

  if (provider === "compat") {
    const baseUrl = trimSlash(getCompatBaseUrl())
    const model = getCompatModel()
    if (!baseUrl || !model) {
      // 키는 있는데 어디로 보낼지가 없다. 키 입력창을 다시 띄우면 엉뚱한
      // 곳을 고치게 되므로 설정으로 보낸다.
      throw new FeedbackError("제공자 주소와 모델을 먼저 설정해주세요.", "config")
    }
    return callProvider({ provider, apiKey, model, baseUrl }, args)
  }

  return callProvider(
    { provider, apiKey, model: getModel(), workspaceId: getWorkspaceId() },
    args,
  )
}
