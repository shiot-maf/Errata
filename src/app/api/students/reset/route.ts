import type { NextRequest } from "next/server"
import { resetStudent } from "@/lib/server/roster"
import { serve } from "@/lib/server/route"
import { CallerError } from "@/lib/server/caller"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * 비밀번호 재발급.
 *
 * 학생 주소는 받지 않는 주소라 재설정 메일이 갈 곳이 없다. 잊어버린
 * 비밀번호는 선생님이 새로 찍어 건네는 수밖에 없다.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { uid?: unknown }
  const uid = typeof body.uid === "string" ? body.uid.trim() : ""
  return serve(req, (db, caller, auth) => {
    if (!uid) throw new CallerError("어느 학생인지 알려주세요.", 400)
    return resetStudent(db, auth, caller, uid)
  })
}
