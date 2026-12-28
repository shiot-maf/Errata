import "server-only"

import { CallerError, type Caller } from "./caller"
import { toDateKey } from "../dates"
import type { ClassRoom } from "../org"
import type { ClassSummary, EntryRow, StudentReport, StudentRow } from "./console.types"

export type { ClassSummary, EntryRow, StudentReport, StudentRow }

/**
 * 콘솔이 읽는 것들.
 *
 * 선생님이 남의 문서를 읽는 유일한 길이다. 규칙으로 열지 않기로 한
 * 결정(설계 노트 구멍 3)이 여기서 값을 치른다 — 명부도, 숫자도, 일기도
 * 전부 이 파일을 지난다. 대신 규칙은 "본인만"으로 단순하게 남는다.
 *
 * 보여주는 숫자는 전부 서버가 센 것이다. 레벨·EXP·스트릭은 브라우저가
 * 계산해 자기 문서에 쓰므로 학생이 부풀릴 수 있다(구멍 15). 게임 지표로는
 * 상관없지만 성적 근거로는 못 쓴다. 그래서 콘솔에는 올리지 않는다.
 */

type Db = FirebaseFirestore.Firestore

/**
 * 선생님인가.
 *
 * 역할은 토큰에서 온다(caller.ts). 학생이 콘솔 주소를 직접 쳐도 여기서
 * 멈춘다 — 화면에 링크를 안 보여주는 것은 안내일 뿐 자물쇠가 아니다.
 */
export function requireTeacher(caller: Caller): void {
  if (caller.role !== "teacher") {
    throw new CallerError("선생님만 볼 수 있어요.", 403)
  }
}

/** 며칠치를 볼 것인가. 기본 30일, 최대 1년. */
export function periodStart(days: number): string {
  const safe = Number.isFinite(days) ? Math.min(Math.max(Math.trunc(days), 1), 366) : 30
  return toDateKey(new Date(Date.now() - (safe - 1) * 86_400_000))
}

/**
 * 채점 증거를 선생님 단위로 한 번에 읽는다.
 *
 * teacherUid 하나만 조건으로 건 이유가 있다. 조건을 더 걸거나 정렬을
 * 붙이면 복합 색인이 필요해지고, 색인은 에뮬레이터에서 강제되지 않아
 * 배포하고 나서야 터진다. 반과 기간은 메모리에서 거른다 — 한 반 스무
 * 명이면 한 학년 치가 수천 건이라 이 편이 싸고 안전하다. 반이 열 개쯤
 * 되면 그때 월별 집계 문서를 두는 것이 맞다.
 */
async function gradings(
  db: Db,
  teacherUid: string,
): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  const snap = await db
    .collection("grading")
    .where("teacherUid", "==", teacherUid)
    .limit(8000)
    .get()
  return snap.docs
}

/** 이 선생님이 맡은 반들. */
export async function listClasses(db: Db, caller: Caller): Promise<ClassSummary[]> {
  requireTeacher(caller)

  const [classes, members] = await Promise.all([
    db
      .collection(`orgs/${caller.orgId}/classes`)
      .where("teacherUid", "==", caller.uid)
      .get(),
    db
      .collection(`orgs/${caller.orgId}/members`)
      .where("teacherUid", "==", caller.uid)
      .get(),
  ])

  const counts = new Map<string, number>()
  for (const m of members.docs) {
    if (m.get("active") === false) continue
    const cid = m.get("classId") as string | null
    if (cid) counts.set(cid, (counts.get(cid) ?? 0) + 1)
  }

  return classes.docs
    .map((d) => ({
      id: d.id,
      name: (d.get("name") as string) ?? d.id,
      term: (d.get("term") as string | null) ?? null,
      archived: d.get("archived") === true,
      students: counts.get(d.id) ?? 0,
    }))
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, "ko"))
}

/**
 * 자기 반인지 본다. 남의 반이라는 사실 자체도 알려주지 않는다 — 403으로
 * 답하면 "그 반이 있긴 있다"를 알려주는 셈이다.
 */
export async function requireOwnClass(db: Db, caller: Caller, classId: string): Promise<ClassRoom> {
  const doc = await db.doc(`orgs/${caller.orgId}/classes/${classId}`).get()
  if (!doc.exists) throw new CallerError("그런 반이 없어요.", 404)
  if (doc.get("teacherUid") !== caller.uid) {
    // 남의 반이라는 사실 자체도 알려주지 않는다. 없는 것과 같게 답한다.
    throw new CallerError("그런 반이 없어요.", 404)
  }
  return { id: doc.id, ...(doc.data() as Omit<ClassRoom, "id">) }
}

/** 반 하나의 명부와 숫자. */
export async function classRoster(
  db: Db,
  caller: Caller,
  classId: string,
  days: number,
): Promise<{ room: ClassSummary; since: string; students: StudentRow[] }> {
  requireTeacher(caller)
  const room = await requireOwnClass(db, caller, classId)
  const since = periodStart(days)

  const [members, graded] = await Promise.all([
    db
      .collection(`orgs/${caller.orgId}/members`)
      .where("classId", "==", classId)
      .get(),
    gradings(db, caller.uid),
  ])

  const tally = new Map<string, { submissions: number; words: number; corrections: number; last: string | null }>()
  for (const g of graded) {
    const uid = g.get("uid") as string
    const dateKey = (g.get("dateKey") as string) ?? ""
    if (dateKey < since) continue
    const row = tally.get(uid) ?? { submissions: 0, words: 0, corrections: 0, last: null }
    row.submissions += 1
    row.words += (g.get("words") as number) ?? 0
    row.corrections += (g.get("corrections") as number) ?? 0
    if (!row.last || dateKey > row.last) row.last = dateKey
    tally.set(uid, row)
  }

  const students = members.docs
    .filter((m) => m.get("role") !== "teacher")
    .map((m) => {
      const t = tally.get(m.id) ?? { submissions: 0, words: 0, corrections: 0, last: null }
      return {
        uid: m.id,
        name: (m.get("name") as string) ?? "이름 없음",
        handle: (m.get("handle") as string | null) ?? null,
        active: m.get("active") !== false,
        submissions: t.submissions,
        words: t.words,
        corrections: t.corrections,
        lastDateKey: t.last,
      }
    })
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        a.name.localeCompare(b.name, "ko"),
    )

  return {
    room: {
      id: room.id,
      name: room.name,
      term: room.term,
      archived: room.archived,
      students: students.filter((s) => s.active).length,
    },
    since,
    students,
  }
}

/** 학생 한 명. */
export async function studentReport(
  db: Db,
  caller: Caller,
  uid: string,
  days: number,
): Promise<StudentReport> {
  requireTeacher(caller)

  const member = await db.doc(`orgs/${caller.orgId}/members/${uid}`).get()
  if (!member.exists || member.get("teacherUid") !== caller.uid) {
    throw new CallerError("그런 학생이 없어요.", 404)
  }

  const since = periodStart(days)
  const classId = member.get("classId") as string | null

  const [entriesSnap, mistakesSnap, graded, room] = await Promise.all([
    db
      .collection(`diaryUsers/${uid}/entries`)
      .where("dateKey", ">=", since)
      .get(),
    db.collection(`diaryUsers/${uid}/mistakes`).where("dateKey", ">=", since).get(),
    gradings(db, caller.uid),
    classId ? db.doc(`orgs/${caller.orgId}/classes/${classId}`).get() : Promise.resolve(null),
  ])

  const mine = graded.filter((g) => g.get("uid") === uid && ((g.get("dateKey") as string) ?? "") >= since)
  const gradedIds = new Set(mine.map((g) => g.get("entryId") as string))

  const categories = new Map<string, number>()
  for (const m of mistakesSnap.docs) {
    const c = (m.get("category") as string) ?? "기타"
    categories.set(c, (categories.get(c) ?? 0) + 1)
  }

  const entries: EntryRow[] = entriesSnap.docs
    .map((d) => {
      const feedback = d.get("feedback") as
        | { level?: string; scores?: EntryRow["scores"]; correctionCount?: number }
        | null
      const text = (d.get("text") as string) ?? ""
      return {
        id: d.id,
        dateKey: (d.get("dateKey") as string) ?? "",
        words: (d.get("wordCount") as number) ?? 0,
        graded: gradedIds.has(d.id),
        corrections: feedback?.correctionCount ?? 0,
        level: feedback?.level ?? null,
        scores: feedback?.scores ?? null,
        text,
      }
    })
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey))

  let last: string | null = null
  let words = 0
  let corrections = 0
  for (const g of mine) {
    const dateKey = (g.get("dateKey") as string) ?? ""
    words += (g.get("words") as number) ?? 0
    corrections += (g.get("corrections") as number) ?? 0
    if (!last || dateKey > last) last = dateKey
  }

  return {
    uid,
    name: (member.get("name") as string) ?? "이름 없음",
    handle: (member.get("handle") as string | null) ?? null,
    active: member.get("active") !== false,
    className: (room?.get("name") as string | null) ?? null,
    submissions: mine.length,
    words,
    corrections,
    lastDateKey: last,
    categories: [...categories.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count),
    entries,
  }
}
