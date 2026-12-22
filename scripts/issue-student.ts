/**
 * 학생 계정 발급.
 *
 * 가입 창구를 닫았으므로(로그인 화면에 양식이 없다) 계정은 누군가 대신
 * 만들어줘야 한다. 그 "누군가"의 첫 모습이 이 스크립트다. 나중에 A3에서
 * 선생님이 브라우저로 누르는 화면이 생기면, 여기 있는 절차가 그대로
 * 서버로 옮겨간다 — 버리는 코드가 아니다.
 *
 * 한 명에게 필요한 것은 넷이다.
 *   1. Firebase 계정 (이메일 + 임시 비밀번호)
 *   2. 이름
 *   3. 핸들 선점 — 먼저 잡는 사람이 갖는다
 *   4. 프로필 문서
 *
 * 게임 필드(레벨·EXP·칭호·퀘스트·주간 목표)는 일부러 쓰지 않는다. 앱이
 * 읽을 때 withGameDefaults가 채운다. 기본값을 두 곳에 적어두면 언젠가
 * 서로 달라진다.
 *
 * 쓰는 법
 *   node --experimental-strip-types scripts/issue-student.ts \
 *     --key ./service-account.json --name "김철수" --handle chulsoo
 *
 *   node --experimental-strip-types scripts/issue-student.ts \
 *     --key ./service-account.json --csv students.csv
 *
 *   --dry-run 을 붙이면 아무것도 만들지 않고 무엇을 할지만 보여준다.
 *
 * 서비스 계정 키는 Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 →
 * 새 비공개 키 생성에서 받는다. 그 파일은 계정을 통째로 쥐는 열쇠다.
 * 선생님 컴퓨터 밖으로 내보내지 말 것. .gitignore에 넣어뒀다.
 */

import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { checkHandle, normalizeHandle } from "../src/lib/handle.ts"
import { STUDENT_EMAIL_DOMAIN } from "../src/lib/studentEmail.ts"

/*
 * firebase-admin은 CommonJS다. strip-types로 도는 ESM에서는 require로 집는다.
 * 모듈형 진입점(firebase-admin/app 등)을 쓴다 — 예전의 admin.auth() 묶음은
 * v13부터 갈라졌다.
 */
const require = createRequire(import.meta.url)
const { initializeApp, cert } = require("firebase-admin/app") as typeof import("firebase-admin/app")
const { getAuth } = require("firebase-admin/auth") as typeof import("firebase-admin/auth")
const { getFirestore } = require("firebase-admin/firestore") as typeof import("firebase-admin/firestore")

// ── 받아들이는 것들 ────────────────────────────────────────────────

interface Student {
  name: string
  handle: string
}

interface Options {
  keyPath: string | null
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
    keyPath: process.env.GOOGLE_APPLICATION_CREDENTIALS ?? null,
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

interface Issued {
  name: string
  handle: string
  email: string
  password: string
}

async function issue(
  student: Student,
  domain: string,
): Promise<Issued> {
  const handle = normalizeHandle(student.handle)
  const name = student.name.trim()
  const email = `${handle}@${domain}`
  const password = temporaryPassword()

  const auth = getAuth()
  const db = getFirestore()

  // 핸들을 먼저 확인한다. 계정을 만들고 나서 이름이 겹친 걸 알면
  // 되돌릴 것이 생긴다.
  const handleRef = db.collection("handles").doc(handle)
  if ((await handleRef.get()).exists) {
    throw new Error(`핸들 @${handle} 은(는) 이미 누가 쓰고 있어요.`)
  }

  const user = await auth.createUser({ email, password, displayName: name })

  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(handleRef)
      if (snap.exists) throw new Error(`핸들 @${handle} 을(를) 방금 누가 가져갔어요.`)
      tx.set(handleRef, { uid: user.uid, createdAt: Date.now() })
    })

    /*
     * 프로필 문서. 게임 필드는 쓰지 않는다 — 앱이 읽을 때 채운다.
     * ensureProfile이 첫 로그인에서 만들기도 하지만, 그러면 핸들이 비어
     * 들어간다. 여기서 먼저 만들어 이름과 핸들을 함께 넣는다.
     */
    await db.collection("diaryUsers").doc(user.uid).set({
      uid: user.uid,
      displayName: name,
      handle,
      email,
      photoURL: null,
      createdAt: Date.now(),
      streak: 0,
      longestStreak: 0,
      lastEntryDate: null,
      totalEntries: 0,
      totalWords: 0,
    })
  } catch (e) {
    // 계정만 남고 나머지가 없으면 다음 발급 때 이메일이 겹쳐 막힌다.
    await auth.deleteUser(user.uid).catch(() => {})
    throw e
  }

  return { name, handle, email, password }
}

// ── 실행 ───────────────────────────────────────────────────────────

function die(message: string): never {
  console.error(`\n  ${message}\n`)
  process.exit(1)
}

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

  if (!opts.keyPath) {
    die(
      "서비스 계정 키가 필요해요.\n  --key ./service-account.json 또는 GOOGLE_APPLICATION_CREDENTIALS",
    )
  }

  initializeApp({
    credential: cert(JSON.parse(readFileSync(opts.keyPath, "utf8"))),
  })

  const issued: Issued[] = []
  const failed: string[] = []
  for (const student of opts.students) {
    try {
      issued.push(await issue(student, opts.domain))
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
