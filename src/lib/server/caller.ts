import "server-only"

import type { NextRequest } from "next/server"
import { ORG_ID, type Role } from "../org"
import { admin } from "./admin"

/**
 * 요청을 보낸 사람이 누구인가.
 *
 * 규칙이 막아주지 않는 곳에서 일하므로 여기서 확인하는 것이 전부다. 모든
 * 라우트의 첫 줄이 이것이다.
 *
 * 믿는 것은 토큰 하나뿐이다. 프로필 문서의 orgId·role은 학생이 고칠 수
 * 있으므로 서버는 보지도 않는다 — 그 필드는 첫 로그인에 토큰이 아직 비어
 * 있을 때 화면이 쓰는 보조 신호일 뿐이다.
 */

export class CallerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = "CallerError"
  }
}

export interface Caller {
  uid: string
  orgId: string
  role: Role
  /** 학생이면 담당 선생님. 콘솔이 "내 학생인가"를 물을 때 쓴다. */
  teacherUid: string | null
  classId: string | null
}

function bearer(req: NextRequest): string {
  const header = req.headers.get("authorization") ?? ""
  const [scheme, token] = header.split(" ")
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw new CallerError("로그인이 필요해요.", 401)
  }
  return token
}

/**
 * 토큰을 검증하고 학원의 자리를 읽어온다.
 *
 * 역할은 토큰에서, 반과 담당 선생님은 members 문서에서 가져온다. 역할까지
 * 문서에서 읽지 않는 이유는 그 문서가 설령 잘못 쓰여도 토큰이 맞으면
 * 권한 판정은 흔들리지 않아야 하기 때문이다.
 */
export async function requireCaller(req: NextRequest): Promise<Caller> {
  const { auth, db } = admin()

  let decoded: Awaited<ReturnType<typeof auth.verifyIdToken>>
  try {
    // checkRevoked: 내보낸 학생의 토큰이 만료될 때까지 살아 있으면 곤란하다.
    decoded = await auth.verifyIdToken(bearer(req), true)
  } catch (e) {
    const code = (e as { code?: string }).code ?? ""
    // 왜 거절했는지는 서버 로그에만 남긴다. 학생에게는 할 수 있는 일만 말한다.
    console.error(`[auth] 토큰 거절 ${code}: ${(e as Error).message}`)
    if (code.includes("revoked") || code.includes("disabled")) {
      throw new CallerError("계정이 중지됐어요. 선생님에게 문의해주세요.", 403)
    }
    throw new CallerError("로그인이 만료됐어요. 다시 들어와주세요.", 401)
  }

  const orgId = typeof decoded.orgId === "string" ? decoded.orgId : null
  const role = decoded.role === "student" || decoded.role === "teacher" ? decoded.role : null

  if (!orgId || !role) {
    /*
     * 개인 사용자다. 학원 기능을 쓸 수 없는 것이 맞지만, 안내는 분명해야
     * 한다 — 방금 발급받아 처음 로그인한 학생도 여기로 온다(토큰이 아직
     * 역할을 모른다). 그 경우 한 번 다시 들어오면 풀린다.
     */
    throw new CallerError(
      "학원 계정이 아니에요. 방금 계정을 받으셨다면 한 번 나갔다 다시 들어와주세요.",
      403,
    )
  }

  const member = await db.doc(`orgs/${orgId}/members/${decoded.uid}`).get()
  if (!member.exists) {
    throw new CallerError("학원 명부에 없어요. 선생님에게 문의해주세요.", 403)
  }
  if (member.get("active") === false) {
    throw new CallerError("지금은 쓸 수 없는 계정이에요. 선생님에게 문의해주세요.", 403)
  }

  return {
    uid: decoded.uid,
    orgId,
    role,
    teacherUid: (member.get("teacherUid") as string | null) ?? null,
    classId: (member.get("classId") as string | null) ?? null,
  }
}

/** 지금은 학원이 하나다. 남의 학원을 가리키는 요청은 받지 않는다. */
export function sameOrg(caller: Caller): boolean {
  return caller.orgId === ORG_ID
}
