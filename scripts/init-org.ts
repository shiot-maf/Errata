/**
 * 학원을 세운다. 한 번만 하는 일이다.
 *
 * 만드는 것은 셋.
 *   1. 학원 문서 — 이름과 주인
 *   2. 첫 반
 *   3. 선생님 자리 — members 문서, 커스텀 클레임, 프로필의 orgId/role
 *
 * 쓰는 법
 *   npm run init-org -- --key ./service-account.json \
 *     --name "클레어 영어" --teacher @claire --class "중2 수요반"
 *
 *   --dry-run 을 붙이면 아무것도 만들지 않고 무엇을 할지만 보여준다.
 *
 * 두 번 돌려도 안전하다. 이미 있는 학원은 덮지 않고, 반만 하나 더 생긴다.
 */

import { ORG_ID, type ClassRoom, type OrgMember } from "../src/lib/org.ts"
import { die, findPerson, initAdmin, mergeClaims } from "./admin.ts"

interface Options {
  keyPath: string | null
  orgId: string
  name: string | null
  teacher: string | null
  className: string | null
  term: string | null
  dryRun: boolean
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    keyPath: null,
    orgId: ORG_ID,
    name: null,
    teacher: null,
    className: null,
    term: null,
    dryRun: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === "--key") opts.keyPath = next()
    else if (arg === "--org") opts.orgId = next()
    else if (arg === "--name") opts.name = next()
    else if (arg === "--teacher") opts.teacher = next()
    else if (arg === "--class") opts.className = next()
    else if (arg === "--term") opts.term = next()
    else if (arg === "--dry-run") opts.dryRun = true
    else die(`모르는 옵션이에요: ${arg}`)
  }

  if (!opts.name) die('학원 이름이 필요해요.\n  --name "클레어 영어"')
  if (!opts.teacher) die("선생님이 필요해요.\n  --teacher @claire  (핸들·이메일·uid)")

  return opts
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  console.log(`\n  학원 ${opts.name}  (id: ${opts.orgId})`)
  console.log(`  선생님 ${opts.teacher}`)
  if (opts.className) console.log(`  첫 반 ${opts.className}`)

  if (opts.dryRun) {
    console.log("\n  (연습입니다 — 아무것도 만들지 않아요)\n")
    return
  }

  const { auth, db } = initAdmin(opts.keyPath)

  /*
   * 선생님이 먼저 있어야 한다. 구글로든 이메일로든 한 번은 로그인해서
   * 계정이 만들어진 뒤에 임명한다 — 없는 사람을 선생님으로 만들 수는 없다.
   */
  const teacher = await findPerson(auth, db, opts.teacher!)
  console.log(`\n  찾았어요: ${teacher.name} (${teacher.uid})`)

  const now = Date.now()
  const orgRef = db.doc(`orgs/${opts.orgId}`)
  const existing = await orgRef.get()

  if (existing.exists) {
    // 이미 있는 학원은 덮지 않는다. 주인이 바뀌면 조용한 사고가 된다.
    console.log(`  학원이 이미 있어요 — 그대로 둡니다 (주인: ${existing.get("ownerUid")})`)
  } else {
    await orgRef.set({
      id: opts.orgId,
      name: opts.name,
      ownerUid: teacher.uid,
      createdAt: now,
    })
    console.log("  학원 문서를 만들었어요.")
  }

  let classId: string | null = null
  if (opts.className) {
    /*
     * 반 id는 자동으로 받는다. 이름에서 만들면 "중2 수요반" 같은 한국어가
     * 경로에 들어가고, 반 이름을 고치는 순간 id와 어긋난다.
     */
    const classRef = db.collection(`orgs/${opts.orgId}/classes`).doc()
    const room: ClassRoom = {
      id: classRef.id,
      name: opts.className,
      teacherUid: teacher.uid,
      term: opts.term,
      archived: false,
      createdAt: now,
    }
    await classRef.set(room)
    classId = classRef.id
    console.log(`  반을 만들었어요: ${opts.className} (${classId})`)
  }

  // 선생님 자리. 학생과 같은 모양이되 classId와 teacherUid가 비어 있다 —
  // 선생님은 여러 반을 맡고, 자기 위에 담당 선생님이 없다.
  const member: OrgMember = {
    uid: teacher.uid,
    role: "teacher",
    name: teacher.name,
    handle: null,
    classId: null,
    teacherUid: null,
    active: true,
    createdAt: now,
  }
  await db.doc(`orgs/${opts.orgId}/members/${teacher.uid}`).set(member, { merge: true })

  await mergeClaims(auth, teacher.uid, { orgId: opts.orgId, role: "teacher" })

  /*
   * 프로필 문서에도 적어둔다. 진짜 권한은 클레임이 쥐지만, 클레임은 토큰을
   * 새로 받아야 반영된다. 그 사이 화면이 개인 모드로 뜨는 것을 막는 보조
   * 신호다. 서버는 이 필드를 믿지 않는다.
   */
  await db.doc(`diaryUsers/${teacher.uid}`).set(
    { orgId: opts.orgId, role: "teacher" },
    { merge: true },
  )

  console.log("  선생님으로 임명했어요.")
  console.log(
    "\n  다음은 학생 발급입니다." +
      `\n  npm run issue-student -- --key <키> ${classId ? `--class ${classId} ` : ""}--csv students.csv` +
      "\n\n  선생님은 한 번 로그아웃했다 들어와야 역할이 붙습니다.\n",
  )
}

await main()
