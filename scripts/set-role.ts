/**
 * 역할을 심거나 옮긴다.
 *
 * init-org가 첫 선생님을 임명하고, issue-student가 학생을 만들면서 함께
 * 심는다. 이 스크립트는 그 뒤에 생기는 일들을 위한 것이다 — 선생님을 한 명
 * 더 들이거나, 학생의 반을 옮기거나, 퇴원한 학생을 내리거나.
 *
 * 쓰는 법
 *   npm run set-role -- --key ./sa.json --who @minji --role student \
 *     --class <반id> --teacher @claire
 *
 *   npm run set-role -- --key ./sa.json --who @jisoo --role teacher
 *   npm run set-role -- --key ./sa.json --who @minji --inactive
 *
 * 역할은 토큰에 실린다. 심어도 그 사람이 들고 있는 토큰에는 아직 없다 —
 * 다시 로그인하거나 앱이 토큰을 새로 받아야 반영된다.
 */

import { ORG_ID, type Role } from "../src/lib/org.ts"
import { die, findPerson, initAdmin, mergeClaims } from "./admin.ts"

interface Options {
  keyPath: string | null
  orgId: string
  who: string | null
  role: Role | null
  classId: string | null
  teacher: string | null
  active: boolean | null
  dryRun: boolean
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    keyPath: null,
    orgId: ORG_ID,
    who: null,
    role: null,
    classId: null,
    teacher: null,
    active: null,
    dryRun: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === "--key") opts.keyPath = next()
    else if (arg === "--org") opts.orgId = next()
    else if (arg === "--who") opts.who = next()
    else if (arg === "--class") opts.classId = next()
    else if (arg === "--teacher") opts.teacher = next()
    else if (arg === "--active") opts.active = true
    else if (arg === "--inactive") opts.active = false
    else if (arg === "--dry-run") opts.dryRun = true
    else if (arg === "--role") {
      const value = next()
      if (value !== "student" && value !== "teacher") {
        die(`역할은 student 또는 teacher 예요. 받은 것: ${value}`)
      }
      opts.role = value
    } else die(`모르는 옵션이에요: ${arg}`)
  }

  if (!opts.who) die("누구인지 알려주세요.\n  --who @minji  (핸들·이메일·uid)")
  if (!opts.role && opts.active === null && !opts.classId && !opts.teacher) {
    die("무엇을 바꿀지 알려주세요.\n  --role / --class / --teacher / --inactive")
  }

  return opts
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (opts.dryRun) {
    console.log(`\n  ${opts.who} →`)
    if (opts.role) console.log(`    역할 ${opts.role}`)
    if (opts.classId) console.log(`    반 ${opts.classId}`)
    if (opts.teacher) console.log(`    담당 ${opts.teacher}`)
    if (opts.active !== null) console.log(`    ${opts.active ? "복귀" : "내림"}`)
    console.log("\n  (연습입니다 — 아무것도 바꾸지 않아요)\n")
    return
  }

  const { auth, db } = initAdmin(opts.keyPath)

  const person = await findPerson(auth, db, opts.who!)
  console.log(`\n  ${person.name} (${person.uid})`)

  const orgSnap = await db.doc(`orgs/${opts.orgId}`).get()
  if (!orgSnap.exists) {
    die(`학원(${opts.orgId})이 아직 없어요. 먼저 npm run init-org 를 돌려주세요.`)
  }

  // 반을 지정했으면 그 반이 진짜 있는지 본다. 없는 반에 넣어두면
  // 콘솔에서 학생이 조용히 사라진다.
  if (opts.classId) {
    const classSnap = await db.doc(`orgs/${opts.orgId}/classes/${opts.classId}`).get()
    if (!classSnap.exists) die(`${opts.classId} 라는 반이 없어요.`)
    console.log(`  반: ${classSnap.get("name")}`)
  }

  let teacherUid: string | undefined
  if (opts.teacher) {
    const found = await findPerson(auth, db, opts.teacher)
    teacherUid = found.uid
    console.log(`  담당: ${found.name}`)
  }

  // 바꾸라고 한 것만 쓴다. 안 준 필드는 건드리지 않는다.
  const patch: Record<string, unknown> = { uid: person.uid, name: person.name }
  if (opts.role) patch.role = opts.role
  if (opts.classId) patch.classId = opts.classId
  if (teacherUid) patch.teacherUid = teacherUid
  if (opts.active !== null) patch.active = opts.active

  const memberRef = db.doc(`orgs/${opts.orgId}/members/${person.uid}`)
  if (!(await memberRef.get()).exists) {
    // 처음 들어오는 사람은 빠진 칸을 채워준다. 반쪽짜리 문서는 콘솔에서
    // undefined로 드러난다.
    patch.createdAt = Date.now()
    patch.handle ??= null
    patch.classId ??= null
    patch.teacherUid ??= null
    patch.active ??= true
    if (!opts.role) die("새로 들어오는 사람은 --role 이 있어야 해요.")
  }
  await memberRef.set(patch, { merge: true })

  if (opts.role) {
    await mergeClaims(auth, person.uid, { orgId: opts.orgId, role: opts.role })
    await db.doc(`diaryUsers/${person.uid}`).set(
      { orgId: opts.orgId, role: opts.role },
      { merge: true },
    )
  }

  /*
   * 내린 사람은 토큰에서도 역할을 뗀다. members의 active만 false로 두면
   * 토큰에는 여전히 선생님이라고 적혀 있고, 서버가 그걸 믿는다.
   */
  if (opts.active === false) {
    await mergeClaims(auth, person.uid, { role: null })
    console.log("  역할을 뗐어요 — 다음 로그인부터 적용됩니다.")
  }

  console.log("  바꿨어요. 본인이 다시 로그인해야 반영됩니다.\n")
}

await main()
