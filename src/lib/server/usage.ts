import "server-only"

import type { Firestore } from "firebase-admin/firestore"
import { monthKey } from "../org"
import { toDateKey } from "../dates"
import { DAILY_LIMIT, MONTHLY_LIMIT } from "./academy"

/**
 * 몇 번 불렀는가.
 *
 * 이 카운터가 학생 문서에 있었다면 학생이 0으로 되돌릴 수 있다. 그래서
 * usage/** 는 규칙에서 클라이언트를 읽기조차 막아뒀다. 오직 서버만 만진다.
 *
 * 한 달치를 문서 하나에 담는다. 하루치는 그 안의 map으로 들고 간다 — 길어야
 * 31칸이라 문서 하나에 넉넉하고, 하루 한도와 월 한도를 한 번 읽어 둘 다
 * 판정할 수 있다. 날짜마다 문서를 만들면 월 합계를 내려고 31번 읽어야 한다.
 */

export class LimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "LimitError"
  }
}

export interface Reservation {
  /** 이번 달 남은 횟수 (이번 것을 뺀 뒤) */
  monthlyLeft: number
  /** 오늘 남은 횟수 */
  dailyLeft: number
}

/**
 * 한 번 쓸 자리를 미리 잡아둔다.
 *
 * 모델을 부르기 *전에* 잡는 이유. 끝나고 세면 동시에 열 번 누른 요청이
 * 전부 통과한다 — 각자 "아직 0번"을 읽기 때문이다. 트랜잭션으로 먼저
 * 올려두면 그 창이 닫힌다.
 */
export async function reserve(db: Firestore, uid: string): Promise<Reservation> {
  const month = monthKey()
  const today = toDateKey(new Date())
  const ref = db.doc(`usage/${uid}/months/${month}`)

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const calls = (snap.get("calls") as number | undefined) ?? 0
    const days = ((snap.get("days") as Record<string, number> | undefined) ?? {})
    const todayCalls = days[today] ?? 0

    if (calls >= MONTHLY_LIMIT) {
      throw new LimitError(
        `이번 달 첨삭 횟수를 다 썼어요 (${MONTHLY_LIMIT}회). 선생님에게 문의해주세요.`,
      )
    }
    if (todayCalls >= DAILY_LIMIT) {
      throw new LimitError(
        `오늘 첨삭은 ${DAILY_LIMIT}번까지예요. 내일 다시 받을 수 있어요.`,
      )
    }

    tx.set(
      ref,
      {
        uid,
        month,
        calls: calls + 1,
        days: { ...days, [today]: todayCalls + 1 },
        updatedAt: Date.now(),
      },
      { merge: true },
    )

    return {
      monthlyLeft: MONTHLY_LIMIT - calls - 1,
      dailyLeft: DAILY_LIMIT - todayCalls - 1,
    }
  })
}

/**
 * 잡아둔 자리를 돌려놓는다.
 *
 * 모델이 거절했거나 네트워크에서 죽은 경우다. 돈이 나가지 않았는데 횟수만
 * 깎이면, 제공자 장애 한 번에 학생의 하루치가 사라진다.
 */
export async function release(db: Firestore, uid: string): Promise<void> {
  const month = monthKey()
  const today = toDateKey(new Date())
  const ref = db.doc(`usage/${uid}/months/${month}`)

  await db
    .runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) return
      const calls = (snap.get("calls") as number | undefined) ?? 0
      const days = ((snap.get("days") as Record<string, number> | undefined) ?? {})
      tx.set(
        ref,
        {
          calls: Math.max(0, calls - 1),
          days: { ...days, [today]: Math.max(0, (days[today] ?? 0) - 1) },
        },
        { merge: true },
      )
    })
    // 돌려놓기에 실패해도 요청 자체는 이미 실패했다. 여기서 또 던지면
    // 학생은 원래 이유 대신 엉뚱한 말을 듣는다.
    .catch(() => {})
}

/** 쓴 토큰을 적어둔다. 돈이 어디로 갔는지 보려는 것이다. */
export async function recordTokens(
  db: Firestore,
  uid: string,
  tokens: { in: number; out: number },
): Promise<void> {
  if (!tokens.in && !tokens.out) return
  const ref = db.doc(`usage/${uid}/months/${monthKey()}`)
  await db
    .runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      tx.set(
        ref,
        {
          tokensIn: ((snap.get("tokensIn") as number | undefined) ?? 0) + tokens.in,
          tokensOut: ((snap.get("tokensOut") as number | undefined) ?? 0) + tokens.out,
        },
        { merge: true },
      )
    })
    .catch(() => {})
}
