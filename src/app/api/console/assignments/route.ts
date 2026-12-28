import type { NextRequest } from "next/server"
import { listAssignments } from "@/lib/server/assignments"
import { requireParam, serve } from "@/lib/server/route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** 한 반의 과제 목록과 제출 수. */
export async function GET(req: NextRequest) {
  return serve(req, async (db, caller) => ({
    assignments: await listAssignments(db, caller, requireParam(req, "classId")),
  }))
}
