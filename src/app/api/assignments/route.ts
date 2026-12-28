import type { NextRequest } from "next/server"
import { createAssignment, deleteAssignment, readNewAssignment } from "@/lib/server/assignments"
import { requireParam, serve } from "@/lib/server/route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** 과제를 낸다. 반 전체에 쓰는 일이라 서버만 한다. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  return serve(req, (db, caller) =>
    createAssignment(db, caller, readNewAssignment(body)),
  )
}

/** 잘못 낸 과제를 거둔다. 이미 낸 일기와 채점 증거는 그대로 남는다. */
export async function DELETE(req: NextRequest) {
  return serve(req, async (db, caller) => {
    await deleteAssignment(db, caller, requireParam(req, "id"))
    return { ok: true }
  })
}
