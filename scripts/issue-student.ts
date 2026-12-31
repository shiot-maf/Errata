/**
 * 학생 계정 발급.
 *
 * 계정은 선생님이 대신 만들어준다. 보통은 콘솔 화면에서 하고, 이 스크립트는
 * 두 가지 때문에 남아 있다 — 반을 처음 채울 때 CSV 한 장으로 끝내는 것,
 * 그리고 콘솔에 아직 아무도 들어갈 수 없을 때(첫 선생님 다음의 첫 학생).
 *
 * 만드는 절차는 src/lib/server/students.ts 한 곳에 있다. 콘솔 API도 같은
 * 것을 부른다 — 두 벌이 되면 언젠가 한쪽만 고쳐지고, 그때 반쪽짜리 학생이
 * 생긴다. 여기 있는 것은 명령줄을 읽고 표를 찍는 일뿐이다.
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
import { normalizeHandle } from "../src/lib/handle.ts"
import { ORG_ID } from "../src/lib/org.ts"
import { STUDENT_EMAIL_DOMAIN } from "../src/lib/studentEmail.ts"
import {
  checkStudents,
  issueStudent,
  type IssuedStudent,
  type NewStudent,
  type Seat,
} from "../src/lib/server/students.ts"
import { die, findPerson, initAdmin } from "./admin.ts"

// ── 받아들이는 것들 ────────────────────────────────────────────────

type Student = NewStudent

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

// ── 실행 ───────────────────────────────────────────────────────────

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (opts.students.length === 0) {
    die(
      "발급할 학생이 없어요.\n  --name \"김철수\" --handle chulsoo  또는  --csv students.csv",
    )
  }

  // 형식부터 전부 본다. 절반 만들고 멈추는 것이 제일 나쁘다.
  const problems = checkStudents(opts.students)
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

  const issued: IssuedStudent[] = []
  const failed: string[] = []
  for (const student of opts.students) {
    try {
      issued.push(await issueStudent(auth, db, student, seat, opts.domain))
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
