/**
 * 학생 계정 발급.
 *
 * 계정은 선생님이 대신 만들어준다. 그 "선생님"의 첫 모습이 이 스크립트다.
 * 나중에 A3에서 브라우저로 누르는 화면이 생기면, 여기 있는 절차가 그대로
 * 서버로 옮겨간다 — 버리는 코드가 아니다.
 *
 * 한 명에게 필요한 것은 여섯이다.
 *   1. Firebase 계정 (합성 주소 + 임시 비밀번호)
 *   2. 이름
 *   3. 핸들 선점 — 먼저 잡는 사람이 갖는다
 *   4. 프로필 문서
 *   5. 학원의 자리 — 반과 담당 선생님
 *   6. 토큰에 실릴 역할
 *
 * 게임 필드(레벨·EXP·칭호·퀘스트·주간 목표)는 일부러 쓰지 않는다. 앱이
 * 읽을 때 withGameDefaults가 채운다. 기본값을 두 곳에 적어두면 언젠가
 * 서로 달라진다.
 *
 * 쓰는 법
 *   npm run issue-student -- --key ./sa.json --name "김철수" --handle chulsoo
 *   npm run issue-student -- --key ./sa.json --class <반id> --csv students.csv
 *
 *   --dry-run 을 붙이면 아무것도 만들지 않고 무엇을 할지만 보여준다.
 *
 * 서비스 계정 키는 Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 →
 * 새 비공개 키 생성에서 받는다. 그 파일은 계정을 통째로 쥐는 열쇠다.
 * 선생님 컴퓨터 밖으로 내보내지 말 것. .gitignore에 넣어뒀다.
 */

import { readFileSync } from "node:fs"
import type { Auth } from "firebase-admin/auth"
import type { Firestore } from "firebase-admin/firestore"
import { checkHandle, normalizeHandle } from "../src/lib/handle.ts"
import { ORG_ID, type OrgMember } from "../src/lib/org.ts"
import { STUDENT_EMAIL_DOMAIN } from "../src/lib/studentEmail.ts"
import { die, findPerson, initAdmin, mergeClaims } from "./admin.ts"

// ── 받아들이는 것들 ────────────────────────────────────────────────

interface Student {
  name: string
  handle: string
}

interface Options {
  keyPath: string | null
  orgId: string
  classId: string | null
  teacher: string | null
  domain: string
  students: Student[]
  dryRun: boolean
}

/*
 * 주소를 만들 도메인은 앱과 같은 곳에서 가져온다(studentEmail.ts). 둘이
 * 달라지면 발급은 되는데 로그인이 안 되는, 찾기 고약한 상태가 된다.
 *
 * 나중에 진짜 도메인으로 옮기려면 이미 만든 학생 계정의 이메일을 전부
 * 바꿔야 하므로, 쓰기 전에 정해두는 편이 싸다.
 */
const DEFAULT_DOMAIN = STUDENT_EMAIL_DOMAIN

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    keyPath: null,
    orgId: ORG_ID,
    classId: null,
    teacher: null,
    domain: DEFAULT_DOMAIN,
    students: [],
    dryRun: false,
  }
  let name: string | null = null
  let handle: string | null = null

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === "--key") opts.keyPath = next()
    else if (arg === "--org") opts.orgId = next()
    else if (arg === "--class") opts.classId = next()
    else if (arg === "--teacher") opts.teacher = next()
    else if (arg === "--domain") opts.domain = next()
    else if (arg === "--name") name = next()
    else if (arg === "--handle") handle = next()
    else if (arg === "--csv") opts.students.push(...readCsv(next()))
    else if (arg === "--dry-run") opts.dryRun = true
    else die(`모르는 옵션이에요: ${arg}`)
  }

  if (name || handle) {
    if (!name || !handle) die("--name 과 --handle 은 함께 와야 해요.")
    opts.students.push({ name, handle })
  }
  return opts
}

/** 이름,핸들 두 칸짜리 CSV. 첫 줄이 머리글이면 건너뛴다. */
function readCsv(path: string): Student[] {
  const rows = readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))

  return rows
    .map((line) => {
      const [name, handle] = line.split(",").map((cell) => cell?.trim() ?? "")
      return { name, handle }
    })
    .filter((s, i) => !(i === 0 && /^(이름|name)$/i.test(s.name)))
}

// ── 임시 비밀번호 ──────────────────────────────────────────────────

/**
 * 종이에 적어 건네줄 비밀번호다. 읽다가 틀리는 글자를 뺐다 —
 * 0과 O, 1과 l과 I는 손으로 옮겨 적을 때 반드시 사고가 난다.
 */
const SAFE = "abcdefghjkmnpqrstuvwxyz23456789"

function temporaryPassword(length = 10): string {
  const bytes = new Uint8Array(length)
  ;(globalThis.crypto as Crypto).getRandomValues(bytes)
  return Array.from(bytes, (b) => SAFE[b % SAFE.length]).join("")
}

// ── 발급 ───────────────────────────────────────────────────────────

interface Seat {
  orgId: string
  classId: string | null
  teacherUid: string
}

interface Issued {
  name: string
  handle: string
  email: string
  password: string
}

async function issue(
  auth: Auth,
  db: Firestore,
  student: Student,
  domain: string,
  seat: Seat,
): Promise<Issued> {
  const handle = normalizeHandle(student.handle)
  const name = student.name.trim()
  const email = `${handle}@${domain}`
  const password = temporaryPassword()
  const now = Date.now()

  // 핸들을 먼저 확인한다. 계정을 만들고 나서 이름이 겹친 걸 알면
  // 되돌릴 것이 생긴다.
  const handleRef = db.collection("handles").doc(handle)
  if ((await handleRef.get()).exists) {
    throw new Error(`핸들 @${handle} 은(는) 이미 누가 쓰고 있어요.`)
  }

  const user = await auth.createUser({ email, password, displayName: name })

  /*
   * 여기서부터는 되돌릴 것이 쌓인다. 중간에 실패하면 만든 순서의 반대로
   * 지운다 — 절반만 남으면 다음 발급 때 이메일이나 핸들이 겹쳐 막히고,
   * 그 학생은 콘솔에서 반쪽짜리로 보인다.
   */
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

  return { name, handle, email, password }
}

// ── 실행 ───────────────────────────────────────────────────────────

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (opts.students.length === 0) {
    die(
      "발급할 학생이 없어요.\n  --name \"김철수\" --handle chulsoo  또는  --csv students.csv",
    )
  }

  // 형식부터 전부 본다. 절반 만들고 멈추는 것이 제일 나쁘다.
  const problems: string[] = []
  const seen = new Set<string>()
  for (const s of opts.students) {
    const handle = normalizeHandle(s.handle)
    // 핸들이 비어 있으면 "@:"만 찍혀서 어느 줄인지 알 수 없다. 이름으로 부른다.
    const who = handle ? `@${handle}` : (s.name?.trim() || "(이름도 핸들도 없는 줄)")
    if (!s.name?.trim()) problems.push(`${who}: 이름이 비었어요.`)
    const verdict = checkHandle(handle)
    if (!verdict.ok) problems.push(`${who}: ${verdict.reason}`)
    if (seen.has(handle)) problems.push(`${who}: 목록 안에서 두 번 나왔어요.`)
    seen.add(handle)
  }
  if (problems.length) die(`고칠 것이 있어요.\n  - ${problems.join("\n  - ")}`)

  console.log(`\n  ${opts.students.length}명 · 도메인 @${opts.domain}`)

  if (opts.dryRun) {
    console.log("  (연습입니다 — 아무것도 만들지 않아요)\n")
    for (const s of opts.students) {
      console.log(`  ${s.name.padEnd(12)} @${normalizeHandle(s.handle)}`)
    }
    console.log()
    return
  }

  const { auth, db } = initAdmin(opts.keyPath)

  /*
   * 학원이 먼저 있어야 한다. 없이 만들면 계정은 생기는데 콘솔에서는
   * 보이지 않는 학생이 된다 — 가장 찾기 어려운 종류의 고장이다.
   */
  const orgSnap = await db.doc(`orgs/${opts.orgId}`).get()
  if (!orgSnap.exists) {
    die(
      `학원(${opts.orgId})이 아직 없어요.` +
        '\n  npm run init-org -- --key <키> --name "학원 이름" --teacher <선생님>',
    )
  }

  // 반을 지정했으면 그 반에서 담당 선생님을 가져온다. 선생님을 두 번
  // 적게 하지 않는다 — 둘이 어긋나면 학생이 남의 반에 걸린다.
  let seat: Seat = {
    orgId: opts.orgId,
    classId: null,
    teacherUid: orgSnap.get("ownerUid") as string,
  }

  if (opts.classId) {
    const classSnap = await db.doc(`orgs/${opts.orgId}/classes/${opts.classId}`).get()
    if (!classSnap.exists) die(`${opts.classId} 라는 반이 없어요.`)
    seat = {
      orgId: opts.orgId,
      classId: opts.classId,
      teacherUid: (classSnap.get("teacherUid") as string) ?? seat.teacherUid,
    }
    console.log(`  반 ${classSnap.get("name")}`)
  }

  if (opts.teacher) {
    const found = await findPerson(auth, db, opts.teacher)
    seat.teacherUid = found.uid
    console.log(`  담당 ${found.name}`)
  }

  if (!seat.teacherUid) {
    die("담당 선생님을 정할 수 없어요. --teacher 로 알려주세요.")
  }

  const issued: Issued[] = []
  const failed: string[] = []
  for (const student of opts.students) {
    try {
      issued.push(await issue(auth, db, student, opts.domain, seat))
      process.stdout.write(".")
    } catch (e) {
      failed.push(`${student.name}: ${(e as Error).message}`)
      process.stdout.write("x")
    }
  }

  console.log("\n")
  if (issued.length) {
    console.log("  이름          핸들            임시 비밀번호")
    console.log("  " + "─".repeat(46))
    for (const row of issued) {
      console.log(
        `  ${row.name.padEnd(12)}  @${row.handle.padEnd(14)} ${row.password}`,
      )
    }
    console.log(
      "\n  학생은 핸들(@ 없이)과 이 비밀번호로 로그인합니다." +
        "\n  이 표는 한 번만 보입니다 — 비밀번호는 저장되지 않아요.\n",
    )
  }
  if (failed.length) {
    console.log(`  만들지 못한 ${failed.length}명`)
    for (const line of failed) console.log(`  - ${line}`)
    console.log()
    process.exitCode = 1
  }
}

await main()
