/**
 * 일기 문장 틀.
 *
 * 완성된 문장이 아니라 빈칸이 있는 "틀"만 준다. 이 앱은 틀린 채로 끝까지 쓴
 * 문장이 가장 좋은 데이터라는 전제로 돌아간다 — 완성문을 그대로 붙여 넣으면
 * 첨삭할 거리도, 쌓일 실수도 없다. 빈칸을 채우는 부분은 반드시 자기 말이어야
 * 하므로 첫 문장을 시작하는 부담만 덜어주고 나머지는 남겨둔다.
 *
 * 빈칸은 BLANK 하나로 통일한다. 넣은 뒤 첫 빈칸을 골라두면 바로 타이핑해서
 * 덮어쓸 수 있다.
 */
import type { WritingSurvey } from "./types"

export const BLANK = "___"

/**
 * 문장 틀은 모두에게 주지 않는다. 시작이 막히는 사람에게는 문턱을 낮춰주지만,
 * 이미 쓸 줄 아는 사람에게는 같은 틀만 반복하게 만드는 버팀목이 된다.
 * 수준이 낮다고 했거나 일기가 부담된다고 한 사람에게만 켠다.
 */
export function wantsTemplates(s: Pick<WritingSurvey, "level" | "burden">): boolean {
  return s.level === "beginner" || s.burden === "heavy"
}

export interface SentenceTemplate {
  en: string
  ko: string
}

export const SENTENCE_TEMPLATES: SentenceTemplate[] = [
  { en: `Today I ${BLANK}.`, ko: "오늘 나는 ~했다" },
  { en: `The best part of today was ${BLANK}.`, ko: "오늘 제일 좋았던 건 ~" },
  { en: `I was a bit annoyed because ${BLANK}.`, ko: "~해서 좀 짜증났다" },
  { en: `I had ${BLANK} for lunch, and it was ${BLANK}.`, ko: "점심으로 ~를 먹었는데 ~했다" },
  { en: `I talked to ${BLANK} about ${BLANK}.`, ko: "~와 ~에 대해 이야기했다" },
  { en: `I'm looking forward to ${BLANK}.`, ko: "~가 기대된다" },
  { en: `I decided to ${BLANK} because ${BLANK}.`, ko: "~하기로 했다, 왜냐하면 ~" },
  { en: `What surprised me was ${BLANK}.`, ko: "놀라웠던 건 ~" },
  { en: `If I could redo today, I would ${BLANK}.`, ko: "오늘을 다시 한다면 ~할 것이다" },
  { en: `I've been thinking about ${BLANK} lately.`, ko: "요즘 ~에 대해 생각하고 있다" },
  { en: `I wish I had ${BLANK}.`, ko: "~했더라면 좋았을 텐데" },
  { en: `Tomorrow, I'm going to ${BLANK}.`, ko: "내일은 ~할 것이다" },
]

/**
 * 커서 자리에 틀을 끼워 넣는다. 앞 글자와 붙지 않게 필요한 만큼만 띄우고,
 * 넣은 뒤 고를 첫 빈칸의 위치를 돌려준다.
 */
export function insertTemplate(
  text: string,
  at: number,
  template: string,
): { text: string; select: [number, number] } {
  let pos = Math.max(0, Math.min(at, text.length))
  // 빈칸을 채운 직후엔 커서가 틀의 마침표 바로 앞에 있다. 거기 끼우면 문장이
  // 둘로 쪼개지므로, 커서 바로 뒤의 문장부호는 건너뛰고 그 뒤에 넣는다.
  const tail = /^[.!?,;:"')]+/.exec(text.slice(pos))
  if (tail) pos += tail[0].length
  const before = text.slice(0, pos)
  const after = text.slice(pos)
  const lead = before === "" || /\s$/.test(before) ? "" : " "
  const trail = after === "" || /^\s/.test(after) ? "" : " "
  const inserted = lead + template + trail
  const start = before.length + lead.length
  const blankAt = template.indexOf(BLANK)
  const select: [number, number] =
    blankAt >= 0
      ? [start + blankAt, start + blankAt + BLANK.length]
      : [start + template.length, start + template.length]
  return { text: before + inserted + after, select }
}
