/**
 * 관리자 스크립트의 공용 바닥.
 *
 * 세 스크립트(init-org, set-role, issue-student)가 똑같이 하는 일이 있다 —
 * 서비스 계정 키를 찾아 들고, Admin SDK를 깨우고, "이 사람"을 핸들이나
 * 이메일로 찾아내고, 틀렸을 때 사람이 읽을 수 있게 죽는 것. 한곳에 둔다.
 *
 * 앞으로 A3에서 서버가 같은 일을 하게 되면 이 파일이 그 모양의 초안이 된다.
 */

import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import type { Auth } from "firebase-admin/auth"
import type { Firestore } from "firebase-admin/firestore"

/*
 * firebase-admin은 CommonJS다. strip-types로 도는 ESM에서는 require로 집는다.
 * 모듈형 진입점(firebase-admin/app 등)을 쓴다 — 예전의 admin.auth() 묶음은
 * v13부터 갈라졌다.
 */
const require = createRequire(import.meta.url)
const { initializeApp, cert } = require("firebase-admin/app") as typeof import("firebase-admin/app")
const { getAuth } = require("firebase-admin/auth") as typeof import("firebase-admin/auth")
const { getFirestore } = require("firebase-admin/firestore") as typeof import("firebase-admin/firestore")

/** 사람이 읽을 수 있게 죽는다. 스택 트레이스는 도움이 안 된다. */
export function die(message: string): never {
  console.error(`\n  ${message}\n`)
  process.exit(1)
}

/**
 * 서비스 계정 키를 찾는다. 세 군데를 본다.
 *
 *   1. --key로 받은 파일 경로
 *   2. GOOGLE_APPLICATION_CREDENTIALS (구글 도구들의 관례)
 *   3. FIREBASE_SERVICE_ACCOUNT_B64 — base64 한 줄
 *
 * 셋째가 있는 이유. 서비스 계정 JSON의 private_key에는 개행이 들어 있어서
 * 환경변수에 그대로 넣으면 자주 깨진다. 더 고약한 것은 그 사실이 배포한
 * 뒤에야 "private key 형식 오류"로 드러난다는 점이다. base64로 한 줄을
 * 만들어 넣고 여기서 푼다. 서버(A2)도 같은 형식을 쓴다.
 *
 *   base64 -w0 service-account.json     # 리눅스
 *   base64 -i service-account.json      # 맥
 */
export function loadCredential(keyPath: string | null): Record<string, unknown> {
  const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_B64?.trim()
  const path = keyPath ?? process.env.GOOGLE_APPLICATION_CREDENTIALS ?? null

  let raw: string
  let where: string

  if (path) {
    where = path
    try {
      raw = readFileSync(path, "utf8")
    } catch {
      die(`서비스 계정 키 파일을 못 열었어요: ${path}`)
    }
  } else if (encoded) {
    where = "FIREBASE_SERVICE_ACCOUNT_B64"
    raw = Buffer.from(encoded, "base64").toString("utf8")
  } else {
    die(
      "서비스 계정 키가 필요해요." +
        "\n  --key ./service-account.json" +
        "\n  또는 GOOGLE_APPLICATION_CREDENTIALS / FIREBASE_SERVICE_ACCOUNT_B64" +
        "\n\n  Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성",
    )
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(raw)
  } catch {
    die(
      `${where} 의 내용이 JSON이 아니에요.` +
        "\n  base64로 넣었다면 줄바꿈 없이 한 줄인지 확인해주세요 (base64 -w0).",
    )
  }

  // 진짜 키인지 미리 본다. 아니면 Admin SDK가 한참 뒤에 엉뚱한 말로 죽는다.
  for (const field of ["project_id", "private_key", "client_email"]) {
    if (!parsed[field]) die(`${where} 에 ${field} 가 없어요. 서비스 계정 키가 맞나요?`)
  }

  return parsed
}

/** Admin SDK를 깨우고 손잡이 둘을 돌려준다. */
export function initAdmin(keyPath: string | null): { auth: Auth; db: Firestore } {
  const credential = loadCredential(keyPath)
  try {
    initializeApp({ credential: cert(credential as Parameters<typeof cert>[0]) })
  } catch (e) {
    /*
     * 칸은 다 있는데 private_key가 깨진 경우가 여기로 온다. 그대로 두면
     * 선생님 화면에 자바스크립트 스택 트레이스가 쏟아진다. 거의 언제나
     * 원인은 하나다 — 개행이 상한 것.
     */
    die(
      `서비스 계정 키를 Firebase가 받아주지 않았어요.\n  ${(e as Error).message}` +
        "\n\n  private_key의 줄바꿈이 상했을 때 주로 납니다." +
        "\n  받은 JSON 파일을 고치지 말고 그대로 --key 로 넘기거나," +
        "\n  base64 한 줄로 만들어 FIREBASE_SERVICE_ACCOUNT_B64 에 넣어주세요.",
    )
  }
  return { auth: getAuth(), db: getFirestore() }
}

/**
 * "이 사람"을 찾는다. 핸들(@chulsoo 또는 chulsoo), 이메일, uid 아무거나 받는다.
 *
 * 선생님이 자기 uid를 외우고 있을 리 없다. 핸들로 부를 수 있어야 한다.
 */
export async function findPerson(
  auth: Auth,
  db: Firestore,
  who: string,
): Promise<{ uid: string; name: string; email: string | null }> {
  const value = who.trim()
  if (!value) die("누구인지 알려주세요 — 핸들, 이메일, 또는 uid.")

  // 이메일처럼 생겼으면 이메일로 찾는다.
  if (value.includes("@") && !value.startsWith("@")) {
    try {
      const user = await auth.getUserByEmail(value)
      return { uid: user.uid, name: user.displayName ?? value, email: user.email ?? null }
    } catch {
      die(`${value} 로 된 계정을 못 찾았어요.`)
    }
  }

  // @를 떼고 핸들로 본다. 핸들 컬렉션이 uid를 가리킨다.
  const handle = value.replace(/^@+/, "").toLowerCase()
  const snap = await db.collection("handles").doc(handle).get()
  if (snap.exists) {
    const uid = snap.get("uid") as string
    const user = await auth.getUser(uid).catch(() => null)
    return {
      uid,
      name: user?.displayName ?? handle,
      email: user?.email ?? null,
    }
  }

  // 마지막으로 uid 그대로.
  const user = await auth.getUser(value).catch(() => null)
  if (user) {
    return { uid: user.uid, name: user.displayName ?? value, email: user.email ?? null }
  }

  die(`${value} 에 해당하는 사람을 못 찾았어요. 핸들·이메일·uid 중 하나여야 해요.`)
}

/**
 * 커스텀 클레임을 심는다.
 *
 * 이미 있는 클레임은 덮어쓰지 않고 합친다. setCustomUserClaims는 통째로
 * 바꾸는 함수라, 모르고 부르면 남이 심어둔 것이 조용히 사라진다.
 *
 * 심어도 그 사람이 들고 있는 토큰에는 아직 없다. 다음에 토큰을 새로 받아야
 * 반영된다 — 앱은 로그인 직후 getIdToken(true)로 한 번 강제로 받는다.
 */
export async function mergeClaims(
  auth: Auth,
  uid: string,
  claims: Record<string, unknown>,
): Promise<void> {
  const user = await auth.getUser(uid)
  await auth.setCustomUserClaims(uid, { ...(user.customClaims ?? {}), ...claims })
}
