"use client"

import { useState } from "react"
import { Pill } from "@/components/ui"
import type { DiaryBurden, EnglishLevel, WritingSurvey as Survey } from "@/lib/types"

const LEVELS: { value: EnglishLevel; label: string; hint: string }[] = [
  { value: "beginner", label: "아직 서툴러요", hint: "짧은 문장도 한참 고민해요" },
  { value: "intermediate", label: "어느 정도 써요", hint: "쉬운 문장은 바로 나와요" },
  { value: "advanced", label: "편하게 써요", hint: "생각을 길게 풀 수 있어요" },
]

const BURDENS: { value: DiaryBurden; label: string; hint: string }[] = [
  { value: "heavy", label: "부담돼요", hint: "뭘 써야 할지부터 막혀요" },
  { value: "some", label: "조금", hint: "쓰다 보면 써져요" },
  { value: "light", label: "괜찮아요", hint: "쓸 거리가 늘 있어요" },
]

/**
 * 처음 쓰기 전에 두 가지만 묻는다. 답에 따라 문장 틀을 켤지 정한다.
 * 귀찮으면 건너뛸 수 있어야 한다 — 일기보다 설문이 먼저 문턱이 되면 안 된다.
 */
export function WritingSurvey({ onDone }: { onDone: (s: Survey) => Promise<void> }) {
  const [level, setLevel] = useState<EnglishLevel | null>(null)
  const [burden, setBurden] = useState<DiaryBurden | null>(null)
  const [busy, setBusy] = useState(false)

  const finish = async (s: Survey) => {
    setBusy(true)
    try {
      await onDone(s)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="시작 전 두 가지 질문" className="border border-rule bg-sheet p-5">
      <p className="label-sm">시작 전에 두 가지만</p>
      <p className="mt-1.5 text-sm text-ink-2">
        답에 맞춰 쓰기 화면을 조금 바꿔드려요. 나중에 설정에서 바꿀 수 있어요.
      </p>

      <Question
        title="영어로 글 쓰는 게 어느 정도인가요?"
        options={LEVELS}
        value={level}
        onChange={setLevel}
      />
      <Question
        title="매일 일기를 쓰는 게 부담되나요?"
        options={BURDENS}
        value={burden}
        onChange={setBurden}
      />

      <div className="mt-5 flex flex-wrap items-center gap-4">
        <Pill
          onClick={() => void finish({ level, burden, answeredAt: Date.now() })}
          disabled={!level || !burden}
          busy={busy}
        >
          시작하기
        </Pill>
        <Pill
          variant="quiet"
          disabled={busy}
          onClick={() => void finish({ level: null, burden: null, answeredAt: Date.now() })}
        >
          건너뛰기
        </Pill>
      </div>
    </section>
  )
}

function Question<T extends string>({
  title,
  options,
  value,
  onChange,
}: {
  title: string
  options: { value: T; label: string; hint: string }[]
  value: T | null
  onChange: (v: T) => void
}) {
  return (
    <fieldset className="mt-5">
      <legend className="text-[15px] font-semibold">{title}</legend>
      <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
        {options.map((o) => {
          const on = value === o.value
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(o.value)}
              className={`border px-3 py-2.5 text-left transition-colors ${
                on ? "border-ink bg-paper-2" : "border-rule hover:border-ink-3"
              }`}
            >
              <span className="block text-sm font-medium">{o.label}</span>
              <span className="block text-xs text-ink-3">{o.hint}</span>
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
