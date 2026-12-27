import type { Quest } from "./game"
import type { Role } from "./org"
import type { Severity } from "./taxonomy"

/** AI가 짚어낸 실수 하나. Firestore에는 이 형태로 평평하게 저장된다. */
export interface Mistake {
  id: string
  entryId: string
  /** "YYYY-MM-DD" — 일기가 다룬 날짜 */
  dateKey: string
  /** taxonomy.ts의 slug */
  category: string
  severity: Severity
  /** 사용자가 실제로 쓴 표현 */
  original: string
  /** 고친 표현 */
  corrected: string
  /** 한국어 설명 */
  explanation: string
  /** 다음에 안 틀리기 위한 한 줄 팁 (선택) */
  tip?: string
  createdAt: number
  /** 복습 화면에서 몇 번 다시 봤는지 */
  reviewCount: number
  lastReviewedAt?: number
  /** 마지막 복습에서 맞혔는지 */
  lastReviewCorrect?: boolean

  /**
   * 망각곡선 상자 (0~6). 맞힐 때마다 한 칸 오르고 다음 만남이 멀어진다.
   * 마지막 칸이 졸업이다. 이 기능 전에 쌓인 문서에는 없으므로 선택 항목이다.
   */
  box?: number
  /** 다음 복습 시각. 없으면 지금 만기로 본다. */
  dueAt?: number
}

/** 첨삭 전에도 저장되는 일기 한 편 */
export interface Entry {
  id: string
  dateKey: string
  /** 사용자가 쓴 원문 */
  text: string
  wordCount: number
  createdAt: number
  updatedAt: number
  /** 첨삭 결과 — 아직 첨삭 전이면 null */
  feedback: Feedback | null

  /**
   * 어느 과제로 쓴 일기인가. 숙제가 아니면 없다.
   *
   * 날짜만으로는 가를 수 없다 — 마감이 금요일인 과제에 목요일 일기를 쓴
   * 학생과, 그냥 일기를 쓴 학생이 똑같이 보인다. 과제를 내는 것은 A5지만
   * 자리는 지금 잡아둔다.
   */
  assignmentId?: string | null
}

/** AI 첨삭 결과 (일기 문서 안에 통째로 들어간다) */
export interface Feedback {
  /** 전체를 자연스럽게 다시 쓴 버전 */
  correctedText: string
  /** 한국어 총평 */
  overallComment: string
  /** 잘한 점 */
  praise: string[]
  /** 추정 CEFR 레벨 */
  level: string
  scores: {
    grammar: number
    vocabulary: number
    fluency: number
  }
  /** 더 나은 표현 제안 (실수는 아니지만 업그레이드 가능한 것) */
  upgrades: Upgrade[]
  correctionCount: number
  analyzedAt: number
  model: string
}

export interface Upgrade {
  original: string
  better: string
  note: string
}

/** 첨삭 API가 돌려주는 원본 형태 (아직 Firestore용으로 나뉘기 전) */
export interface RawFeedback {
  correctedText: string
  overallComment: string
  praise: string[]
  level: string
  scores: { grammar: number; vocabulary: number; fluency: number }
  corrections: RawCorrection[]
  upgrades: Upgrade[]
}

export interface RawCorrection {
  original: string
  corrected: string
  category: string
  severity: Severity
  explanation: string
  tip?: string
}

export interface UserProfile {
  uid: string
  displayName: string | null
  /**
   * 이 사이트에서 나를 가리키는 하나뿐인 이름 (@ 없이 저장한다).
   * 아직 안 정한 사람이 있으므로 없을 수 있다.
   */
  handle?: string | null
  email: string | null
  photoURL: string | null
  createdAt: number
  /** 연속 작성 일수 */
  streak: number
  longestStreak: number
  lastEntryDate: string | null
  totalEntries: number
  totalWords: number
  /** 한 주에 목표로 하는 일기 편수 */
  weeklyGoal: number

  // ── 게이미피케이션 (WriterQuest의 체계를 가져옴) ──
  level: number
  exp: number
  /** 마일스톤 레벨에서 얻은 칭호 */
  titles: string[]
  quests: Quest[]

  /**
   * 처음 쓰기 전에 묻는 두 문항. 아직 안 물었으면 없다(undefined).
   * 건너뛴 사람은 답이 null로 남는다 — "안 물었다"와 "안 답했다"를 가른다.
   */
  survey?: WritingSurvey
  /** 일기 입력창에 문장 틀 블록을 보여줄지. 설문으로 정해지고 설정에서 바꾼다. */
  templates?: boolean

  // ── 학원 ──
  //
  // 개인 사용자에게는 둘 다 없다. 있으면 학원 계정이고, 그때부터 화면이
  // 갈린다 — 첨삭은 학원 키로 가고, 설정의 API 키 칸은 사라지고, 쓰기
  // 화면에 "선생님이 읽습니다"가 붙는다.
  //
  // 진짜 권한은 토큰의 커스텀 클레임이 쥔다. 이 두 필드는 그 사본이다.
  // 클레임은 토큰을 새로 받아야 반영되므로 첫 로그인에는 비어 있을 수
  // 있는데, 그때 화면이 개인 모드로 뜨는 것을 막는 보조 신호다.
  // 문서는 학생이 고칠 수 있으니 서버는 절대 이것을 믿지 않는다.
  orgId?: string | null
  role?: Role | null
}

export type EnglishLevel = "beginner" | "intermediate" | "advanced"
export type DiaryBurden = "heavy" | "some" | "light"

export interface WritingSurvey {
  level: EnglishLevel | null
  burden: DiaryBurden | null
  answeredAt: number
}

/** 저장함에 담아둔 표현 */
export interface SavedItem {
  id: string
  /**
   * correction — 교정 카드에서 담은 것 (내가 쓴 표현 ↔ 고친 표현)
   * phrase     — "더 자연스럽게" 제안에서 담은 것
   * selection  — 교정된 일기를 읽다가 드래그해서 담은 것 (정답 짝이 없다)
   */
  kind: "correction" | "phrase" | "selection"
  /** 원본 mistake의 id 또는 upgrade 인덱스 — 같은 걸 두 번 담지 않으려고 쓴다 */
  sourceId: string
  entryId: string
  dateKey: string
  /** 내가 쓴 표현. selection이면 긁어서 담은 표현 그 자체 */
  front: string
  /** 고친 / 더 나은 표현. selection은 짝이 없어서 빈 문자열이다 */
  back: string
  note: string
  category?: string
  createdAt: number

  /**
   * 복습 일정. 실수와 같은 상자를 쓴다 — 담아둔 표현도 잊어버리기는 마찬가지다.
   * (정답 짝이 없는 selection은 문제로 만들 수 없어 일정이 붙지 않는다.)
   */
  box?: number
  dueAt?: number
  reviewCount?: number
  lastReviewedAt?: number
  lastReviewCorrect?: boolean
}
