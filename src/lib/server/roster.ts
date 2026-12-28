import "server-only"

import type { Auth } from "firebase-admin/auth"

import { CallerError, type Caller } from "./caller"
import type { IssueResult } from "./console.types"
import { requireOwnClass, requireTeacher } from "./console"
import {
  checkStudents,
  issueStudent,
  patchMember,
  resetStudentPassword,
  type MemberPatch,
  type NewStudent,
} from "./students"

/**
 * 선생님이 계정을 다루는 길.
 *
 * 절차 자체는 students.ts에 있다(발급 스크립트와 공유한다). 여기서 하는
 * 일은 "이 요청을 해도 되는 사람인가"를 보는 것뿐이다 — 선생님인가, 자기
 * 반인가, 자기 학생인가.
 */

type Db = FirebaseFirestore.Firestore

/**
 * 한 번에 받는 인원.
 *
 * 한 반이 스물 남짓이니 넉넉하다. 상한을 두는 이유는 실수로 붙여넣은 수백
 * 줄이 그대로 계정 수백 개가 되는 것을 막기 위해서다 — 되돌리려면 하나씩
 * 지워야 한다.
 */
const BATCH_MAX = 40

/** 선생님이 보낸 것을 믿지 않고 하나씩 본다. */
export function readIssueBody(body: unknown): { classId: string; students: NewStudent[] } {
  const b = (body ?? {}) as Record<string, unknown>

  const classId = typeof b.classId === "string" ? b.classId.trim() : ""
  if (!classId) throw new CallerError("어느 반에 넣을지 골라주세요.", 400)

  const raw = Array.isArray(b.students) ? b.students : []
  const students = raw.map((s) => {
    const row = (s ?? {}) as Record<string, unknown>
    return {
      name: typeof row.name === "string" ? row.name : "",
      handle: typeof row.handle === "string" ? row.handle : "",
    }
  })

  if (students.length === 0) throw new CallerError("발급할 학생이 없어요.", 400)
  if (students.length > BATCH_MAX) {
    throw new CallerError(`한 번에 ${BATCH_MAX}명까지예요. (지금 ${students.length}명)`, 400)
  }

  // 형식은 전부 먼저 본다. 절반 만들고 멈추면 누가 됐는지 알 수 없다.
  const problems = checkStudents(students)
  if (problems.length) throw new CallerError(problems.join("\n"), 400)

  return { classId, students }
}

export async function issueStudents(
  db: Db,
  auth: Auth,
  caller: Caller,
  input: { classId: string; students: NewStudent[] },
): Promise<IssueResult> {
  requireTeacher(caller)
  const room = await requireOwnClass(db, caller, input.classId)

  /*
   * 담당 선생님은 반 문서에서 가져온다. 요청한 사람이 아니라 — 둘은 지금
   * 같지만, 나중에 부담임이 생기면 학생이 엉뚱한 사람에게 붙는다.
   */
  const seat = {
    orgId: caller.orgId,
    classId: input.classId,
    teacherUid: (room.teacherUid as string) ?? caller.uid,
  }

  /*
   * 한 명씩 차례로 만든다. 한꺼번에 던지면 Firebase가 속도 제한으로
   * 몇 개를 떨구는데, 어느 것이 떨어졌는지 알기 어렵다.
   */
  const result: IssueResult = { issued: [], failed: [] }
  for (const student of input.students) {
    try {
      result.issued.push(await issueStudent(auth, db, student, seat))
    } catch (e) {
      result.failed.push(`${student.name}: ${(e as Error).message}`)
    }
  }
  return result
}

/**
 * 내 학생인가. 아니면 없는 것과 같게 답한다.
 *
 * 선생님 계정을 먼저 가려낸다. 소유 검사를 먼저 하면 선생님은 자기 명부
 * 문서의 teacherUid가 비어 있어서 "그런 학생이 없어요"로 떨어지고, 아래
 * 안내는 영영 닿지 않는 코드가 된다. 같은 학원의 누가 선생님인지는
 * 선생님끼리 숨길 것이 아니다.
 */
async function requireOwnStudent(db: Db, caller: Caller, uid: string) {
  const doc = await db.doc(`orgs/${caller.orgId}/members/${uid}`).get()
  if (doc.exists && doc.get("role") === "teacher") {
    throw new CallerError("선생님 계정은 여기서 다루지 않아요.", 400)
  }
  if (!doc.exists || doc.get("teacherUid") !== caller.uid) {
    throw new CallerError("그런 학생이 없어요.", 404)
  }
  return doc
}

export async function resetStudent(
  db: Db,
  auth: Auth,
  caller: Caller,
  uid: string,
): Promise<{ name: string; handle: string; email: string; password: string }> {
  requireTeacher(caller)
  const member = await requireOwnStudent(db, caller, uid)

  const handle = (member.get("handle") as string) ?? ""
  const user = await auth.getUser(uid)
  const password = await resetStudentPassword(auth, uid)

  console.error(`[roster] ${caller.uid}가 ${uid}의 비밀번호를 다시 냈습니다.`)
  return {
    name: (member.get("name") as string) ?? "",
    handle,
    email: user.email ?? "",
    password,
  }
}

export function readPatch(body: unknown): { uid: string; patch: MemberPatch } {
  const b = (body ?? {}) as Record<string, unknown>

  const uid = typeof b.uid === "string" ? b.uid.trim() : ""
  if (!uid) throw new CallerError("어느 학생인지 알려주세요.", 400)

  const patch: MemberPatch = {}
  if (typeof b.name === "string") {
    const name = b.name.trim()
    if (!name) throw new CallerError("이름이 비었어요.", 400)
    if (name.length > 40) throw new CallerError("이름은 40자까지예요.", 400)
    patch.name = name
  }
  if (typeof b.active === "boolean") patch.active = b.active
  if (typeof b.classId === "string" || b.classId === null) {
    patch.classId = (b.classId as string | null)?.trim() || null
  }

  if (Object.keys(patch).length === 0) throw new CallerError("고칠 것이 없어요.", 400)
  return { uid, patch }
}

export async function updateStudent(
  db: Db,
  auth: Auth,
  caller: Caller,
  uid: string,
  patch: MemberPatch,
): Promise<{ ok: true }> {
  requireTeacher(caller)
  await requireOwnStudent(db, caller, uid)

  // 반을 옮긴다면 그 반도 내 반이어야 한다.
  if (patch.classId) await requireOwnClass(db, caller, patch.classId)

  await patchMember(db, auth, caller.orgId, uid, patch)
  return { ok: true }
}
