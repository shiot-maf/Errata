import type { NextRequest } from "next/server"
import { classRoster } from "@/lib/server/console"
import { numberParam, requireParam, serve } from "@/lib/server/route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * 반 하나의 명부.
 *
 * 선생님이 남의 문서를 읽는 유일한 길이다(설계 노트 구멍 3). 규칙은 이
 * 경로를 모른다 — 서버가 Admin SDK로 읽고, 맡은 반인지는 여기서 본다.
 */
export async function GET(req: NextRequest) {
  return serve(req, (db, caller) =>
    classRoster(db, caller, requireParam(req, "classId"), numberParam(req, "days", 30)),
  )
}
