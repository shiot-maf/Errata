/**
 * 콘솔이 주고받는 모양.
 *
 * 브라우저도 이 타입을 쓴다. console.ts는 "server-only"를 import하므로
 * 화면이 그 파일을 가리키면 빌드가 깨진다 — 그래서 모양만 따로 둔다.
 */

/** 한 반의 겉모습. 숫자는 명부를 열어야 나온다. */
export interface ClassSummary {
  id: string
  name: string
  term: string | null
  archived: boolean
  /** 명부에 올라 있는 학생 수 (내린 학생 제외) */
  students: number
}

/** 명부 한 줄. */
export interface StudentRow {
  uid: string
  name: string
  handle: string | null
  active: boolean
  /** 서버가 채점을 끝낸 일기 수 = 제출 수 */
  submissions: number
  /** 제출한 글의 단어 수 합 */
  words: number
  /** 지적받은 수 */
  corrections: number
  /** 마지막 제출일. 한 번도 없으면 null */
  lastDateKey: string | null
}

/** 학생 한 명의 일기 한 줄. */
export interface EntryRow {
  id: string
  dateKey: string
  words: number
  /** 서버가 채점했는가 */
  graded: boolean
  corrections: number
  level: string | null
  scores: { grammar: number; vocabulary: number; fluency: number } | null
  /**
   * 학생이 쓴 본문 그대로.
   *
   * 숙제를 보려면 글을 읽어야 한다 — 앞머리만 보여주면 콘솔이 숫자판에
   * 그친다. 학생에게는 쓰기 화면에서 "담당 선생님이 읽습니다"라고 미리
   * 알린다(구멍 13). 알리지 않은 채로 읽는 것이 문제이지, 읽는 것 자체는
   * 숙제니까 정당하다.
   */
  text: string
}

export interface StudentReport {
  uid: string
  name: string
  handle: string | null
  active: boolean
  className: string | null
  submissions: number
  words: number
  corrections: number
  lastDateKey: string | null
  /** 많이 틀린 순서 */
  categories: { category: string; count: number }[]
  entries: EntryRow[]
}


/** 과제 한 줄. 숫자는 낸 학생 수(한 사람이 두 편 내도 하나). */
export interface AssignmentRow {
  id: string
  classId: string
  title: string
  dueAt: number
  minWords: number
  submitted: number
  /** 그중 마감 뒤에 낸 사람 수 */
  late: number
  /** 명부에 올라 있는 학생 수 */
  students: number
}

/** 현황판 한 줄. */
export interface BoardRow {
  uid: string
  name: string
  handle: string | null
  active: boolean
  submitted: boolean
  late: boolean
  words: number
  corrections: number
  dateKey: string | null
}

export interface BoardReport {
  assignment: AssignmentRow
  className: string
  students: BoardRow[]
}

/** 발급된 한 명. 임시 비밀번호는 이 응답에만 있고 어디에도 저장되지 않는다. */
export interface IssuedRow {
  uid: string
  name: string
  handle: string
  email: string
  password: string
}

export interface IssueResult {
  issued: IssuedRow[]
  /** 만들지 못한 사람과 이유. 나머지는 만들어졌다. */
  failed: string[]
}
