import type { NextRequest } from "next/server"
import { listClasses } from "@/lib/server/console"
import { serve } from "@/lib/server/route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** 선생님이 맡은 반 목록. 콘솔의 첫 화면. */
export async function GET(req: NextRequest) {
  return serve(req, async (db, caller) => ({ classes: await listClasses(db, caller) }))
}
