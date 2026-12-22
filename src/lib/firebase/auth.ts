import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth"
import { auth } from "./client"

const provider = new GoogleAuthProvider()

export function signInWithGoogle() {
  return signInWithPopup(auth, provider)
}

export function signInWithEmail(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password)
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
