import "server-only"

import { CallerError, type Caller } from "./caller"
import { requireTeacher } from "./console"
import { MAX_WORDS, MIN_WORDS } from "./academy"
import type { AssignmentRow, BoardRow, BoardReport } from "./console.types"

/**
 * 과제.
 *
 * 과제가 없으면 "누가 냈나"를 물을 수 없다. 날짜만으로는 가를 수 없기
 * 때문이다 — 마감이 금요일인 과제에 목요일 일기를 쓴 학생과, 그냥 일기를
 * 쓴 학생이 똑같이 보인다(설계 노트 구멍 1).
 *
 * 과제를 내는 것은 반 전체에 쓰는 일이라 서버만 한다. 규칙에서
 * orgs/**는 누구에게도 쓰기가 열려 있지 않다.
 */

type Db = FirebaseFirestore.Firestore

const TITLE_MAX = 80

export interface NewAssignment {
  classId: string
  title: string
  dueAt: number
  minWords: number
}

/** 선생님이 보낸 것을 믿지 않고 하나씩 본다. */
export function readNewAssignment(body: unknown): NewAssignment {
  const b = (body ?? {}) as Record<string, unknown>

  const classId = typeof b.classId === "string" ? b.classId.trim() : ""
  if (!classId) throw new CallerError("어느 반의 과제인지 골라주세요.", 400)

  const title = typeof b.title === "string" ? b.title.trim() : ""
  if (!title) throw new CallerError("과제 제목을 적어주세요.", 400)
  if (title.length > TITLE_MAX) {
    throw new CallerError(`제목은 ${TITLE_MAX}자까지예요.`, 400)
  }

  const dueAt = Number(b.dueAt)
  if (!Number.isFinite(dueAt)) throw new CallerError("마감 시각을 골라주세요.", 400)
  if (dueAt <= Date.now()) throw new CallerError("마감이 이미 지났어요.", 400)

  /*
   * 최소 분량은 프록시의 한계 안에서만 받는다. 과제가 1200단어를 요구하는데
   * 프록시가 그 길이를 거절하면, 학생은 조건을 다 채우고도 제출할 수 없는
   * 과제를 받게 된다.
   */
  const asked = Number(b.minWords)
  const minWords = Number.isFinite(asked)
    ? Math.min(Math.max(Math.trunc(asked), MIN_WORDS), MAX_WORDS)
    : MIN_WORDS

  return { classId, title, dueAt, minWords }
}

async function requireOwnClass(db: Db, caller: Caller, classId: string): Promise<void> {
  const room = await db.doc(`orgs/${caller.orgId}/classes/${classId}`).get()
  if (!room.exists || room.get("teacherUid") !== caller.uid) {
    throw new CallerError("그런 반이 없어요.", 404)
  }
}

export async function createAssignment(
  db: Db,
  caller: Caller,
  input: NewAssignment,
): Promise<AssignmentRow> {
  requireTeacher(caller)
  await requireOwnClass(db, caller, input.classId)

  const ref = db.collection(`orgs/${caller.orgId}/assignments`).doc()
  const doc = { ...input, teacherUid: caller.uid, createdAt: Date.now() }
  await ref.set(doc)

  return { id: ref.id, ...input, submitted: 0, late: 0, students: 0 }
}

export async function deleteAssignment(db: Db, caller: Caller, id: string): Promise<void> {
  requireTeacher(caller)
  const ref = db.doc(`orgs/${caller.orgId}/assignments/${id}`)
  const doc = await ref.get()
  if (!doc.exists) throw new CallerError("그런 과제가 없어요.", 404)
  await requireOwnClass(db, caller, doc.get("classId") as string)

  /*
   * 이미 낸 일기는 건드리지 않는다. 학생의 글이고, 채점 증거도 그대로
   * 남는다 — 과제를 지운다고 쓴 글이 없던 일이 되면 안 된다. 현황판에서
   * 사라질 뿐이다.
   */
  await ref.delete()
}

/** 채점 증거를 선생님 단위로 한 번에. console.ts와 같은 이유로 조건은 하나뿐이다. */
async function gradings(db: Db, teacherUid: string) {
  const snap = await db
    .collection("grading")
    .where("teacherUid", "==", teacherUid)
    .limit(8000)
    .get()
  return snap.docs
}

async function activeCount(db: Db, caller: Caller, classId: string): Promise<number> {
  const members = await db
    .collection(`orgs/${caller.orgId}/members`)
    .where("classId", "==", classId)
    .get()
  return members.docs.filter((m) => m.get("role") !== "teacher" && m.get("active") !== false).length
}

export async function listAssignments(
  db: Db,
  caller: Caller,
  classId: string,
): Promise<AssignmentRow[]> {
  requireTeacher(caller)
  await requireOwnClass(db, caller, classId)

  const [snap, graded, students] = await Promise.all([
    db.collection(`orgs/${caller.orgId}/assignments`).where("classId", "==", classId).get(),
    gradings(db, caller.uid),
    activeCount(db, caller, classId),
  ])

  // 한 학생이 같은 과제로 두 편을 내도 한 번으로 센다.
  const done = new Map<string, Set<string>>()
  const lateBy = new Map<string, Set<string>>()
  for (const g of graded) {
    const aid = g.get("assignmentId") as string | null
    if (!aid) continue
    const uid = g.get("uid") as string
    if (!done.has(aid)) done.set(aid, new Set())
    done.get(aid)!.add(uid)
    if (g.get("late") === true) {
      if (!lateBy.has(aid)) lateBy.set(aid, new Set())
      lateBy.get(aid)!.add(uid)
    }
  }

  return snap.docs
    .map((d) => ({
      id: d.id,
      classId,
      title: (d.get("title") as string) ?? "",
      dueAt: (d.get("dueAt") as number) ?? 0,
      minWords: (d.get("minWords") as number) ?? MIN_WORDS,
      submitted: done.get(d.id)?.size ?? 0,
      late: lateBy.get(d.id)?.size ?? 0,
      students,
    }))
    .sort((a, b) => b.dueAt - a.dueAt)
}

/** 과제 하나의 현황판 — 반 학생이 한 줄씩, 냈는지 안 냈는지. */
export async function assignmentBoard(
  db: Db,
  caller: Caller,
  id: string,
): Promise<BoardReport> {
  requireTeacher(caller)

  const doc = await db.doc(`orgs/${caller.orgId}/assignments/${id}`).get()
  if (!doc.exists) throw new CallerError("그런 과제가 없어요.", 404)
  const classId = doc.get("classId") as string
  await requireOwnClass(db, caller, classId)

  const [members, graded, room] = await Promise.all([
    db.collection(`orgs/${caller.orgId}/members`).where("classId", "==", classId).get(),
    gradings(db, caller.uid),
    db.doc(`orgs/${caller.orgId}/classes/${classId}`).get(),
  ])

  const mine = graded.filter((g) => g.get("assignmentId") === id)
  const best = new Map<string, { words: number; corrections: number; late: boolean; at: string }>()
  for (const g of mine) {
    const uid = g.get("uid") as string
    const row = {
      words: (g.get("words") as number) ?? 0,
      corrections: (g.get("corrections") as number) ?? 0,
      late: g.get("late") === true,
      at: (g.get("dateKey") as string) ?? "",
    }
    // 두 번 냈으면 늦지 않은 쪽을, 둘 다 같으면 나중 것을 남긴다.
    const had = best.get(uid)
    if (!had || (had.late && !row.late) || (had.late === row.late && row.at > had.at)) {
      best.set(uid, row)
    }
  }

  const students: BoardRow[] = members.docs
    .filter((m) => m.get("role") !== "teacher")
    .map((m) => {
      const hit = best.get(m.id)
      return {
        uid: m.id,
        name: (m.get("name") as string) ?? "이름 없음",
        handle: (m.get("handle") as string | null) ?? null,
        active: m.get("active") !== false,
        submitted: Boolean(hit),
        late: hit?.late ?? false,
        words: hit?.words ?? 0,
        corrections: hit?.corrections ?? 0,
        dateKey: hit?.at ?? null,
      }
    })
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        Number(a.submitted) - Number(b.submitted) ||
        a.name.localeCompare(b.name, "ko"),
    )

  return {
    assignment: {
      id,
      classId,
      title: (doc.get("title") as string) ?? "",
      dueAt: (doc.get("dueAt") as number) ?? 0,
      minWords: (doc.get("minWords") as number) ?? MIN_WORDS,
      submitted: students.filter((s) => s.submitted).length,
      late: students.filter((s) => s.late).length,
      students: students.filter((s) => s.active).length,
    },
    className: (room.get("name") as string) ?? classId,
    students,
  }
}
