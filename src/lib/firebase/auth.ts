import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth"
import { auth } from "./client"
import { setProfileName } from "./db"
import { isDemo } from "../demo/store"

const provider = new GoogleAuthProvider()

export function signInWithGoogle() {
  return signInWithPopup(auth, provider)
}

export function signInWithEmail(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password)
}

/**
 * 이름 바꾸기.
 *
 * 이름이 두 군데에 산다. Firebase 계정의 displayName과 프로필 문서의
 * 같은 이름이다. 화면은 프로필 문서를 읽지만, 계정 쪽을 안 고치면 다음에
 * 로그인했을 때 둘이 어긋나 보인다. 함께 고친다.
 *
 * 한동안은 이름을 넣을 곳이 가입 양식뿐이었다. 가입을 닫으면서 그 입구가
 * 사라졌고, 선생님이 발급한 계정도 스스로 이름을 못 고치게 됐다.
 */
export async function changeDisplayName(name: string): Promise<void> {
  if (isDemo()) throw new Error("데모 모드에서는 이름을 바꿀 수 없어요.")

  const user = auth.currentUser
  if (!user) throw new Error("로그인이 풀렸어요. 다시 들어와주세요.")

  const displayName = name.trim()
  if (!displayName) throw new Error("이름을 입력해주세요.")

  await updateProfile(user, { displayName })
  await setProfileName(user.uid, displayName)
}

export function signOutUser() {
  return signOut(auth)
}

export function onAuthChange(cb: (user: User | null) => void) {
  return onAuthStateChanged(auth, cb)
}

/**
 * Firebase의 오류 코드를 사람 말로.
 *
 * 코드를 그대로 흘리면 "auth/invalid-credential"이 화면에 뜬다. 무엇을
 * 해야 하는지 말해주는 편이 낫다.
 */
export function authErrorMessage(e: unknown): string {
  const code = (e as { code?: string }).code ?? ""
  switch (code) {
    case "auth/email-already-in-use":
      return "이미 가입된 이메일이에요. 로그인해주세요."
    case "auth/invalid-email":
      return "이메일 주소 형식이 아니에요."
    case "auth/weak-password":
      return "비밀번호가 너무 짧아요. 6자 이상으로 해주세요."
    case "auth/missing-password":
      return "비밀번호를 입력해주세요."
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "이메일이나 비밀번호가 맞지 않아요."
    case "auth/too-many-requests":
      return "시도가 너무 잦아요. 잠시 후 다시 해주세요."
    case "auth/network-request-failed":
      return "네트워크에 연결하지 못했어요."
    case "auth/popup-closed-by-user":
      return "로그인 창이 닫혔어요."
    case "auth/unauthorized-domain":
      return "이 도메인이 Firebase에 등록되지 않았어요. 콘솔의 승인된 도메인에 추가해주세요."
    case "auth/admin-restricted-operation":
      // 콘솔에서 가입(create)을 꺼두면 이 코드가 온다. 막아둔 게 맞으므로
      // 오류라기보다 안내다 — 어디로 가야 하는지만 말해준다.
      return "이 사이트는 가입을 받지 않아요. 계정은 선생님이 발급합니다."
    case "auth/operation-not-allowed":
      // 콘솔에서 이메일 로그인을 켜지 않았을 때. 코드를 그대로 보여주면
      // 사용자는 자기 잘못인 줄 안다.
      return "이메일 가입이 아직 켜져 있지 않아요. (Firebase 콘솔 → Authentication → Sign-in method)"
    default:
      return "문제가 생겼어요. 잠시 후 다시 시도해주세요."
  }
}

export type { User }
