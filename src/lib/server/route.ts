import "server-only"

import { NextResponse, type NextRequest } from "next/server"
import { admin, ServerConfigError } from "./admin"
import { CallerError, requireCaller, type Caller } from "./caller"

/**
 * 라우트 앞뒤의 같은 일.
 *
 * 모든 엔드포인트의 첫 줄이 토큰 검증이고, 마지막 줄이 오류를 사람 말로
 * 바꾸는 일이다. 라우트마다 적으면 어느 하나에서 빠뜨리는 날이 온다 —
 * 빠뜨린 쪽이 하필 권한 검사이면 조용히 열린다.
 *
 * 설정 오류(키가 없다, 서비스 계정이 깨졌다)는 학생에게도 선생님에게도
 * 보여줄 것이 아니다. 서버 로그에만 남기고 "선생님에게 알려주세요"로
 * 바꾼다 — 사용자가 할 수 있는 일이 그것뿐이다.
 */
export async function serve<T>(
  req: NextRequest,
  run: (
    db: FirebaseFirestore.Firestore,
    caller: Caller,
    auth: ReturnType<typeof admin>["auth"],
  ) => Promise<T>,
): Promise<NextResponse> {
  try {
    const { db, auth } = admin()
    const caller = await requireCaller(req)
    return NextResponse.json(await run(db, caller, auth))
  } catch (e) {
    if (e instanceof CallerError) {
      return NextResponse.json({ error: e.message }, { status: e.status })
    }
    if (e instanceof ServerConfigError) {
      console.error(`[config] ${e.message}`)
      return NextResponse.json(
        { error: "서버 설정이 끝나지 않았어요. 선생님에게 알려주세요." },
        { status: 500 },
      )
    }
    console.error(`[route] ${(e as Error).message}`)
    return NextResponse.json({ error: "지금은 읽을 수 없어요. 잠시 후 다시 시도해주세요." }, { status: 500 })
  }
}

/** ?days=30 처럼 숫자 하나를 받아온다. 없거나 엉터리면 기본값. */
export function numberParam(req: NextRequest, name: string, fallback: number): number {
  const raw = req.nextUrl.searchParams.get(name)
  const n = raw === null ? NaN : Number(raw)
  return Number.isFinite(n) ? n : fallback
}

/** 필수 문자열 하나. 없으면 400. */
export function requireParam(req: NextRequest, name: string): string {
  const raw = req.nextUrl.searchParams.get(name)?.trim()
  if (!raw) throw new CallerError(`${name}이(가) 필요해요.`, 400)
  return raw
}
