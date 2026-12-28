"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { useAuth } from "@/components/AuthProvider"
import { ErrorNote, Loading, Pill } from "@/components/ui"
import { PageHeader } from "@/components/AppShell"
import { ApiKeyPrompt } from "@/components/ApiKeyPrompt"
import { FeedbackView } from "@/components/FeedbackView"
import { TextSizeControl, useTextSize } from "@/components/TextSizeControl"
import { TemplateChips } from "@/components/TemplateChips"
import { WritingSurvey } from "@/components/WritingSurvey"
import { BLANK, insertTemplate, type SentenceTemplate } from "@/lib/templates"
import { needsApiKey, requestFeedback, FeedbackError } from "@/lib/ai/client"
import { requestAcademyFeedback } from "@/lib/ai/academy"
import { dueLabel, loadAssignments, useNow, type AssignmentView } from "@/lib/academy/assignments"
import { inOrg } from "@/lib/org"
import {
  award,
  countWords,
  getEntry,
  listEntries,
  listMistakes,
  saveEntry,
  saveFeedback,
  saveWritingSurvey,
} from "@/lib/firebase/db"
import { EXP } from "@/lib/game"
import { currentWeekKeys } from "@/lib/dates"
import { entryHref } from "@/lib/basePath"
import { toDateKey, formatKoFull } from "@/lib/dates"
import { STORAGE_KEYS } from "@/lib/storageKeys"
import { notifyStoredValueChanged, useBrowserValue } from "@/lib/browserStore"
import type { Entry, Mistake, RawCorrection } from "@/lib/types"

const DRAFT_KEY = STORAGE_KEYS.draft

const readDraft = () => window.localStorage.getItem(DRAFT_KEY) ?? ""

function clearDraft() {
  window.localStorage.removeItem(DRAFT_KEY)
  notifyStoredValueChanged()
}

/**
 * 이번 주에 일기를 쓴 "날"의 수. 하루에 두 편을 써도 하루로 센다 —
 * 주 5일 퀘스트는 습관을 재는 것이지 분량을 재는 게 아니다.
 */
async function countWeekDays(uid: string): Promise<number> {
  const week = new Set(currentWeekKeys())
  const recent = await listEntries(uid, 40)
  return new Set(recent.filter((e) => week.has(e.dateKey)).map((e) => e.dateKey)).size
}

const NUDGES = [
  "What was the best part of today?",
  "Something small that annoyed you today.",
  "Describe someone you talked to today.",
  "What did you eat, and was it any good?",
  "One thing you're looking forward to.",
  "A decision you made today, and why.",
  "What would you do differently if today repeated?",
  "Something you noticed on your way somewhere.",
]

export default function WritePage() {
  const { user, profile, refreshProfile } = useAuth()
  const router = useRouter()
  const { size, index: sizeIndex, set: setSize } = useTextSize()

  const [dateKey, setDateKey] = useState(() => toDateKey())

  /*
   * 쓰던 글.
   *
   * 초안은 localStorage에 있고, 정적 HTML을 구울 때는 그 값을 알 수 없다.
   * 예전에는 빈 문자열로 시작해 효과 안에서 setText로 채웠는데, 그러면 렌더가
   * 한 번 더 돌고 빈 입력칸이 잠깐 스친다. 대신 "아직 아무것도 안 친 상태"를
   * null로 두고, 그때는 저장된 초안을 그대로 보여준다.
   */
  const savedDraft = useBrowserValue(readDraft, "")
  const [typed, setTyped] = useState<string | null>(null)
  const text = typed ?? savedDraft
  const setText = setTyped
  const [entryId, setEntryId] = useState<string | null>(null)
  const [entry, setEntry] = useState<Entry | null>(null)
  const [corrections, setCorrections] = useState<RawCorrection[]>([])

  const [analyzing, setAnalyzing] = useState(false)
  const [needsKey, setNeedsKey] = useState(false)

  /** 학원 계정인가. 첨삭을 누가 부르는지도, 화면에 뭘 알려야 하는지도 갈린다. */
  const academy = inOrg(profile)

  const [assignments, setAssignments] = useState<AssignmentView | null>(null)
  const now = useNow()
  const [error, setError] = useState<string | null>(null)
  // 갈 곳이 정해진 오류인지 — 그때만 길을 같이 보여준다
  const [errorKind, setErrorKind] = useState<FeedbackError["kind"] | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const words = useMemo(() => countWords(text), [text])
  const nudge = useMemo(() => NUDGES[new Date().getDate() % NUDGES.length], [])

  // 새로고침하거나 실수로 탭을 닫아도 쓰던 글이 남도록 초안을 로컬에 둔다.
  // 글자마다 쓰면 긴 글에서 버벅이므로 잠깐 멈췄을 때만 쓴다.
  useEffect(() => {
    if (entry) return
    const id = window.setTimeout(() => window.localStorage.setItem(DRAFT_KEY, text), 400)
    return () => window.clearTimeout(id)
  }, [text, entry])

  useEffect(() => () => abortRef.current?.abort(), [])

  /*
   * 진행 중인 과제. 학원 계정에만 있다.
   *
   * 못 읽어도 쓰는 일은 막지 않는다 — 과제를 못 불러왔다고 일기를 못 쓰면
   * 그게 더 큰 고장이다. 그 경우 과제 없이 쓴 글이 되고, 선생님이
   * 현황판에서 알아차린다.
   */
  useEffect(() => {
    if (!academy || !user) return
    let alive = true
    loadAssignments(user.uid)
      .then((a) => alive && setAssignments(a))
      .catch(() => alive && setAssignments(null))
    return () => {
      alive = false
    }
  }, [academy, user])

  // 스크롤바 대신 입력창 자체가 자라게 한다 — 글이 길어져도 시야가 끊기지 않는다.
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.max(el.scrollHeight, 256)}px`
  }, [text, size])

  // 틀을 넣은 뒤 고를 범위. 값이 바뀐 다음 렌더에서 골라야 커서가 제자리에 선다.
  const pendingSelect = useRef<[number, number] | null>(null)
  useEffect(() => {
    const el = textareaRef.current
    const sel = pendingSelect.current
    if (!el || !sel) return
    pendingSelect.current = null
    el.focus()
    el.setSelectionRange(sel[0], sel[1])
  }, [text])

  if (!user) return null

  const pickTemplate = (t: SentenceTemplate) => {
    const el = textareaRef.current
    // 입력창에 커서가 있으면 그 자리에, 아니면 글 끝에 넣는다
    const at = el && document.activeElement === el ? el.selectionStart : text.length
    const next = insertTemplate(text, at, t.en)
    pendingSelect.current = next.select
    setText(next.text)
  }

  const hasBlank = text.includes(BLANK)
  // 설문은 한 번만 묻는다. 건너뛴 사람도 답한 것으로 친다.
  const needsSurvey = profile != null && profile.survey === undefined

  const analyze = async () => {
    if (words < 5) return
    // 학원 학생에게는 키를 묻지 않는다. 학원 키는 서버에만 있다.
    if (!academy && needsApiKey()) {
      setNeedsKey(true)
      return
    }

    setAnalyzing(true)
    setError(null)
    setErrorKind(null)
    setNeedsKey(false)
    const controller = new AbortController()
    abortRef.current = controller

    try {
      /*
       * 어느 쪽이든 저장이 먼저다. 학원 쪽은 서버가 저장된 본문을 읽어
       * 첨삭하므로, 저장하지 않으면 첨삭할 글이 없다.
       */
      const history = academy
        ? [] // 학원 쪽은 이력도 서버가 직접 읽는다 (보내온 목록은 받지 않는다)
        : await listMistakes(user.uid, 60)
      const id = await saveEntry(user.uid, {
        id: entryId ?? undefined,
        dateKey,
        text,
        assignmentId: assignments?.next?.id ?? null,
      })
      if (!entryId) setEntryId(id)

      /*
       * 학원 쪽은 결과를 여기서 저장하지 않는다. 서버가 이미 썼다 —
       * 규칙도 학생의 쓰기를 거절한다. 돌아온 것은 화면에 보여주기 위한
       * 사본일 뿐이다.
       */
      const { feedback } = academy
        ? await requestAcademyFeedback(id, controller.signal)
        : await (async () => {
            const got = await requestFeedback({
              text,
              dateKey,
              recentMistakes: history,
              signal: controller.signal,
            })
            await saveFeedback(user.uid, id, dateKey, got.feedback, got.model)
            return got
          })()

      setEntry(await getEntry(user.uid, id))
      setCorrections(feedback.corrections)
      clearDraft()

      await award(user.uid, {
        exp:
          EXP.entry +
          Math.min(EXP.maxWordBonus, Math.floor(words / 10) * EXP.perTenWords) +
          EXP.corrected +
          (feedback.corrections.length === 0 ? EXP.flawless : 0),
        quests: [
          { id: "daily_entry", add: 1 },
          { id: "daily_words", set: words },
          { id: "weekly_days", set: await countWeekDays(user.uid) },
          ...(feedback.corrections.length === 0
            ? [{ id: "once_flawless", add: 1 }]
            : []),
        ],
      })
      await refreshProfile()
    } catch (e) {
      if ((e as Error).name === "AbortError") return
      if (e instanceof FeedbackError) {
        if (e.kind === "no_key") setNeedsKey(true)
        else {
          setError(e.message)
          setErrorKind(e.kind)
        }
      } else {
        console.error(e)
        setError("첨삭 중 문제가 생겼어요. 일기는 저장돼 있으니 다시 시도해보세요.")
      }
    } finally {
      setAnalyzing(false)
      abortRef.current = null
    }
  }

  const saveOnly = async () => {
    if (!text.trim()) return
    const id = await saveEntry(user.uid, {
      id: entryId ?? undefined,
      dateKey,
      text,
      assignmentId: assignments?.next?.id ?? null,
    })
    clearDraft()

    await award(user.uid, {
      exp: EXP.entry + Math.min(EXP.maxWordBonus, Math.floor(words / 10) * EXP.perTenWords),
      quests: [
        { id: "daily_entry", add: 1 },
        { id: "daily_words", set: words },
        { id: "weekly_days", set: await countWeekDays(user.uid) },
      ],
    })
    await refreshProfile()
    router.push(entryHref(id))
  }

  const startNew = () => {
    setEntry(null)
    setCorrections([])
    setEntryId(null)
    setText("")
    setDateKey(toDateKey())
  }

  // ── 첨삭 결과 ────────────────────────────────────────────────
  const feedback = entry?.feedback
  if (entry && feedback) {
    const asMistakes = corrections.map(
      (c, i) =>
        ({
          ...c,
          id: `local-${i}`,
          entryId: entryId ?? "",
          dateKey,
          // 화면에 쓰이진 않지만, 렌더 중 Date.now()는 부를 때마다 값이 달라진다.
          // 이 실수들이 나온 시각은 첨삭이 끝난 시각이다.
          createdAt: feedback.analyzedAt,
          reviewCount: 0,
        }) satisfies Mistake,
    )
    return (
      <div className="reveal">
        <PageHeader no="01" title="첨삭 결과" meta={formatKoFull(dateKey)} />

        <FeedbackView entry={entry} mistakes={asMistakes} entryId={entryId ?? ""} />

        <div className="mt-8 flex flex-wrap gap-3 border-t border-rule pt-8">
          <Pill variant="outline" onClick={startNew}>
            새 일기
          </Pill>
          <Pill variant="quiet" onClick={() => router.push("/report")}>
            리포트 보기
          </Pill>
          <Pill variant="quiet" onClick={() => router.push("/review")}>
            복습하기
          </Pill>
        </div>
      </div>
    )
  }

  // ── 작성 ─────────────────────────────────────────────────────
  return (
    <div className="reveal">
      <PageHeader
        no="01"
        title="오늘의 기록"
        meta={
          <input
            type="date"
            value={dateKey}
            max={toDateKey()}
            onChange={(e) => e.target.value && setDateKey(e.target.value)}
            aria-label="일기 날짜"
            className="label-sm bg-transparent"
          />
        }
      />

      {/*
        오늘의 과제.

        숙제로 쓰는 것인지 그냥 쓰는 것인지를 쓰기 전에 알려야 한다. 그리고
        "첨삭을 받아야 제출"이라는 말을 여기서 한 번 해둔다 — 글만 저장하고
        낸 줄 아는 일이 가장 흔한 사고다. 제출의 정의가 서버의 채점 증거라서
        그렇다.
      */}
      {academy && assignments?.next && (
        <section
          aria-labelledby="today-assignment"
          className="mb-5 border border-ink px-4 py-3.5"
        >
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="label-sm text-pen">오늘의 과제</span>
            <span
              className={`label-sm ${
                assignments.next.dueAt - now < 86_400_000 ? "text-pen" : ""
              }`}
            >
              {dueLabel(assignments.next.dueAt, now)}
            </span>
            <span className="label-sm ml-auto">{assignments.next.minWords}단어 이상</span>
          </div>
          <h2 id="today-assignment" className="mt-1.5 text-[15px] font-semibold">
            {assignments.next.title}
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
            지금 쓰는 글이 이 과제로 들어갑니다. <b className="font-medium text-ink-2">첨삭까지
            받아야 제출로 처리돼요</b> — 저장만 하면 아직 낸 것이 아닙니다.
            {assignments.more > 0 && ` 아직 안 낸 과제가 ${assignments.more}개 더 있어요.`}
          </p>
        </section>
      )}

      {academy && assignments?.done && (
        <p className="mb-5 border-l-2 border-good px-3.5 py-2.5 text-sm text-ink-2">
          <b className="font-medium text-ink">낼 과제를 다 냈어요.</b> 오늘 쓰는 글은 과제가
          아니라 그냥 일기로 남습니다.
        </p>
      )}

      {/*
        선생님이 읽는다는 사실을 쓰기 전에 알린다.
        일기에는 사생활이 그대로 들어간다. 숙제니까 선생님이 읽는 것은
        정당하지만, 모르는 채로 쓰게 두면 안 된다 — 알고 쓰는 것과
        나중에 알게 되는 것은 전혀 다른 일이다(설계 노트 구멍 13).
        한 번 닫으면 끝나는 안내가 아니라 쓸 때마다 보이는 자리에 둔다.
      */}
      {academy && (
        <p className="mb-6 border-l-2 border-pen bg-pen-soft px-3.5 py-2.5 text-sm leading-relaxed text-ink-2">
          <b className="font-medium text-ink">이 일기는 담당 선생님이 읽습니다.</b>{" "}
          숙제로 내는 글이에요. 남이 보면 곤란한 이야기는 다른 곳에 적는 편이 좋아요.
        </p>
      )}

      <div>
        <h2 className="text-xl font-semibold tracking-[-0.02em] md:text-2xl">
          고치려고 멈추지 마세요.
        </h2>
        <p className="mt-2 max-w-prose text-sm text-ink-2">
          틀린 채로 끝까지 쓴 문장이 가장 좋은 데이터가 됩니다. 지운 문장은 세어지지
          않습니다.
        </p>

        {/* 글자 수는 아래 Count 블록에서 한 번만 보여준다 */}
        {needsSurvey && (
          <div className="mt-5">
            <WritingSurvey
              onDone={async (s) => {
                await saveWritingSurvey(user.uid, s)
                await refreshProfile()
              }}
            />
          </div>
        )}

        {profile?.templates && (
          <div className="mt-5">
            <TemplateChips onPick={pickTemplate} />
          </div>
        )}

        <div className="mt-4 flex items-center justify-end">
          <TextSizeControl index={sizeIndex} onChange={setSize} />
        </div>

        <div className="mt-2 border-y border-rule py-4">
          {/* 괘선은 안쪽에 — 바깥 여백이 줄을 밀면 글자가 줄 위에 앉지 않는다 */}
          <div className="ruled">
            <textarea
              ref={textareaRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="오늘의 영어 일기"
              placeholder={`Today…\n\n${nudge}`}
              rows={6}
              spellCheck={false}
              autoCapitalize="sentences"
              style={{ fontSize: size, lineHeight: "32px", maxWidth: "62ch" }}
              className="min-h-[12rem] w-full resize-none overflow-hidden bg-transparent text-ink caret-pen placeholder:text-ink-3"
            />
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex gap-6">
            <Count value={words} unit="words" />
            <Count value={text.length} unit="chars" />
          </div>
          <div className="flex flex-col gap-1 sm:ml-auto sm:flex-row sm:items-center sm:gap-4">
            <Pill onClick={analyze} disabled={words < 5} busy={analyzing} block>
              {analyzing ? "첨삭 중" : "첨삭 실행"}
            </Pill>
            <Pill variant="quiet" onClick={saveOnly} disabled={!text.trim() || analyzing}>
              첨삭 없이 저장
            </Pill>
          </div>
        </div>
      </div>

      <div className="mt-6 space-y-4">
        {hasBlank && (
          <p className="text-xs text-pen">
            아직 채우지 않은 빈칸({BLANK})이 있어요. 채우고 첨삭하면 더 정확해요.
          </p>
        )}
        {needsKey && <ApiKeyPrompt onSaved={() => void analyze()} />}
        {error && <ErrorNote>{error}{errorKind && <ErrorWay kind={errorKind} />}</ErrorNote>}
        {analyzing && <Loading label="첨삭하는 중… 20초쯤 걸려요" />}
      </div>

      <p className="mt-8 border-t border-rule-2 pt-6 text-xs text-ink-3">
        지난 일기는{" "}
        <Link href="/history" className="underline underline-offset-4 hover:text-ink">
          기록
        </Link>
        에, 누적 취약점은{" "}
        <Link href="/report" className="underline underline-offset-4 hover:text-ink">
          리포트
        </Link>
        에 있어요.
      </p>
    </div>
  )
}

/*
 * 어떤 오류는 여기서 고칠 수 없다 — 워크스페이스는 설정에서, 크레딧은
 * 콘솔에서 고쳐야 한다. 문장으로만 알려주면 그 자리를 다시 찾아가야 하므로
 * 갈 길을 붙여준다.
 */
const ERROR_WAY: Partial<
  Record<FeedbackError["kind"], { href: string; label: string; external?: boolean }>
> = {
  workspace: { href: "/settings", label: "설정 열기" },
  config: { href: "/settings", label: "설정 열기" },
  billing: {
    href: "https://console.anthropic.com/settings/billing",
    label: "콘솔에서 크레딧 충전",
    external: true,
  },
  auth: { href: "/settings", label: "키 다시 넣기" },
}

function ErrorWay({ kind }: { kind: FeedbackError["kind"] }) {
  const way = ERROR_WAY[kind]
  if (!way) return null
  const className = "underline underline-offset-4"
  return (
    <>
      {" "}
      {way.external ? (
        <a href={way.href} target="_blank" rel="noreferrer" className={className}>
          {way.label}
        </a>
      ) : (
        <Link href={way.href} className={className}>
          {way.label}
        </Link>
      )}
    </>
  )
}

function Count({ value, unit }: { value: number; unit: string }) {
  return (
    <div>
      <b className="tabnum block text-xl leading-tight font-medium">{value}</b>
      <span className="label-sm">{unit}</span>
    </div>
  )
}
