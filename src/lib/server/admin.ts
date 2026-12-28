import "server-only"

import { cert, getApps, initializeApp, type App } from "firebase-admin/app"
import { getAuth, type Auth } from "firebase-admin/auth"
import { getFirestore, type Firestore } from "firebase-admin/firestore"

/**
 * 서버 쪽 Firebase.
 *
 * 브라우저의 firebase/client.ts와 완전히 다른 물건이다. 저쪽은 규칙을
 * 통과해야 하고 이쪽은 통과하지 않는다. 그래서 이 파일이 닿는 모든 곳은
 * "누가 요청했는지"를 스스로 확인해야 한다 — 규칙이 대신 막아주지 않는다.
 *
 * server-only를 맨 위에 둔 이유. 이 파일이 실수로 클라이언트 번들에 끌려
 * 들어가면 서비스 계정 키가 브라우저로 내려간다. 그 사고는 조용히 나므로
 * 빌드가 깨지게 만들어둔다.
 */

let cached: { auth: Auth; db: Firestore } | null = null

/**
 * 서비스 계정 키를 base64 한 줄로 받는다.
 *
 * JSON의 private_key에는 개행이 들어 있어서 환경변수에 그대로 넣으면 자주
 * 깨진다. 더 고약한 것은 그 사실이 배포한 뒤에야 드러난다는 점이다.
 * 관리자 스크립트(scripts/admin.ts)도 같은 형식을 쓴다.
 *
 *   base64 -w0 service-account.json   # 리눅스
 *   base64 -i service-account.json    # 맥
 */
function credential(): Record<string, unknown> {
  const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_B64?.trim()
  if (!encoded) {
    throw new ServerConfigError(
      "FIREBASE_SERVICE_ACCOUNT_B64 가 없어요. 서버가 Firebase에 닿을 수 없습니다.",
    )
  }

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"))
  } catch {
    throw new ServerConfigError(
      "FIREBASE_SERVICE_ACCOUNT_B64 를 읽지 못했어요. base64 한 줄이 맞는지 확인해주세요.",
    )
  }

  for (const field of ["project_id", "private_key", "client_email"]) {
    if (!parsed[field]) {
      throw new ServerConfigError(`서비스 계정 키에 ${field} 가 없어요.`)
    }
  }
  return parsed
}

/** 설정이 모자라서 아예 시작할 수 없는 경우. 사용자 잘못이 아니다. */
export class ServerConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ServerConfigError"
  }
}

/**
 * Admin SDK를 깨운다.
 *
 * 서버리스에서는 같은 인스턴스가 여러 요청을 받으므로 두 번 깨우면
 * "앱이 이미 있다"로 죽는다. getApps()로 한 번만 만든다.
 */
export function admin(): { auth: Auth; db: Firestore } {
  if (cached) return cached

  const app: App = getApps()[0] ?? initializeApp({ credential: cert(credential() as Parameters<typeof cert>[0]) })
  cached = { auth: getAuth(app), db: getFirestore(app) }
  return cached
}
