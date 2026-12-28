import type { NextRequest } from "next/server"
import { issueStudents, readIssueBody, readPatch, updateStudent } from "@/lib/server/roster"
import { serve } from "@/lib/server/route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** 학생 계정을 발급한다. 임시 비밀번호는 여기서 한 번만 돌아온다. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  return serve(req, (db, caller, auth) =>
    issueStudents(db, auth, caller, readIssueBody(body)),
  )
}

/** 이름을 고치고, 반을 옮기고, 명부에서 내린다. */
export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  return serve(req, (db, caller, auth) => {
    const { uid, patch } = readPatch(body)
    return updateStudent(db, auth, caller, uid, patch)
  })
}
