/**
 * 단어 세기.
 *
 * db.ts 안에 있었는데 서버도 같은 수를 세어야 해서 꺼냈다. db.ts는 브라우저용
 * Firebase SDK를 들고 있어서 서버에서 부를 수 없다.
 *
 * 세는 쪽이 둘이면 반드시 어긋난다. "분량이 모자라요"라고 돌려보내면서
 * 화면에는 충분하다고 적혀 있는, 설명하기 어려운 상태가 된다.
 */
export function countWords(text: string): number {
  const trimmed = text.trim()
  return trimmed ? trimmed.split(/\s+/).length : 0
}
