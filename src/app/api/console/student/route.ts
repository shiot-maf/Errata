import type { NextRequest } from "next/server"
import { studentReport } from "@/lib/server/console"
import { numberParam, requireParam, serve } from "@/lib/server/route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** 학생 한 명의 일기와 실수. 담당 학생이 아니면 없는 것과 같게 답한다. */
export async function GET(req: NextRequest) {
  return serve(req, (db, caller) =>
    studentReport(db, caller, requireParam(req, "uid"), numberParam(req, "days", 30)),
  )
}
