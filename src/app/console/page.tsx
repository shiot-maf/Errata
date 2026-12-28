"use client"

import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useAuth } from "@/components/AuthProvider"
import { PageHeader } from "@/components/AppShell"
import { Empty, ErrorNote, Loading, Pill, SectionTitle, Segmented, Stat, Tag } from "@/components/ui"
import { ChevronRight } from "@/components/icons"
import {
  createAssignment,
  issueStudents,
  resetStudent,
  updateStudent,
  fetchAssignments,
  fetchBoard,
  fetchClasses,
  fetchRoster,
  fetchStudent,
  removeAssignment,
} from "@/lib/console/client"
import type {
  AssignmentRow,
  BoardRow,
  IssueResult,
  StudentRow,
} from "@/lib/server/console.types"
import { categoryColor, getCategory } from "@/lib/taxonomy"
import { formatKo, formatKoFull, fromDateKey, toDateKey } from "@/lib/dates"
import { dueLabel, useNow } from "@/lib/academy/assignments"
import { isTeacher } from "@/lib/org"

/**
 * 콘솔 — 선생님이 반을 읽는 곳.
 *
 * 보여주는 숫자는 전부 서버가 센 것이다. 레벨·EXP·스트릭은 브라우저가
 * 계산해 자기 문서에 쓰므로 학생이 부풀릴 수 있다(설계 노트 구멍 15).
 * 게임으로는 그래도 되지만 성적 근거로는 못 쓴다. 그래서 여기에는 올리지
 * 않는다 — 콘솔이 보여주는 것은 제출 수, 단어 수, 지적 수, 마지막 제출일뿐이다.
 *
 * "제출"은 일기가 있는 것이 아니라 서버가 채점을 끝낸 것이다(구멍 2).
 * 학생이 한 줄 쓰고 제출로 만들 수 없는 이유가 그것이다.
 */

/**
 * 마지막 제출을 "며칠 전"으로.
 *
 * 날짜를 큰 숫자 자리에 그대로 넣으면 "12월 27일 (일)"이 두 줄로 깨진다.
 * 그리고 선생님이 명부를 훑으며 묻는 것은 "언제 냈나"보다 "며칠째
 * 안 냈나"다 — 날짜는 그 아래 작게 둔다.
 */
function sinceLabel(dateKey: string | null, now: number): { value: string; sub?: string } {
  if (!dateKey) return { value: "—", sub: "아직 없음" }
  const days = Math.round((now - fromDateKey(dateKey).getTime()) / 86_400_000)
  const value = days <= 0 ? "오늘" : days === 1 ? "어제" : `${days}일 전`
  return { value, sub: formatKo(dateKey) }
}

const DAYS = [
  { value: 30, label: "30일" },
  { value: 90, label: "90일" },
  { value: 366, label: "1년" },
]

export default function ConsolePage() {
  return (
    <Suspense fallback={<Loading label="콘솔" />}>
      <Console />
    </Suspense>
  )
}

function Console() {
  const { user, profile, loading, demo } = useAuth()
  const router = useRouter()
  const params = useSearchParams()
  const classId = params.get("class")
  const uid = params.get("student")
  const assignmentId = params.get("assignment")
  const days = Number(params.get("days")) || 30

  const go = useCallback(
    (next: {
      class?: string | null
      student?: string | null
      assignment?: string | null
      days?: number
    }) => {
      const q = new URLSearchParams(params.toString())
      for (const [k, v] of Object.entries(next)) {
        if (v === null || v === undefined) q.delete(k)
        else q.set(k, String(v))
      }
      router.push(`/console?${q.toString()}`)
    },
    [params, router],
  )

  if (loading) return <Loading label="콘솔" />

  /*
   * 선생님이 아니면 여기서 멈춘다. 자물쇠는 서버에 있고(라우트가 역할을
   * 다시 본다) 이것은 안내일 뿐이다 — 학생이 주소를 쳐서 들어와도 아래
   * 요청은 전부 403으로 돌아온다.
   */
  if (demo) {
    return (
      <>
        <PageHeader no="01" title="콘솔" />
        <Empty title="데모에는 반이 없어요">
          콘솔은 학원 계정에서만 열립니다. 데모는 샘플 데이터 한 사람분이라
          보여줄 명부가 없어요.
        </Empty>
      </>
    )
  }
  if (!user || !isTeacher(profile?.role ?? null)) {
    return (
      <>
        <PageHeader no="01" title="콘솔" />
        <Empty title="선생님만 볼 수 있어요" action={<Link href="/" className="label-sm underline">쓰기로 가기</Link>}>
          방금 선생님 계정을 받으셨다면 한 번 나갔다 다시 들어와주세요.
          역할은 로그인할 때 받는 토큰에 실립니다.
        </Empty>
      </>
    )
  }

  if (assignmentId && classId) {
    return (
      <BoardView id={assignmentId} onBack={() => go({ assignment: null })} />
    )
  }
  if (uid && classId) {
    return <StudentView uid={uid} days={days} onBack={() => go({ student: null })} onDays={(d) => go({ days: d })} />
  }
  if (classId) {
    return (
      <RosterView
        classId={classId}
        days={days}
        onBack={() => go({ class: null, student: null, assignment: null })}
        onDays={(d) => go({ days: d })}
        onPick={(s) => go({ student: s })}
        onBoard={(a) => go({ assignment: a })}
      />
    )
  }
  return <ClassesView onPick={(c) => go({ class: c })} />
}

/**
 * 데이터 한 덩이를 불러오는 동안의 세 가지 상태.
 *
 * 받아온 것에 어느 요청의 답인지(key)를 함께 들고 있는다. 기간을 바꾼
 * 직후의 한 프레임은 아직 옛 데이터를 쥐고 있는데, 그대로 그리면 30일을
 * 90일로 바꿨을 때 이전 숫자가 잠깐 보였다가 바뀐다. 키가 다르면 아직
 * 안 온 것으로 친다.
 */
function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const key = JSON.stringify(deps)
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({
    key,
    data: null,
    error: null,
  })

  useEffect(() => {
    let alive = true
    load()
      .then((d) => alive && setState({ key, data: d, error: null }))
      .catch((e: Error) => alive && setState({ key, data: null, error: e.message }))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return state.key === key ? { data: state.data, error: state.error } : { data: null, error: null }
}

/* ── 반 목록 ─────────────────────────────────────────── */

function ClassesView({ onPick }: { onPick: (id: string) => void }) {
  const { data, error } = useAsync(() => fetchClasses(), [])

  return (
    <>
      <PageHeader
        no="01"
        title="콘솔"
        description="맡은 반과 학생들이 무엇을 냈는지 봅니다. 숫자는 모두 서버가 센 것이라 학생이 고칠 수 없어요."
      />
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading label="반" />}
      {data?.classes.length === 0 && (
        <Empty title="맡은 반이 없어요">
          반은 <code className="font-mono text-xs">npm run init-org</code> 으로 만듭니다.
          이미 만드셨다면 그 반의 담당 선생님이 이 계정인지 확인해주세요.
        </Empty>
      )}
      {data && data.classes.length > 0 && (
        <ul className="border-t border-rule">
          {data.classes.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onPick(c.id)}
                className="flex w-full items-center gap-4 border-b border-rule-2 py-4 text-left hover:bg-rule-2/40"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">
                    {c.name}
                    {c.archived && <Tag quiet>지난 반</Tag>}
                  </span>
                  {c.term && <span className="label-sm mt-1 block">{c.term}</span>}
                </span>
                <span className="tabnum text-sm text-ink-3">학생 {c.students}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/* ── 반 명부 ─────────────────────────────────────────── */

function RosterView({
  classId,
  days,
  onBack,
  onDays,
  onPick,
  onBoard,
}: {
  classId: string
  days: number
  onBack: () => void
  onDays: (d: number) => void
  onPick: (uid: string) => void
  onBoard: (id: string) => void
}) {
  const [reload, setReload] = useState(0)
  const { data, error } = useAsync(
    () => fetchRoster(classId, days),
    [classId, days, reload],
  )
  const [issuing, setIssuing] = useState(false)

  const total = data?.students.reduce(
    (acc, s) => ({
      submissions: acc.submissions + s.submissions,
      words: acc.words + s.words,
      corrections: acc.corrections + s.corrections,
      silent: acc.silent + (s.active && s.submissions === 0 ? 1 : 0),
    }),
    { submissions: 0, words: 0, corrections: 0, silent: 0 },
  )

  return (
    <>
      <PageHeader
        no="02"
        title={data?.room.name ?? "반"}
        meta={<button type="button" onClick={onBack} className="hover:text-ink">← 반 목록</button>}
        description={
          data ? `${formatKo(data.since)}부터 오늘까지. 제출은 첨삭이 끝난 일기만 셉니다.` : undefined
        }
        action={<Segmented label="기간" options={DAYS} value={days} onChange={onDays} />}
      />

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading label="명부" />}

      {/*
        과제와 발급은 명부 데이터를 기다리지 않는다.

        처음에는 이 둘을 {data && …} 안에 뒀는데, 발급이 끝나고 명부를 다시
        읽는 동안 data가 잠깐 비면서 폼이 통째로 언마운트됐다. 임시
        비밀번호 표가 선생님이 옮겨 적기도 전에 사라진다 — 다시 볼 길이
        없는 화면이라 이건 고장이다. 둘 다 자기 데이터를 스스로 읽는다.
      */}
      {!error && <Assignments classId={classId} onOpen={onBoard} />}

      {total && (
        <>
          <SectionTitle no="B">전체 활동</SectionTitle>
          <div className="mb-8 grid grid-cols-2 gap-6 border-b border-rule-2 pb-8 md:grid-cols-4">
            <Stat label="제출" value={total.submissions} />
            <Stat label="단어" value={total.words.toLocaleString()} />
            <Stat label="지적" value={total.corrections} />
            <Stat
              label="한 번도 안 낸 학생"
              value={total.silent}
              tone={total.silent > 0 ? "warn" : "default"}
            />
          </div>
        </>
      )}

      {!error && (
        <>
          <SectionTitle
            no="C"
            action={
              <button
                type="button"
                onClick={() => setIssuing((v) => !v)}
                className="underline-offset-2 hover:text-ink hover:underline"
              >
                {issuing ? "닫기" : "학생 발급"}
              </button>
            }
          >
            명부
          </SectionTitle>

          {issuing && (
            <IssueForm
              classId={classId}
              onIssued={() => setReload((n) => n + 1)}
              onClose={() => setIssuing(false)}
            />
          )}

          {data &&
            (data.students.length === 0 ? (
              <Empty title="이 반에 학생이 없어요">
                위의 <b className="font-medium text-ink-2">학생 발급</b>으로 넣습니다. 한 반을
                처음 채울 때는 명령줄이 빠릅니다 —{" "}
                <code className="font-mono text-xs">npm run issue-student -- --csv</code>
              </Empty>
            ) : (
              <RosterTable students={data.students} onPick={onPick} />
            ))}
        </>
      )}
    </>
  )
}

function RosterTable({
  students,
  onPick,
}: {
  students: StudentRow[]
  onPick: (uid: string) => void
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">반 학생 명부와 제출 현황</caption>
        <thead>
          <tr className="border-b border-ink">
            <th scope="col" className="label-sm py-2 pr-3 text-left font-medium">학생</th>
            <th scope="col" className="label-sm py-2 pr-3 text-right font-medium">제출</th>
            <th scope="col" className="label-sm py-2 pr-3 text-right font-medium">단어</th>
            <th scope="col" className="label-sm py-2 pr-3 text-right font-medium">지적</th>
            <th scope="col" className="label-sm py-2 pr-3 text-left font-medium">마지막</th>
            <th scope="col" className="sr-only">보기</th>
          </tr>
        </thead>
        <tbody>
          {students.map((s) => (
            <tr key={s.uid} className="border-b border-rule-2">
              <td className="py-3 pr-3">
                <span className={`font-medium ${s.active ? "" : "text-ink-3"}`}>{s.name}</span>
                {!s.active && <Tag quiet>내림</Tag>}
                {s.handle && (
                  <span className="ml-1.5 font-mono text-[11px] text-ink-3">@{s.handle}</span>
                )}
              </td>
              <td className={`tabnum py-3 pr-3 text-right ${s.submissions === 0 && s.active ? "text-pen" : ""}`}>
                {s.submissions}
              </td>
              <td className="tabnum py-3 pr-3 text-right text-ink-2">{s.words.toLocaleString()}</td>
              <td className="tabnum py-3 pr-3 text-right text-ink-2">{s.corrections}</td>
              <td className="py-3 pr-3 whitespace-nowrap text-ink-3">
                {s.lastDateKey ? formatKo(s.lastDateKey) : "—"}
              </td>
              <td className="py-3 text-right">
                <button
                  type="button"
                  onClick={() => onPick(s.uid)}
                  className="label-sm underline-offset-2 hover:text-ink hover:underline"
                >
                  보기
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ── 학생 한 명 ───────────────────────────────────────── */

function StudentView({
  uid,
  days,
  onBack,
  onDays,
}: {
  uid: string
  days: number
  onBack: () => void
  onDays: (d: number) => void
}) {
  const [reload, setReload] = useState(0)
  const { data, error } = useAsync(() => fetchStudent(uid, days), [uid, days, reload])
  const now = useNow()

  return (
    <>
      <PageHeader
        no="03"
        title={data?.name ?? "학생"}
        meta={<button type="button" onClick={onBack} className="hover:text-ink">← 명부</button>}
        description={
          data
            ? [data.className, data.handle ? `@${data.handle}` : null]
                .filter(Boolean)
                .join(" · ")
            : undefined
        }
        action={<Segmented label="기간" options={DAYS} value={days} onChange={onDays} />}
      />

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading label="기록" />}

      {data && (
        <>
          <div className="mb-8 grid grid-cols-2 gap-6 border-b border-rule-2 pb-8 md:grid-cols-4">
            <Stat label="제출" value={data.submissions} />
            <Stat label="단어" value={data.words.toLocaleString()} />
            <Stat label="지적" value={data.corrections} />
            <Stat label="마지막 제출" {...sinceLabel(data.lastDateKey, now)} />
          </div>

          {data.categories.length > 0 && (
            <section className="mb-8">
              <SectionTitle no="A">많이 틀리는 것</SectionTitle>
              <ul className="max-w-xl space-y-2">
                {data.categories.slice(0, 8).map(({ category, count }) => {
                  const meta = getCategory(category)
                  const share = count / data.categories[0].count
                  return (
                    <li key={category} className="flex items-center gap-3">
                      <span className="w-32 shrink-0 truncate text-sm">
                        {meta?.ko ?? category}
                      </span>
                      <span className="h-2 flex-1 bg-rule-2">
                        <span
                          className="block h-full"
                          style={{
                            width: `${Math.max(share * 100, 4)}%`,
                            background: categoryColor(category),
                          }}
                        />
                      </span>
                      <span className="tabnum w-8 shrink-0 text-right text-sm text-ink-3">
                        {count}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          <section className="mb-8">
            <SectionTitle no="B" action={`${data.entries.length}편`}>
              쓴 글
            </SectionTitle>
            {data.entries.length === 0 ? (
              <Empty title="이 기간에 쓴 글이 없어요" />
            ) : (
              <ul className="border-t border-rule">
                {data.entries.map((e) => (
                  <li key={e.id} className="border-b border-rule-2 py-4">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="font-mono text-xs tracking-[0.06em] text-ink-2">
                        {formatKo(e.dateKey)}
                      </span>
                      {e.graded ? (
                        <>
                          {e.level && <Tag>{e.level}</Tag>}
                          <span className="tabnum text-xs text-ink-3">
                            {e.words} words · 지적 {e.corrections}
                          </span>
                          {e.scores && (
                            <span className="tabnum ml-auto text-xs text-ink-3">
                              문법 {e.scores.grammar} · 어휘 {e.scores.vocabulary} · 흐름{" "}
                              {e.scores.fluency}
                            </span>
                          )}
                        </>
                      ) : (
                        <Tag quiet>첨삭 전</Tag>
                      )}
                    </div>
                    <p className="diary-sm mt-2 max-w-prose whitespace-pre-wrap text-ink-2">{e.text}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <AccountBlock
            uid={data.uid}
            name={data.name}
            active={data.active}
            onChanged={() => setReload((n) => n + 1)}
          />
        </>
      )}
    </>
  )
}

/* ── 과제 ─────────────────────────────────────────────── */

/** 날짜·시각 입력의 기본값 — 이번 주 금요일 저녁 아홉 시. */
function defaultDue(): string {
  const d = new Date()
  d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7 || 7))
  return `${toDateKey(d)}T21:00`
}

function Assignments({
  classId,
  onOpen,
}: {
  classId: string
  onOpen: (id: string) => void
}) {
  const [reload, setReload] = useState(0)
  const { data, error } = useAsync(() => fetchAssignments(classId), [classId, reload])
  const [open, setOpen] = useState(false)

  return (
    <section className="mb-8">
      <SectionTitle
        no="A"
        action={
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="underline-offset-2 hover:text-ink hover:underline"
          >
            {open ? "닫기" : "과제 내기"}
          </button>
        }
      >
        과제
      </SectionTitle>

      {open && (
        <NewAssignmentForm
          classId={classId}
          onDone={() => {
            setOpen(false)
            setReload((n) => n + 1)
          }}
        />
      )}

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading label="과제" />}

      {data?.assignments.length === 0 && !open && (
        <p className="border-y border-rule-2 px-4 py-8 text-center text-sm text-ink-3">
          아직 낸 과제가 없어요. 과제가 있어야 &ldquo;누가 냈나&rdquo;를 볼 수 있습니다.
        </p>
      )}

      {data && data.assignments.length > 0 && (
        <ul className="border-t border-rule">
          {data.assignments.map((a) => (
            <AssignmentLine
              key={a.id}
              a={a}
              onOpen={() => onOpen(a.id)}
              onRemoved={() => setReload((n) => n + 1)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function AssignmentLine({
  a,
  onOpen,
  onRemoved,
}: {
  a: AssignmentRow
  onOpen: () => void
  onRemoved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const now = useNow()
  const done = a.students > 0 && a.submitted >= a.students

  return (
    <li className="border-b border-rule-2 py-3.5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
        <button
          type="button"
          onClick={onOpen}
          className="text-left text-[15px] font-semibold underline-offset-4 hover:underline"
        >
          {a.title}
        </button>
        <span className={`label-sm ${a.dueAt < now ? "text-ink-3" : "text-pen"}`}>
          {dueLabel(a.dueAt, now)}
        </span>
        <span className="label-sm">{formatKoFull(toDateKey(new Date(a.dueAt)))} 마감</span>

        <span className="ml-auto flex items-center gap-3">
          <span className={`tabnum text-sm ${done ? "text-good" : ""}`}>
            {a.submitted}/{a.students}
          </span>
          {a.late > 0 && <Tag quiet>지각 {a.late}</Tag>}
          {asking ? (
            <span className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    await removeAssignment(a.id)
                    onRemoved()
                  } finally {
                    setBusy(false)
                  }
                }}
                className="label-sm text-pen underline-offset-2 hover:underline"
              >
                정말 거둘까요
              </button>
              <button
                type="button"
                onClick={() => setAsking(false)}
                className="label-sm hover:text-ink"
              >
                아니요
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setAsking(true)}
              className="label-sm hover:text-ink"
            >
              거두기
            </button>
          )}
        </span>
      </div>
      <p className="label-sm mt-1">{a.minWords}단어 이상</p>
    </li>
  )
}

function NewAssignmentForm({
  classId,
  onDone,
}: {
  classId: string
  onDone: () => void
}) {
  const [title, setTitle] = useState("")
  const [due, setDue] = useState(defaultDue)
  const [minWords, setMinWords] = useState(60)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setError(null)
    setBusy(true)
    try {
      await createAssignment({
        classId,
        title: title.trim(),
        // datetime-local은 시간대가 없는 문자열이라 브라우저의 지역 시각으로
        // 읽힌다. 선생님과 학생이 같은 시간대에 있다는 전제다.
        dueAt: new Date(due).getTime(),
        minWords,
      })
      onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="mb-6 border border-rule p-4"
    >
      {error && <ErrorNote>{error}</ErrorNote>}

      <label className="label-sm block" htmlFor="a-title">
        제목
      </label>
      <input
        id="a-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={80}
        placeholder="주말에 한 일"
        className="mt-1.5 w-full border border-field bg-transparent px-3 py-2.5 text-sm"
      />

      <div className="mt-4 flex flex-wrap gap-4">
        <span className="min-w-52 flex-1">
          <label className="label-sm block" htmlFor="a-due">
            마감
          </label>
          <input
            id="a-due"
            type="datetime-local"
            value={due}
            onChange={(e) => setDue(e.target.value)}
            className="mt-1.5 w-full border border-field bg-transparent px-3 py-2.5 text-sm"
          />
        </span>
        <span className="w-32">
          <label className="label-sm block" htmlFor="a-words">
            최소 단어
          </label>
          <input
            id="a-words"
            type="number"
            min={20}
            max={1200}
            value={minWords}
            onChange={(e) => setMinWords(Number(e.target.value))}
            className="tabnum mt-1.5 w-full border border-field bg-transparent px-3 py-2.5 text-sm"
          />
        </span>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-ink-3">
        마감이 지나도 낼 수는 있습니다. 늦게 낸 것은 현황판에 지각으로 표시돼요.
        최소 단어는 서버가 셉니다 — 모자라면 첨삭이 돌지 않습니다.
      </p>

      <div className="mt-4">
        <Pill type="submit" busy={busy} disabled={!title.trim()}>
          과제 내기
        </Pill>
      </div>
    </form>
  )
}

/* ── 과제 현황판 ───────────────────────────────────────── */

function BoardView({ id, onBack }: { id: string; onBack: () => void }) {
  const { data, error } = useAsync(() => fetchBoard(id), [id])

  return (
    <>
      <PageHeader
        no="04"
        title={data?.assignment.title ?? "과제"}
        meta={
          <button type="button" onClick={onBack} className="hover:text-ink">
            ← 반
          </button>
        }
        description={
          data
            ? `${data.className} · ${formatKoFull(toDateKey(new Date(data.assignment.dueAt)))} 마감 · ${data.assignment.minWords}단어 이상`
            : undefined
        }
      />

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading label="현황" />}

      {data && (
        <>
          <div className="mb-8 grid grid-cols-3 gap-6 border-b border-rule-2 pb-8">
            <Stat label="냈어요" value={`${data.assignment.submitted}/${data.assignment.students}`} />
            <Stat
              label="아직"
              value={Math.max(data.assignment.students - data.assignment.submitted, 0)}
              tone={data.assignment.submitted < data.assignment.students ? "warn" : "default"}
            />
            <Stat label="지각" value={data.assignment.late} />
          </div>
          <BoardTable students={data.students} />
        </>
      )}
    </>
  )
}

function BoardTable({ students }: { students: BoardRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">과제 제출 현황</caption>
        <thead>
          <tr className="border-b border-ink">
            <th scope="col" className="label-sm py-2 pr-3 text-left font-medium">학생</th>
            <th scope="col" className="label-sm py-2 pr-3 text-left font-medium">제출</th>
            <th scope="col" className="label-sm py-2 pr-3 text-right font-medium">단어</th>
            <th scope="col" className="label-sm py-2 pr-3 text-right font-medium">지적</th>
            <th scope="col" className="label-sm py-2 text-left font-medium">낸 날</th>
          </tr>
        </thead>
        <tbody>
          {students.map((s) => (
            <tr key={s.uid} className="border-b border-rule-2">
              <td className="py-3 pr-3">
                <span className={`font-medium ${s.active ? "" : "text-ink-3"}`}>{s.name}</span>
                {!s.active && <Tag quiet>내림</Tag>}
                {s.handle && (
                  <span className="ml-1.5 font-mono text-[11px] text-ink-3">@{s.handle}</span>
                )}
              </td>
              <td className="py-3 pr-3">
                {s.submitted ? (
                  <span className={s.late ? "text-warn" : "text-good"}>
                    {s.late ? "지각" : "냈어요"}
                  </span>
                ) : (
                  <span className={s.active ? "text-pen" : "text-ink-3"}>아직</span>
                )}
              </td>
              <td className="tabnum py-3 pr-3 text-right text-ink-2">
                {s.submitted ? s.words.toLocaleString() : "—"}
              </td>
              <td className="tabnum py-3 pr-3 text-right text-ink-2">
                {s.submitted ? s.corrections : "—"}
              </td>
              <td className="py-3 whitespace-nowrap text-ink-3">
                {s.dateKey ? formatKo(s.dateKey) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ── 학생 발급 ─────────────────────────────────────────── */

/** "김철수, chulsoo" 한 줄에 한 명. 발급 스크립트의 CSV와 같은 모양이다. */
function parseRoster(text: string): { rows: NewRow[]; bad: number } {
  let bad = 0
  const rows: NewRow[] = []

  for (const line of text.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const [name, handle] = trimmed.split(/[,\t]/).map((cell) => (cell ?? "").trim())
    if (!name || !handle) {
      bad++
      continue
    }
    rows.push({ name, handle: handle.replace(/^@+/, "") })
  }
  return { rows, bad }
}

interface NewRow {
  name: string
  handle: string
}

function IssueForm({
  classId,
  onIssued,
  onClose,
}: {
  classId: string
  onIssued: () => void
  onClose: () => void
}) {
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<IssueResult | null>(null)

  const { rows, bad } = useMemo(() => parseRoster(text), [text])

  const submit = async () => {
    setError(null)
    setBusy(true)
    try {
      const got = await issueStudents({ classId, students: rows })
      setResult(got)
      if (got.issued.length) {
        setText("")
        onIssued()
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /*
   * 발급이 끝나면 입력칸 대신 비밀번호 표를 보여준다. 이 표는 이 화면을
   * 떠나는 순간 사라진다 — 비밀번호는 어디에도 저장되지 않는다. 그래서
   * 닫기 전에 옮겨 적으라는 말을 크게 둔다.
   */
  if (result) {
    return (
      <div className="mb-6 border border-ink p-4">
        {result.issued.length > 0 && (
          <>
            <p className="label-sm text-pen">
              지금 한 번만 보입니다 — 옮겨 적은 뒤에 닫아주세요
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">발급된 학생과 임시 비밀번호</caption>
                <thead>
                  <tr className="border-b border-rule">
                    <th scope="col" className="label-sm py-2 pr-3 text-left font-medium">이름</th>
                    <th scope="col" className="label-sm py-2 pr-3 text-left font-medium">아이디</th>
                    <th scope="col" className="label-sm py-2 text-left font-medium">임시 비밀번호</th>
                  </tr>
                </thead>
                <tbody>
                  {result.issued.map((row) => (
                    <tr key={row.uid} className="border-b border-rule-2">
                      <td className="py-2.5 pr-3 font-medium">{row.name}</td>
                      <td className="py-2.5 pr-3 font-mono text-[13px] text-ink-2">
                        @{row.handle}
                      </td>
                      <td className="py-2.5 font-mono text-[13px] select-all">{row.password}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-ink-3">
              학생은 <b className="font-medium text-ink-2">아이디(@ 없이)</b>와 이 비밀번호로
              로그인합니다. 잊어버리면 학생 화면에서 다시 낼 수 있어요.
            </p>
          </>
        )}

        {result.failed.length > 0 && (
          <div className={result.issued.length ? "mt-4 border-t border-rule-2 pt-3" : ""}>
            <p className="label-sm text-pen">만들지 못한 {result.failed.length}명</p>
            <ul className="mt-1.5 space-y-1 text-sm text-ink-2">
              {result.failed.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4 flex gap-4">
          <Pill onClick={onClose}>닫기</Pill>
          <button
            type="button"
            onClick={() => setResult(null)}
            className="label-sm hover:text-ink"
          >
            더 발급하기
          </button>
        </div>
      </div>
    )
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="mb-6 border border-rule p-4"
    >
      {error && <ErrorNote>{error}</ErrorNote>}

      <label className="label-sm block" htmlFor="roster">
        한 줄에 한 명 — 이름, 아이디
      </label>
      <textarea
        id="roster"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        spellCheck={false}
        placeholder={"김철수, chulsoo\n박영희, younghee"}
        className="mt-1.5 w-full border border-field bg-transparent px-3 py-2.5 font-mono text-[13px] leading-relaxed"
      />

      <p className="mt-2 text-xs leading-relaxed text-ink-3">
        아이디는 로그인에 쓰는 이름입니다. 영문 소문자·숫자·밑줄 3–20자, 한 번 정하면
        바꾸지 않습니다 — 로그인 주소가 여기서 나오기 때문이에요. 이메일은 받지 않습니다.
      </p>

      <div className="mt-4 flex items-center gap-4">
        <Pill type="submit" busy={busy} disabled={rows.length === 0}>
          {rows.length > 0 ? `${rows.length}명 발급` : "발급"}
        </Pill>
        {bad > 0 && (
          <span className="label-sm text-pen">쉼표가 없는 줄 {bad}개는 건너뜁니다</span>
        )}
      </div>
    </form>
  )
}

/* ── 학생 한 명의 계정 ──────────────────────────────────── */

function AccountBlock({
  uid,
  name,
  active,
  onChanged,
}: {
  uid: string
  name: string
  active: boolean
  onChanged: () => void
}) {
  const [busy, setBusy] = useState<"reset" | "active" | "name" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fresh, setFresh] = useState<{ handle: string; password: string } | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const [asking, setAsking] = useState(false)

  const run = async (what: "reset" | "active" | "name", job: () => Promise<void>) => {
    setError(null)
    setBusy(what)
    try {
      await job()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="mb-8">
      <SectionTitle no="C">계정</SectionTitle>
      {error && <ErrorNote>{error}</ErrorNote>}

      {fresh && (
        <div className="mb-4 border border-ink p-4">
          <p className="label-sm text-pen">지금 한 번만 보입니다</p>
          <p className="mt-2 font-mono text-sm">
            @{fresh.handle} · <span className="select-all">{fresh.password}</span>
          </p>
          <p className="mt-2 text-xs text-ink-3">
            옛 비밀번호는 더 쓸 수 없어요. 이 화면을 떠나면 다시 볼 수 없습니다.
          </p>
        </div>
      )}

      <dl className="border-t border-rule-2 text-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule-2 py-3.5">
          <dt className="label-sm w-24">이름</dt>
          <dd className="flex flex-1 flex-wrap items-center gap-3">
            {editing ? (
              <>
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={40}
                  aria-label="학생 이름"
                  className="min-w-40 flex-1 border border-field bg-transparent px-2.5 py-1.5 text-sm"
                />
                <button
                  type="button"
                  disabled={busy !== null || !draft.trim()}
                  onClick={() =>
                    run("name", async () => {
                      await updateStudent({ uid, name: draft.trim() })
                      setEditing(false)
                      onChanged()
                    })
                  }
                  className="label-sm text-pen underline-offset-2 hover:underline"
                >
                  저장
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false)
                    setDraft(name)
                  }}
                  className="label-sm hover:text-ink"
                >
                  취소
                </button>
              </>
            ) : (
              <>
                <span className="flex-1 font-medium">{name}</span>
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="label-sm hover:text-ink"
                >
                  고치기
                </button>
              </>
            )}
          </dd>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule-2 py-3.5">
          <dt className="label-sm w-24">비밀번호</dt>
          <dd className="flex flex-1 flex-wrap items-center gap-3">
            <span className="flex-1 text-ink-3">잊어버렸으면 새로 냅니다</span>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                run("reset", async () => {
                  const got = await resetStudent(uid)
                  setFresh({ handle: got.handle, password: got.password })
                })
              }
              className="label-sm hover:text-ink disabled:opacity-40"
            >
              {busy === "reset" ? "내는 중" : "다시 내기"}
            </button>
          </dd>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
          <dt className="label-sm w-24">명부</dt>
          <dd className="flex flex-1 flex-wrap items-center gap-3">
            <span className="flex-1 text-ink-3">
              {active ? "다니는 중" : "내려둔 상태 — 첨삭을 받을 수 없어요"}
            </span>
            {asking ? (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    run("active", async () => {
                      await updateStudent({ uid, active: !active })
                      setAsking(false)
                      onChanged()
                    })
                  }
                  className="label-sm text-pen underline-offset-2 hover:underline"
                >
                  {active ? "정말 내릴까요" : "다시 올릴까요"}
                </button>
                <button
                  type="button"
                  onClick={() => setAsking(false)}
                  className="label-sm hover:text-ink"
                >
                  아니요
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setAsking(true)}
                className="label-sm hover:text-ink"
              >
                {active ? "내리기" : "올리기"}
              </button>
            )}
          </dd>
        </div>
      </dl>

      <p className="mt-3 text-xs leading-relaxed text-ink-3">
        내려도 계정과 쓴 글은 지우지 않습니다. 학원을 그만둔 것과 쓴 글이 없던 일이 되는
        것은 다르니까요. 다시 올리면 그대로 돌아옵니다.
      </p>
    </section>
  )
}
