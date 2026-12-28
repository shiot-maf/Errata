import type { NextRequest } from "next/server"
import { assignmentBoard } from "@/lib/server/assignments"
import { requireParam, serve } from "@/lib/server/route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** 과제 하나의 현황판 — 반 학생이 한 줄씩. */
export async function GET(req: NextRequest) {
  return serve(req, (db, caller) => assignmentBoard(db, caller, requireParam(req, "id")))
}
