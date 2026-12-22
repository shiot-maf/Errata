/**
 * 학생 로그인 주소.
 *
 * 학생 계정에는 받지 않는 주소를 붙인다(`chulsoo@…`). 메일이 갈 곳이 없으니
 * 스스로 비밀번호를 되돌릴 수 없고, 재발급은 선생님을 거친다. 의도한 것이다.
 *
 * 문제는 학생이 그 주소를 외울 이유가 없다는 것이다. 자기 이름은 @chulsoo로
 * 알고 있다. 그래서 로그인 칸은 둘 다 받고, @가 없으면 여기서 주소를 만든다.
 *
 * 이 파일은 일부러 아무것도 import하지 않는다. 발급 스크립트가 Node에서
 * 그대로 불러다 쓰기 때문이다 — 두 곳이 다른 주소를 만들면 학생이 못 들어온다.
 */

/** 발급 스크립트와 앱이 같은 값을 써야 한다. 바꾸면 기존 학생 계정도 함께 옮겨야 한다. */
export const STUDENT_EMAIL_DOMAIN =
  process.env.NEXT_PUBLIC_STUDENT_EMAIL_DOMAIN ?? "diaryecho.firebaseapp.com"

/** 핸들 다듬기 — 규칙의 본가는 handle.ts다. 여기서는 주소를 만들 만큼만 한다. */
function tidy(input: string): string {
  return input.trim().replace(/^@+/, "").toLowerCase()
}

/**
 * 로그인 칸에 적힌 것을 Firebase가 아는 주소로 바꾼다.
 * 이미 주소면 그대로 두고, 핸들이면 학생 도메인을 붙인다.
 */
export function toLoginEmail(input: string, domain = STUDENT_EMAIL_DOMAIN): string {
  const value = input.trim()
  if (value.includes("@")) return value
  return `${tidy(value)}@${domain}`
}
