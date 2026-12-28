import { NextResponse, type NextRequest } from "next/server"
import { callProvider, FeedbackError } from "@/lib/ai/call"
import type { Mistake, RawFeedback, Feedback } from "@/lib/types"
import { assignmentPath, gradingPath } from "@/lib/org"
import { countWords } from "@/lib/words"
import { admin, ServerConfigError } from "@/lib/server/admin"
import { academyConfig, HISTORY_SIZE, MAX_WORDS, MIN_WORDS } from "@/lib/server/academy"
import { CallerError, requireCaller, type Caller } from "@/lib/server/caller"
import { LimitError, recordTokens, release, reserve } from "@/lib/server/usage"

/**
 * 학원 첨삭 프록시.
 *
 * 이 라우트가 생기면서 "결과를 쓰는 주체가 클라이언트"라는 전제가 뒤집힌다.
 * 역방향 시뮬레이션에서 나온 네 구멍이 한 자리에서 닫힌다.
 *
 *   구멍 2  학생이 한 줄 쓰고 제출로 만들 수 있다
 *           → 분량을 서버가 센다. 제출은 grading 문서가 생긴 것으로 정의한다.
 *   구멍 4  학생이 자기 첨삭 결과를 위조할 수 있다
 *           → 결과를 서버가 쓴다. 학생은 본문만 쓴다.
 *   구멍 5  클라이언트가 보낸 이력으로 토큰 폭탄을 만들 수 있다
 *           → 이력을 서버가 직접 읽는다. 보내온 것은 받지 않는다.
 *   구멍 6  사용량 카운터를 학생이 되돌릴 수 있다
 *           → usage/** 는 서버만 만진다.
 *
 * 받는 것은 entryId 하나뿐이다. 본문조차 받지 않는다 — 받으면 화면에 보이는
 * 글과 채점된 글이 다를 수 있고, 그 어긋남은 아무도 눈치채지 못한다.
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

interface Body {
  entryId?: unknown
}

export async function POST(req: NextRequest) {
  let caller: Caller
  try {
    caller = await requireCaller(req)
  } catch (e) {
    if (e instanceof CallerError) return fail(e.message, e.status)
    if (e instanceof ServerConfigError) return fail(e.message, 503)
    throw e
  }

  const { db } = admin()

  const body = (await req.json().catch(() => ({}))) as Body
  const entryId = typeof body.entryId === "string" ? body.entryId.trim() : ""
  if (!entryId) return fail("어느 일기인지 알려주세요.", 400)

  // 본문을 서버가 읽는다. 보내온 글이 아니라 저장된 글을 첨삭한다.
  const entryRef = db.doc(`diaryUsers/${caller.uid}/entries/${entryId}`)
  const entrySnap = await entryRef.get()
  if (!entrySnap.exists) return fail("그 일기를 찾지 못했어요.", 404)

  const text = ((entrySnap.get("text") as string | undefined) ?? "").trim()
  const dateKey = (entrySnap.get("dateKey") as string | undefined) ?? ""
  const words = countWords(text)

  /*
   * 과제로 쓴 글인가.
   *
   * 일기 문서의 assignmentId는 학생이 쓴 값이라 그대로 믿지 않는다. 과제를
   * 실제로 찾아보고, 그 과제가 이 학생의 반 것인지 본다. 아니면 과제가
   * 아닌 것으로 친다 — 거절하지는 않는다. 선생님이 과제를 거둔 뒤에
   * 첨삭을 누른 학생까지 막을 이유는 없다.
   *
   * 제출 여부를 여기서 정하는 것이 핵심이다. 마감을 넘겼는지도 서버 시계로
   * 잰다. 학생의 시계로 재면 시계를 돌려놓으면 그만이다.
   */
  const assignment = await assignmentFor(db, caller, entrySnap.get("assignmentId"))
  const floor = Math.max(MIN_WORDS, assignment?.minWords ?? 0)

  if (words < floor) {
    return fail(
      assignment
        ? `이 과제는 ${floor}단어 이상이에요. (지금 ${words}단어)`
        : `${MIN_WORDS}단어 이상 써야 첨삭을 받을 수 있어요. (지금 ${words}단어)`,
      422,
    )
  }
  if (words > MAX_WORDS) {
    return fail(`너무 길어요. ${MAX_WORDS}단어 아래로 나눠서 써주세요. (지금 ${words}단어)`, 422)
  }

  // 자리를 먼저 잡는다. 부르고 나서 세면 동시에 누른 요청이 다 통과한다.
  let left
  try {
    left = await reserve(db, caller.uid)
  } catch (e) {
    if (e instanceof LimitError) return fail(e.message, 429)
    throw e
  }

  let result
  try {
    const recentMistakes = await recentMistakesOf(db, caller.uid, entryId)
    result = await callProvider(academyConfig(), { text, dateKey, recentMistakes })
  } catch (e) {
    // 돈이 나가지 않았으면 횟수도 돌려준다.
    await release(db, caller.uid)
    if (e instanceof ServerConfigError) return fail(e.message, 503)
    if (e instanceof FeedbackError) {
      /*
       * 제공자가 거절한 이유를 그대로 학생에게 보여주지 않는다. 학원 키의
       * 결제·권한 문제는 학생이 할 수 있는 일이 없고, 알려줄 것도 아니다.
       */
      const mine = e.kind === "malformed" || e.kind === "rate_limit"
      console.error(`[feedback] ${caller.uid} ${e.kind}: ${e.message}`)
      return fail(
        mine ? e.message : "지금 첨삭을 받을 수 없어요. 선생님에게 알려주세요.",
        mine ? 422 : 502,
      )
    }
    throw e
  }

  const late = assignment ? Date.now() > assignment.dueAt : false
  await writeResult(
    db,
    caller,
    entryId,
    dateKey,
    result.feedback,
    result.model,
    assignment,
    late,
    words,
  )
  await recordTokens(db, caller.uid, result.tokens)

  return NextResponse.json({
    feedback: result.feedback,
    model: result.model,
    left,
    submitted: assignment ? { id: assignment.id, title: assignment.title, late } : null,
  })
}

interface OpenAssignment {
  id: string
  title: string
  dueAt: number
  minWords: number
}

/** 일기에 적힌 과제가 진짜 이 학생의 과제인지 확인한다. 아니면 null. */
async function assignmentFor(
  db: ReturnType<typeof admin>["db"],
  caller: Caller,
  raw: unknown,
): Promise<OpenAssignment | null> {
  const id = typeof raw === "string" ? raw.trim() : ""
  if (!id) return null

  const doc = await db.doc(assignmentPath(id, caller.orgId)).get()
  if (!doc.exists) return null
  if (doc.get("classId") !== caller.classId) {
    // 남의 반 과제를 가리켰다. 조용히 과제 아닌 것으로 친다.
    console.error(`[feedback] ${caller.uid}가 남의 반 과제 ${id}를 가리켰습니다.`)
    return null
  }

  return {
    id,
    title: (doc.get("title") as string) ?? "",
    dueAt: (doc.get("dueAt") as number) ?? 0,
    minWords: (doc.get("minWords") as number) ?? 0,
  }
}

/**
 * 지난 실수를 서버가 직접 읽는다. 클라이언트가 보낸 목록은 받지 않는다.
 *
 * 지금 첨삭하는 일기에서 나온 실수는 뺀다. 다시 첨삭할 때 자기 자신의
 * 지난 지적이 "이 패턴은 최근에도 여러 번 나왔어요"로 돌아온다 — 고치려고
 * 다시 누른 사람에게 할 말이 아니다.
 *
 * 빼고 나서도 개수를 채우려고 한 칸 더 읽는다. 지난번에 이 일기에서 열 개가
 * 나왔다면 이력이 그만큼 비기 때문이다.
 */
async function recentMistakesOf(
  db: ReturnType<typeof admin>["db"],
  uid: string,
  exceptEntryId: string,
): Promise<Mistake[]> {
  const snap = await db
    .collection(`diaryUsers/${uid}/mistakes`)
    .orderBy("createdAt", "desc")
    .limit(HISTORY_SIZE * 2)
    .get()

  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Mistake, "id">) }))
    .filter((m) => m.entryId !== exceptEntryId)
    .slice(0, HISTORY_SIZE)
}

/**
 * 결과를 쓴다. 한 번에 묶어서 쓴다 — 절반만 들어가면 교정본은 있는데
 * 실수는 없는, 리포트가 조용히 틀리는 상태가 된다.
 */
async function writeResult(
  db: ReturnType<typeof admin>["db"],
  caller: Caller,
  entryId: string,
  dateKey: string,
  raw: RawFeedback,
  model: string,
  assignment: OpenAssignment | null,
  late: boolean,
  words: number,
): Promise<void> {
  const now = Date.now()
  const batch = db.batch()

  // 다시 첨삭하면 이전 실수는 지운다. 두 번 누른 만큼 쌓이면 리포트가 는다.
  const old = await db
    .collection(`diaryUsers/${caller.uid}/mistakes`)
    .where("entryId", "==", entryId)
    .get()
  old.docs.forEach((d) => batch.delete(d.ref))

  for (const c of raw.corrections) {
    const ref = db.collection(`diaryUsers/${caller.uid}/mistakes`).doc()
    batch.set(ref, {
      entryId,
      dateKey,
      category: c.category,
      severity: c.severity,
      original: c.original,
      corrected: c.corrected,
      explanation: c.explanation,
      ...(c.tip ? { tip: c.tip } : {}),
      createdAt: now,
      reviewCount: 0,
    })
  }

  const feedback: Feedback = {
    correctedText: raw.correctedText,
    overallComment: raw.overallComment,
    praise: raw.praise,
    level: raw.level,
    scores: raw.scores,
    upgrades: raw.upgrades,
    correctionCount: raw.corrections.length,
    analyzedAt: now,
    model,
  }
  batch.update(db.doc(`diaryUsers/${caller.uid}/entries/${entryId}`), {
    feedback,
    updatedAt: now,
  })

  /*
   * 채점 증거. "제출했다"의 정의가 이 문서다 — 콘솔은 일기가 있는지가 아니라
   * 이것이 있는지를 본다. 학생이 닿을 수 없는 자리에 있어야 의미가 있다.
   */
  batch.set(db.doc(gradingPath(entryId)), {
    entryId,
    uid: caller.uid,
    orgId: caller.orgId,
    classId: caller.classId,
    teacherUid: caller.teacherUid,
    dateKey,
    model,
    /*
     * 학생이 쓴 글의 단어 수다. 고쳐진 글이 아니라.
     *
     * 모델이 내놓은 교정본은 원문보다 길 수도 짧을 수도 있다. 그걸 세면
     * 최소 분량을 재는 숫자(원문)와 기록에 남는 숫자(교정본)가 달라져서,
     * 30단어 기준을 통과한 글이 콘솔에 5단어로 남는 일이 생긴다.
     * 재는 것과 적는 것은 같은 숫자여야 한다.
     */
    words,
    corrections: raw.corrections.length,
    /*
     * 어느 과제의 제출인지도 이 문서에 적는다. 일기 쪽 assignmentId는
     * 학생이 나중에 다른 과제로 바꿔 칠 수 있지만, 여기는 손이 닿지 않는다.
     * 현황판은 이쪽만 본다.
     */
    assignmentId: assignment?.id ?? null,
    late,
    gradedAt: now,
  })

  await batch.commit()
}

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status })
}
