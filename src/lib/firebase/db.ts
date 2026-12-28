import {
  collection,
  doc,
  deleteDoc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from "firebase/firestore"
import { db } from "./client"
import type {
  Entry,
  Feedback,
  Mistake,
  RawFeedback,
  SavedItem,
  UserProfile,
  WritingSurvey,
} from "../types"
import { wantsTemplates } from "../templates"
import { countWords } from "../words"
import type { Severity } from "../taxonomy"
import { nextStreak, toDateKey } from "../dates"
import { nextSchedule, type Grade, type Scheduled } from "../review/schedule"
import type { ReviewItem } from "../review/item"
import { demoStore, isDemo } from "../demo/store"
import {
  applyExp,
  applyQuests,
  defaultQuests,
  mergeQuests,
  notify,
  resetQuests,
  type Quest,
  type QuestBump,
} from "../game"

/*
 * Firestore 구조
 *   diaryUsers/{uid}                        → UserProfile
 *   diaryUsers/{uid}/entries/{entryId}      → Entry (원문 + 첨삭 결과)
 *   diaryUsers/{uid}/mistakes/{mistakeId}   → Mistake (집계·복습용 평면 컬렉션)
 *
 * 실수를 일기 문서 안에만 두지 않고 별도 컬렉션으로도 평평하게 쌓는 게 핵심이다.
 * 그래야 "지난 3개월 동안 전치사를 몇 번 틀렸나" 같은 질문에 일기를 전부
 * 열어보지 않고 답할 수 있다.
 */

const userRef = (uid: string) => doc(db, "diaryUsers", uid)
const entriesRef = (uid: string) => collection(db, "diaryUsers", uid, "entries")
const entryRef = (uid: string, id: string) => doc(db, "diaryUsers", uid, "entries", id)
const mistakesRef = (uid: string) => collection(db, "diaryUsers", uid, "mistakes")
const savedRef = (uid: string) => collection(db, "diaryUsers", uid, "saved")

// ── 프로필 ────────────────────────────────────────────────────────

export async function ensureProfile(user: {
  uid: string
  displayName: string | null
  email: string | null
  photoURL: string | null
}): Promise<UserProfile> {
  if (isDemo()) return demoStore.profile()
  const snap = await getDoc(userRef(user.uid))
  if (snap.exists()) return withGameDefaults(snap.data() as UserProfile)

  const profile: UserProfile = {
    uid: user.uid,
    displayName: user.displayName,
    // 핸들은 가입 직후에 따로 잡는다 — 유일성 때문에 별도 컬렉션을 쓴다
    handle: null,
    email: user.email,
    photoURL: user.photoURL,
    createdAt: Date.now(),
    streak: 0,
    longestStreak: 0,
    lastEntryDate: null,
    totalEntries: 0,
    totalWords: 0,
    weeklyGoal: 3,
    level: 1,
    exp: 0,
    titles: [],
    quests: defaultQuests(),
  }
  await setDoc(userRef(user.uid), profile)
  return profile
}

/**
 * 이름만 고쳐 넣는다.
 *
 * 이메일로 가입할 때 필요하다. 계정이 만들어지는 순간 onAuthStateChanged가
 * 먼저 울려서 ensureProfile이 이름 없는 문서를 만들어버릴 수 있는데, 그
 * 경합을 이기려 애쓰는 것보다 나중에 한 번 덮는 쪽이 확실하다.
 */
export async function setProfileName(uid: string, name: string): Promise<void> {
  if (isDemo()) return
  await updateDoc(userRef(uid), { displayName: name })
}

export async function getProfile(uid: string): Promise<UserProfile | null> {
  if (isDemo()) return demoStore.profile()
  const snap = await getDoc(userRef(uid))
  if (!snap.exists()) return null
  return withGameDefaults(snap.data() as UserProfile)
}

/**
 * 주간 목표와 게임 필드는 앱이 굴러간 뒤에 추가됐다.
 * 그 전에 만들어진 문서를 읽을 때 빈 자리를 메운다.
 */
function withGameDefaults(data: UserProfile): UserProfile {
  return {
    ...data,
    weeklyGoal: data.weeklyGoal ?? 3,
    level: data.level ?? 1,
    exp: data.exp ?? 0,
    titles: data.titles ?? [],
    // 나중에 추가된 퀘스트가 기존 사용자에게도 보이도록 합친다
    quests: mergeQuests(data.quests),
  }
}

export async function setWeeklyGoal(uid: string, goal: number): Promise<void> {
  if (isDemo()) return demoStore.setWeeklyGoal(Math.max(1, Math.min(7, goal)))
  await updateDoc(userRef(uid), { weeklyGoal: Math.max(1, Math.min(7, goal)) })
}

/** 처음 쓰기 전 설문. 답에 따라 문장 틀을 켤지도 같이 정한다. */
export async function saveWritingSurvey(uid: string, survey: WritingSurvey): Promise<void> {
  const patch = { survey, templates: wantsTemplates(survey) }
  if (isDemo()) return demoStore.patchProfile(patch)
  await updateDoc(userRef(uid), patch)
}

/** 설정에서 문장 틀을 직접 켜고 끈다 — 설문 결과보다 본인 선택이 앞선다. */
export async function setTemplates(uid: string, on: boolean): Promise<void> {
  if (isDemo()) return demoStore.patchProfile({ templates: on })
  await updateDoc(userRef(uid), { templates: on })
}

// ── 일기 ──────────────────────────────────────────────────────────

function toEntry(snap: QueryDocumentSnapshot): Entry {
  const d = snap.data()
  return {
    id: snap.id,
    dateKey: d.dateKey,
    text: d.text ?? "",
    wordCount: d.wordCount ?? 0,
    createdAt: d.createdAt ?? 0,
    updatedAt: d.updatedAt ?? d.createdAt ?? 0,
    feedback: (d.feedback as Feedback | undefined) ?? null,
  }
}

// 세는 일 자체는 words.ts로 갔다 — 서버도 같은 수를 세야 한다.
// 부르는 화면들이 여기서 가져다 쓰고 있었으므로 그대로 내보낸다.
export { countWords }

/**
 * 일기를 저장한다. 하루에 여러 편도 쓸 수 있게 entryId는 날짜와 무관한
 * 자동 ID를 쓰고, dateKey는 필드로만 들고 간다.
 */
export async function saveEntry(
  uid: string,
  input: { id?: string; dateKey: string; text: string; assignmentId?: string | null },
): Promise<string> {
  if (isDemo()) return demoStore.saveEntry(input)
  const isNew = !input.id
  const ref = input.id ? entryRef(uid, input.id) : doc(entriesRef(uid))
  const now = Date.now()
  const wordCount = countWords(input.text)

  if (isNew) {
    await setDoc(ref, {
      dateKey: input.dateKey,
      text: input.text,
      wordCount,
      createdAt: now,
      updatedAt: now,
      feedback: null,
      // 어느 과제로 쓴 글인가. 숙제가 아니면 null이다. 서버는 이 값을
      // 그대로 믿지 않고 과제를 찾아본 뒤 채점 증거에 따로 적는다.
      assignmentId: input.assignmentId ?? null,
    })
    await bumpProfileForNewEntry(uid, input.dateKey, wordCount)
  } else {
    await updateDoc(ref, {
      text: input.text,
      wordCount,
      updatedAt: now,
      ...(input.assignmentId === undefined ? {} : { assignmentId: input.assignmentId }),
    })
  }
  return ref.id
}

async function bumpProfileForNewEntry(uid: string, dateKey: string, words: number) {
  const profile = await getProfile(uid)
  if (!profile) return
  const streak = nextStreak(profile.lastEntryDate, profile.streak, dateKey)
  await updateDoc(userRef(uid), {
    totalEntries: (profile.totalEntries ?? 0) + 1,
    totalWords: (profile.totalWords ?? 0) + words,
    streak,
    longestStreak: Math.max(profile.longestStreak ?? 0, streak),
    lastEntryDate: dateKey > (profile.lastEntryDate ?? "") ? dateKey : profile.lastEntryDate,
  })
}

export async function getEntry(uid: string, id: string): Promise<Entry | null> {
  if (isDemo()) return demoStore.getEntry(id)
  const snap = await getDoc(entryRef(uid, id))
  if (!snap.exists()) return null
  return toEntry(snap as QueryDocumentSnapshot)
}

export async function listEntries(uid: string, max = 100): Promise<Entry[]> {
  if (isDemo()) return demoStore.entries().slice(0, max)
  const q = query(entriesRef(uid), orderBy("createdAt", "desc"), limit(max))
  const snap = await getDocs(q)
  return snap.docs.map(toEntry)
}

export async function deleteEntry(uid: string, entryId: string): Promise<void> {
  if (isDemo()) return demoStore.deleteEntry(entryId)
  // 일기를 지우면 거기서 나온 실수 기록도 같이 지운다. 안 그러면 통계가
  // 사라진 일기를 계속 가리킨다.
  const q = query(mistakesRef(uid), where("entryId", "==", entryId))
  const snap = await getDocs(q)
  const batch = writeBatch(db)
  snap.docs.forEach((d) => batch.delete(d.ref))
  batch.delete(entryRef(uid, entryId))
  await batch.commit()
}

// ── 첨삭 결과 저장 ─────────────────────────────────────────────────

/**
 * 첨삭 결과를 일기 문서에 붙이고, 실수들을 mistakes 컬렉션에 흩뿌린다.
 * 재첨삭이면 이전 실수 기록을 먼저 지워서 중복 집계를 막는다.
 */
export async function saveFeedback(
  uid: string,
  entryId: string,
  dateKey: string,
  raw: RawFeedback,
  model: string,
): Promise<void> {
  if (isDemo()) return demoStore.saveFeedback(entryId, dateKey, raw)
  const now = Date.now()

  const existing = await getDocs(query(mistakesRef(uid), where("entryId", "==", entryId)))

  const batch = writeBatch(db)
  existing.docs.forEach((d) => batch.delete(d.ref))

  for (const c of raw.corrections) {
    const ref = doc(mistakesRef(uid))
    const mistake: Omit<Mistake, "id"> = {
      entryId,
      dateKey,
      category: c.category,
      severity: c.severity,
      original: c.original,
      corrected: c.corrected,
      explanation: c.explanation,
      ...(c.tip ? { tip: c.tip } : {}),
      createdAt: now,
      reviewCount: 0,
    }
    batch.set(ref, mistake)
  }

  const feedback: Feedback = {
    correctedText: raw.correctedText,
    overallComment: raw.overallComment,
    praise: raw.praise,
    level: raw.level,
    scores: raw.scores,
    upgrades: raw.upgrades,
    correctionCount: raw.corrections.length,
    analyzedAt: now,
    model,
  }
  batch.update(entryRef(uid, entryId), { feedback, updatedAt: now })

  await batch.commit()
}

// ── 실수 ──────────────────────────────────────────────────────────

function toMistake(snap: QueryDocumentSnapshot): Mistake {
  const d = snap.data()
  return {
    id: snap.id,
    entryId: d.entryId,
    dateKey: d.dateKey,
    category: d.category,
    severity: d.severity as Severity,
    original: d.original,
    corrected: d.corrected,
    explanation: d.explanation ?? "",
    tip: d.tip,
    createdAt: d.createdAt ?? 0,
    reviewCount: d.reviewCount ?? 0,
    lastReviewedAt: d.lastReviewedAt,
    lastReviewCorrect: d.lastReviewCorrect,
    box: d.box ?? 0,
    // 이 기능 전에 쌓인 실수는 만기가 없다. 0이면 지금 만기로 읽힌다.
    dueAt: d.dueAt ?? 0,
  }
}

export async function listMistakes(uid: string, max = 1000): Promise<Mistake[]> {
  if (isDemo()) return demoStore.mistakes().slice(0, max)
  const q = query(mistakesRef(uid), orderBy("createdAt", "desc"), limit(max))
  const snap = await getDocs(q)
  return snap.docs.map(toMistake)
}

/**
 * 복습 결과를 남긴다.
 *
 * 맞았는지만이 아니라 "다음에 언제 다시 물을지"까지 여기서 정해 붙인다.
 * 일정이 문서에 붙어 있어야 다음에 열었을 때 밀린 것을 셀 수 있다.
 *
 * 실수와 담아둔 표현은 다른 컬렉션에 살지만 일정은 같은 상자를 쓴다.
 * 어느 쪽에 쓸지만 여기서 갈라준다.
 */
export async function recordReview(
  uid: string,
  item: ReviewItem,
  grade: Grade,
): Promise<Scheduled> {
  const next = nextSchedule(item.box ?? 0, grade)
  const patch = {
    reviewCount: (item.reviewCount ?? 0) + 1,
    lastReviewedAt: Date.now(),
    lastReviewCorrect: grade !== "wrong",
    box: next.box,
    dueAt: next.dueAt,
  }

  const ref = item.source === "saved" ? savedRef : mistakesRef

  if (isDemo()) demoStore.recordReview(item.source, item.id, patch)
  else await updateDoc(doc(ref(uid), item.id), patch)

  return next
}

export { toDateKey }

// ── 저장함 (북마크) ────────────────────────────────────────────────

/*
 * 교정이나 표현 제안 중 "이건 꼭 외우자" 싶은 걸 따로 모아둔다.
 * mistakes에 플래그를 다는 대신 별도 컬렉션에 복사하는 이유는,
 * 일기를 지우거나 재첨삭해도 저장해둔 표현은 남아야 하기 때문이다.
 */

export async function listSaved(uid: string, max = 500): Promise<SavedItem[]> {
  if (isDemo()) return demoStore.saved().slice(0, max)
  const snap = await getDocs(query(savedRef(uid), orderBy("createdAt", "desc"), limit(max)))
  return snap.docs.map((d) => {
    const data = d.data()
    return {
      id: d.id,
      kind: data.kind,
      sourceId: data.sourceId ?? "",
      entryId: data.entryId ?? "",
      dateKey: data.dateKey ?? "",
      front: data.front ?? "",
      back: data.back ?? "",
      note: data.note ?? "",
      category: data.category,
      createdAt: data.createdAt ?? 0,
      box: data.box ?? 0,
      // 일정이 없는 건 이 기능 전에 담아둔 것이다. 지금 만기로 본다.
      dueAt: data.dueAt ?? 0,
      reviewCount: data.reviewCount ?? 0,
      lastReviewedAt: data.lastReviewedAt,
      lastReviewCorrect: data.lastReviewCorrect,
    } satisfies SavedItem
  })
}

export async function addSaved(
  uid: string,
  item: Omit<SavedItem, "id" | "createdAt">,
): Promise<string> {
  if (isDemo()) return demoStore.addSaved(item)
  const ref = doc(savedRef(uid))
  await setDoc(ref, { ...item, createdAt: Date.now() })
  return ref.id
}

export async function removeSaved(uid: string, id: string): Promise<void> {
  if (isDemo()) return demoStore.removeSaved(id)
  await deleteDoc(doc(savedRef(uid), id))
}

// ── 게이미피케이션 ────────────────────────────────────────────────

/*
 * EXP와 퀘스트는 프로필 문서 한 곳에만 산다. 별도 컬렉션으로 쪼개면
 * 일기 한 편 쓸 때마다 읽기·쓰기가 여러 번 늘어나는데, 게임 상태는
 * 크기가 작고 항상 통째로 필요해서 그럴 이유가 없다.
 */

export interface GameAward {
  exp?: number
  quests?: QuestBump[]
  /** 레벨 마일스톤이 아니라 실력으로 얻는 칭호 (개념 졸업 등) */
  titles?: string[]
}

/**
 * EXP를 주고 퀘스트를 밀어올린다. 레벨업·퀘스트 달성은 CustomEvent로 알린다
 * (데이터 레이어가 화면을 직접 건드리지 않게).
 *
 * 날짜가 바뀌었으면 여기서 daily/weekly 퀘스트를 먼저 되돌린다 — 자정에
 * 도는 스케줄러가 없으니, 다음에 무언가 할 때 리셋되면 충분하다.
 */
export async function award(uid: string, gain: GameAward): Promise<void> {
  const profile = isDemo() ? demoStore.profile() : await getProfile(uid)
  if (!profile) return

  const reset = resetQuests(profile.quests ?? [])
  const { quests, completed } = applyQuests(reset, gain.quests ?? [])
  const level = applyExp(
    { level: profile.level ?? 1, exp: profile.exp ?? 0, titles: profile.titles ?? [] },
    gain.exp ?? 0,
  )

  // 레벨에서 딴 칭호와 실력으로 딴 칭호를 합친다
  const earnedTitles = (gain.titles ?? []).filter((t) => !level.titles.includes(t))
  const next = {
    level: level.level,
    exp: level.exp,
    titles: [...level.titles, ...earnedTitles],
    quests,
  }

  if (isDemo()) demoStore.setGame(next)
  else await updateDoc(userRef(uid), next)

  for (const quest of completed) {
    notify({ kind: "quest", title: "퀘스트 완료", detail: quest.title })
  }
  if (level.leveledUp) {
    notify({ kind: "levelup", title: `레벨 ${level.level} 달성`, detail: "계속 쓰고 있어요" })
  }
  for (const title of [...level.earnedTitles, ...earnedTitles]) {
    notify({ kind: "title", title: "새 칭호", detail: title })
  }
}

/** 날짜만 바뀌었을 때 퀘스트를 되돌린다 (앱을 열었을 때 호출) */
export async function refreshQuests(uid: string): Promise<Quest[] | null> {
  const profile = isDemo() ? demoStore.profile() : await getProfile(uid)
  if (!profile) return null

  const quests = resetQuests(profile.quests ?? [])
  const changed = JSON.stringify(quests) !== JSON.stringify(profile.quests)
  if (!changed) return profile.quests

  if (isDemo()) demoStore.setGame({ quests })
  else await updateDoc(userRef(uid), { quests })
  return quests
}
