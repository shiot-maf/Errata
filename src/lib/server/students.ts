import type { Auth } from "firebase-admin/auth"
import type { Firestore } from "firebase-admin/firestore"

import { checkHandle, normalizeHandle } from "../handle.ts"
import { STUDENT_EMAIL_DOMAIN } from "../studentEmail.ts"
import type { OrgMember } from "../org.ts"

/**
 * 학생 계정 발급.
 *
 * 이 파일은 발급 스크립트와 콘솔 API가 함께 쓴다. 절차가 두 벌이 되면
 * 언젠가 한쪽만 고쳐지고, 그때 반쪽짜리 학생이 생긴다.
 *
 * 그래서 `server-only`를 붙이지 않았다 — 스크립트가 Node에서 직접 읽어야
 * 하기 때문이다. 대신 자격증명을 스스로 만들지 않고 auth·db를 받기만
 * 한다. 브라우저에서 이 파일을 불러도 할 수 있는 일이 없다.
 */

/** 한 명에게 필요한 것 */
export interface NewStudent {
  name: string
  handle: string
}

/** 어느 학원, 어느 반, 누구의 학생으로 */
export interface Seat {
  orgId: string
  classId: string | null
  teacherUid: string
}

export interface IssuedStudent {
  uid: string
  name: string
  handle: string
  email: string
  /** 한 번만 보인다. 어디에도 저장하지 않는다. */
  password: string
}

// ── 임시 비밀번호 ──────────────────────────────────────────────────

/**
 * 종이에 적어 건네줄 비밀번호다. 읽다가 틀리는 글자를 뺐다 —
 * 0과 O, 1과 l과 I는 손으로 옮겨 적을 때 반드시 사고가 난다.
 */
const SAFE = "abcdefghjkmnpqrstuvwxyz23456789"

export function temporaryPassword(length = 10): string {
  const bytes = new Uint8Array(length)
  ;(globalThis.crypto as Crypto).getRandomValues(bytes)
  return Array.from(bytes, (b) => SAFE[b % SAFE.length]).join("")
}

// ── 받기 전에 보기 ─────────────────────────────────────────────────

/**
 * 목록 전체를 먼저 본다. 절반 만들고 멈추는 것이 제일 나쁘다 —
 * 선생님은 누가 됐고 누가 안 됐는지 모른 채 다시 누르게 된다.
 *
 * 돌려주는 것은 사람이 읽을 문제 목록이다. 비면 통과.
 */
export function checkStudents(students: NewStudent[]): string[] {
  const problems: string[] = []
  const seen = new Set<string>()

  for (const s of students) {
    const handle = normalizeHandle(s.handle ?? "")
    // 핸들이 비면 "@"만 찍혀 어느 줄인지 알 수 없다. 이름으로 부른다.
    const who = handle ? `@${handle}` : (s.name?.trim() || "(이름도 핸들도 없는 줄)")

    if (!s.name?.trim()) problems.push(`${who}: 이름이 비었어요.`)
    const verdict = checkHandle(handle)
    if (!verdict.ok) problems.push(`${who}: ${verdict.reason}`)
    if (seen.has(handle)) problems.push(`${who}: 목록 안에서 두 번 나왔어요.`)
    seen.add(handle)
  }
  return problems
}

// ── 발급 ───────────────────────────────────────────────────────────

/**
 * 한 명.
 *
 * 만드는 것이 다섯 군데다. 중간에 실패하면 만든 순서의 반대로 지운다 —
 * 절반만 남으면 다음 발급 때 이메일이나 핸들이 겹쳐 막히고, 그 학생은
 * 콘솔에서 반쪽짜리로 보인다.
 */
export async function issueStudent(
  auth: Auth,
  db: Firestore,
  student: NewStudent,
  seat: Seat,
  domain = STUDENT_EMAIL_DOMAIN,
): Promise<IssuedStudent> {
  const handle = normalizeHandle(student.handle)
  const name = student.name.trim()
  const email = `${handle}@${domain}`
  const password = temporaryPassword()
  const now = Date.now()

  // 핸들을 먼저 본다. 계정을 만들고 나서 겹친 걸 알면 되돌릴 것이 생긴다.
  const handleRef = db.collection("handles").doc(handle)
  if ((await handleRef.get()).exists) {
    throw new Error(`핸들 @${handle} 은(는) 이미 누가 쓰고 있어요.`)
  }

  const user = await auth.createUser({ email, password, displayName: name })
  const undo: Array<() => Promise<unknown>> = [() => auth.deleteUser(user.uid)]

  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(handleRef)
      if (snap.exists) throw new Error(`핸들 @${handle} 을(를) 방금 누가 가져갔어요.`)
      tx.set(handleRef, { uid: user.uid, createdAt: now })
    })
    undo.push(() => handleRef.delete())

    /*
     * 프로필 문서. ensureProfile이 첫 로그인에서 만들기도 하지만, 그러면
     * 핸들도 학원도 비어 들어간다. 여기서 먼저 만들어 함께 넣는다.
     *
     * 게임 필드(레벨·EXP·칭호·퀘스트)는 일부러 쓰지 않는다. 앱이 읽을 때
     * withGameDefaults가 채운다 — 기본값을 두 곳에 적으면 언젠가 달라진다.
     */
    const profileRef = db.collection("diaryUsers").doc(user.uid)
    await profileRef.set({
      uid: user.uid,
      displayName: name,
      handle,
      email,
      photoURL: null,
      createdAt: now,
      streak: 0,
      longestStreak: 0,
      lastEntryDate: null,
      totalEntries: 0,
      totalWords: 0,
      orgId: seat.orgId,
      role: "student",
    })
    undo.push(() => profileRef.delete())

    /*
     * 학원의 자리. teacherUid를 학생 쪽에 둔 덕분에 "이 학생이 내 학생인가"는
     * 문서 하나 읽기로 끝난다.
     */
    const member: OrgMember = {
      uid: user.uid,
      role: "student",
      name,
      handle,
      classId: seat.classId,
      teacherUid: seat.teacherUid,
      active: true,
      createdAt: now,
    }
    const memberRef = db.doc(`orgs/${seat.orgId}/members/${user.uid}`)
    await memberRef.set(member)
    undo.push(() => memberRef.delete())

    /*
     * 토큰에 실릴 역할. 진짜 권한은 이것이다 — 위의 프로필 필드는 첫
     * 로그인에서 토큰이 아직 비어 있을 때를 위한 보조 신호일 뿐이다.
     */
    await mergeClaims(auth, user.uid, { orgId: seat.orgId, role: "student" })
  } catch (e) {
    for (const step of undo.reverse()) await step().catch(() => {})
    throw e
  }

  return { uid: user.uid, name, handle, email, password }
}

/**
 * 있던 클레임을 지우지 않고 얹는다.
 *
 * setCustomUserClaims는 통째로 바꾸는 함수라, 모르고 부르면 남이 심어둔
 * 것이 조용히 사라진다.
 *
 * 심어도 그 사람이 들고 있는 토큰에는 아직 없다. 다음에 토큰을 새로 받아야
 * 반영된다 — 앱은 로그인 직후 getIdToken(true)로 한 번 강제로 받는다
 * (설계 노트 구멍 10).
 */
export async function mergeClaims(
  auth: Auth,
  uid: string,
  add: Record<string, unknown>,
): Promise<void> {
  const user = await auth.getUser(uid)
  await auth.setCustomUserClaims(uid, { ...(user.customClaims ?? {}), ...add })
}

// ── 재발급 ─────────────────────────────────────────────────────────

/**
 * 비밀번호 재발급.
 *
 * 학생 주소는 받지 않는 주소라 재설정 메일이 갈 곳이 없다(설계 노트 구멍
 * 11). 그래서 잊어버린 비밀번호는 선생님이 새로 찍어 건네는 수밖에 없다.
 * 옛 비밀번호는 이 순간 못 쓰게 된다.
 */
export async function resetStudentPassword(
  auth: Auth,
  uid: string,
): Promise<string> {
  const password = temporaryPassword()
  await auth.updateUser(uid, { password })
  return password
}

// ── 명부 고치기 ────────────────────────────────────────────────────

export interface MemberPatch {
  name?: string
  classId?: string | null
  active?: boolean
}

/**
 * 이름을 고치고, 반을 옮기고, 명부에서 내린다.
 *
 * 내린 학생의 계정과 글은 지우지 않는다. 학원을 그만둔 것과 쓴 글이 없던
 * 일이 되는 것은 다르다. `active: false`면 프록시가 첨삭을 거절하고 콘솔
 * 숫자에서도 빠지지만, 글은 그대로 있고 다시 올리면 돌아온다.
 *
 * 핸들은 고치지 않는다. 로그인 주소가 핸들에서 나오므로 바꾸면 학생이 그날
 * 못 들어온다. 정말 바꿔야 하면 새로 발급하는 편이 안전하다.
 */
export async function patchMember(
  db: Firestore,
  auth: Auth,
  orgId: string,
  uid: string,
  patch: MemberPatch,
): Promise<void> {
  const next: Record<string, unknown> = {}
  if (patch.name !== undefined) next.name = patch.name.trim()
  if (patch.classId !== undefined) next.classId = patch.classId
  if (patch.active !== undefined) next.active = patch.active
  if (Object.keys(next).length === 0) return

  await db.doc(`orgs/${orgId}/members/${uid}`).update(next)

  // 이름은 학생 자신의 화면에도 뜬다. 두 곳을 맞춰둔다.
  if (typeof next.name === "string") {
    await db.collection("diaryUsers").doc(uid).update({ displayName: next.name })
    await auth.updateUser(uid, { displayName: next.name })
  }
}
