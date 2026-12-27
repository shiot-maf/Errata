"use client"

import { auth } from "../firebase/client"
import { appUrl } from "../basePath"
import { FeedbackError } from "./call"
import type { RawFeedback } from "../types"

/**
 * 학원 첨삭을 부탁한다.
 *
 * 개인 사용자와 다른 점은 셋이다.
 *   - 키가 없다. 학원 키는 서버에만 있다.
 *   - 보내는 것이 entryId 하나다. 본문도 이력도 서버가 직접 읽는다.
 *   - 결과를 받아만 온다. 쓰는 것은 서버가 이미 끝냈다.
 *
 * 마지막 것이 중요하다. 돌아온 결과를 화면이 다시 저장하면 안 된다 —
 * 규칙이 거절하기도 하거니와, 통과한다면 그게 바로 구멍 4다.
 */
export async function requestAcademyFeedback(
  entryId: string,
  signal?: AbortSignal,
): Promise<{ feedback: RawFeedback; model: string }> {
  /*
   * 토큰을 강제로 새로 받는다. 방금 발급받은 계정은 역할이 실리지 않은
   * 토큰을 들고 있고, 그대로 보내면 서버가 "학원 계정이 아니에요"로
   * 거절한다. 캐시된 토큰은 한 시간까지 묵을 수 있다.
   */
  const user = auth.currentUser
  if (!user) throw new FeedbackError("로그인이 풀렸어요. 다시 들어와주세요.", "auth")
  const token = await user.getIdToken(true)

  let res: Response
  try {
    res = await fetch(appUrl("/api/feedback"), {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ entryId }),
    })
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e
    throw new FeedbackError("서버에 연결하지 못했어요. 잠시 후 다시 시도해주세요.", "network")
  }

  const data = (await res.json().catch(() => ({}))) as {
    error?: string
    feedback?: RawFeedback
    model?: string
  }

  if (!res.ok) {
    throw new FeedbackError(data.error ?? "첨삭을 받지 못했어요.", kindFor(res.status))
  }
  if (!data.feedback) {
    throw new FeedbackError("첨삭 결과를 읽지 못했어요.", "malformed")
  }

  return { feedback: data.feedback, model: data.model ?? "academy" }
}

/** 서버가 준 상태 코드를 화면이 아는 갈래로 옮긴다. */
function kindFor(status: number): ConstructorParameters<typeof FeedbackError>[1] {
  if (status === 401) return "auth"
  if (status === 403) return "auth"
  if (status === 429) return "rate_limit"
  if (status === 422) return "malformed"
  if (status === 503) return "config"
  return "server"
}
