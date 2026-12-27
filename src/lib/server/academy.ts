import "server-only"

import { COMPAT_PRESETS, trimSlash, type ProviderId } from "../ai/presets"
import type { CallConfig } from "../ai/call"
import { ServerConfigError } from "./admin"

/**
 * 학원 키와 한도.
 *
 * 학원 키가 브라우저에 내려가면 그건 이미 학원 키가 아니다. 그래서
 * NEXT_PUBLIC_ 이 붙은 이름은 여기에 하나도 없다 — 붙는 순간 번들에 실린다.
 */

/**
 * 한도. 환경변수로 덮을 수 있다.
 *
 * 숫자의 근거: 20명 × 주 2편이면 월 160편쯤이고, 한 명이 하루 다섯 번을
 * 넘길 일은 거의 없다. 넘긴다면 쓰는 게 아니라 누르고 있는 것이다.
 * 무엇보다 이 둘이 없으면 학원 카드가 열려 있는 것과 같다.
 */
export const DAILY_LIMIT = Number(process.env.ACADEMY_DAILY_LIMIT ?? 5)
export const MONTHLY_LIMIT = Number(process.env.ACADEMY_MONTHLY_LIMIT ?? 400)

/** 이만큼은 써야 첨삭을 받는다. 한 줄 쓰고 제출로 만드는 것을 막는다. */
export const MIN_WORDS = Number(process.env.ACADEMY_MIN_WORDS ?? 20)

/** 너무 긴 글은 모델이 중간에 자른다. 자르느니 돌려보낸다. */
export const MAX_WORDS = Number(process.env.ACADEMY_MAX_WORDS ?? 1200)

/** 프롬프트에 실어 보낼 지난 실수의 개수. 서버가 직접 읽는다. */
export const HISTORY_SIZE = 60

/**
 * 학원이 쓰는 제공자 설정.
 *
 * 개인 사용자의 설정(브라우저 localStorage)과는 아무 상관이 없다. 학생이
 * 무엇을 골라놨든 학원 첨삭은 여기 적힌 곳으로만 간다.
 */
export function academyConfig(): CallConfig {
  const apiKey = process.env.ACADEMY_API_KEY?.trim()
  if (!apiKey) {
    throw new ServerConfigError(
      "ACADEMY_API_KEY 가 없어요. 학원 첨삭을 부를 수 없습니다.",
    )
  }

  const raw = process.env.ACADEMY_PROVIDER?.trim() || "anthropic"
  const provider: ProviderId = raw === "compat" ? "compat" : "anthropic"

  if (provider === "compat") {
    /*
     * 주소는 프리셋 이름으로도 받는다. "gemini"라고 적을 수 있으면 선생님이
     * 긴 주소를 환경변수에 옮겨 적다가 틀릴 일이 없다.
     */
    const given = process.env.ACADEMY_BASE_URL?.trim() ?? ""
    const preset = COMPAT_PRESETS.find((p) => p.id === given)
    const baseUrl = trimSlash(preset?.baseUrl ?? given)
    const model = process.env.ACADEMY_MODEL?.trim() || preset?.model || ""

    if (!baseUrl || !model) {
      throw new ServerConfigError(
        "ACADEMY_BASE_URL 과 ACADEMY_MODEL 이 필요해요. " +
          `주소 대신 프리셋 이름도 됩니다: ${COMPAT_PRESETS.map((p) => p.id).join(", ")}`,
      )
    }
    return { provider, apiKey, model, baseUrl }
  }

  return {
    provider,
    apiKey,
    model: process.env.ACADEMY_MODEL?.trim() || "claude-haiku-5-5",
    workspaceId: process.env.ACADEMY_WORKSPACE_ID?.trim() || null,
  }
}
