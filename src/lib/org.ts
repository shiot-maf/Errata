/**
 * 학원 — 반, 역할, 자리.
 *
 * 학원이 하나뿐인데 경로에 orgId를 넣는 이유가 있다. 지금은 상수 하나이고
 * 화면에 보이지도 않는다. 나중에 둘째 학원이 생길 때 "학원을 하나 더 만들
 * 수 있게" 하는 일만 남고 경로도 규칙도 그대로다. 반대로 classes를 최상위에
 * 두고 시작하면 그때 전체를 옮겨야 한다. 지금 드는 비용은 경로가 한 단계
 * 깊어지는 것뿐이다.
 *
 * 이 파일은 아무것도 import하지 않는다. 발급·역할 스크립트가 Node의
 * TypeScript 직독으로 이 파일을 그대로 읽기 때문이다 — 규칙을 앱과 두 곳에
 * 적어두면 언젠가 서로 달라진다.
 */

/**
 * 지금은 학원 하나. 환경변수로 덮을 수 있게 열어두되, 기본값으로 돈다 —
 * 선생님이 .env를 만지지 않아도 동작해야 한다.
 */
export const ORG_ID = process.env.NEXT_PUBLIC_ORG_ID?.trim() || "main"

/**
 * 역할은 둘뿐이다.
 *
 * "학원장"을 세 번째 역할로 두지 않았다. 권한이 선생님과 무엇이 다른지
 * 지금은 말할 수 없기 때문이다. 대신 학원 문서가 ownerUid로 주인을
 * 가리킨다 — 쓰이지 않는 역할을 만들어두면 나중에 그 권한을 누군가
 * 추측해서 채운다.
 */
export type Role = "student" | "teacher"

/** 학원 하나. */
export interface Org {
  id: string
  name: string
  /** 이 학원을 세운 선생님. 역할이 아니라 소유다. */
  ownerUid: string
  createdAt: number
}

/**
 * 학원에 속한 사람 하나.
 *
 * teacherUid를 학생 쪽 문서에 둔 것이 핵심이다. "이 학생이 내 학생인가"를
 * 확인할 때 문서 하나만 읽으면 된다. 반 문서가 학생 목록을 배열로 들고
 * 있었다면 규칙이 그 배열을 뒤져야 하고, 그건 Firestore 규칙이 잘 못하는
 * 일이다.
 */
export interface OrgMember {
  uid: string
  role: Role
  /** 콘솔에서 이름을 보려고 복사해둔다. 프로필 문서를 읽지 않아도 되게. */
  name: string
  handle: string | null
  /** 학생이면 속한 반. 선생님이면 null — 선생님은 여러 반을 맡는다. */
  classId: string | null
  /** 학생이면 담당 선생님. 선생님이면 null. */
  teacherUid: string | null
  /** 퇴원한 학생은 지우지 않고 내린다. 일기는 남아야 한다. */
  active: boolean
  createdAt: number
}

/** 반 하나. */
export interface ClassRoom {
  id: string
  name: string
  teacherUid: string
  /** "2026-1학기" 같은 표시용 문자열. 지금은 거르지 않는다. */
  term: string | null
  archived: boolean
  createdAt: number
}

/** 과제 하나. 내는 것은 A5, 자리는 지금 잡아둔다. */
export interface Assignment {
  id: string
  classId: string
  title: string
  /** 마감 시각 */
  dueAt: number
  /** 이만큼은 써야 제출로 친다. 검사는 서버가 한다. */
  minWords: number
  createdAt: number
}

// ── 경로 ───────────────────────────────────────────────────────────
//
// 문자열을 손으로 이어붙이면 한 군데서 오타가 나고, 그 문서는 규칙에
// 걸리지 않는 엉뚱한 자리에 조용히 쌓인다. 한곳에서 만든다.

export const orgPath = (orgId = ORG_ID) => `orgs/${orgId}`
export const memberPath = (uid: string, orgId = ORG_ID) => `orgs/${orgId}/members/${uid}`
export const classPath = (classId: string, orgId = ORG_ID) => `orgs/${orgId}/classes/${classId}`
export const assignmentPath = (id: string, orgId = ORG_ID) => `orgs/${orgId}/assignments/${id}`

/**
 * 서버만 만지는 자리. 규칙에서 클라이언트를 전면 차단한다.
 *
 * usage — 한도 카운터. 학생 문서에 두면 학생이 0으로 되돌릴 수 있다.
 * grading — 서버가 채점했다는 증거. "제출"의 정의가 여기 달려 있다.
 */
export const usagePath = (uid: string, month: string) => `usage/${uid}/months/${month}`
export const gradingPath = (entryId: string) => `grading/${entryId}`

/** "2026-12" — 한도를 세는 달. */
export function monthKey(at: Date = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`
}

/** 학원 계정인가. 개인 사용자와 갈리는 지점이다. */
export function inOrg(profile: { orgId?: string | null } | null | undefined): boolean {
  return Boolean(profile?.orgId)
}

export function isTeacher(role: Role | null | undefined): boolean {
  return role === "teacher"
}
