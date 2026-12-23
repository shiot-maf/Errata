"use client"

import { useId, useState } from "react"
import { SENTENCE_TEMPLATES, type SentenceTemplate } from "@/lib/templates"

/**
 * 문장 틀 블록. 접힌 채로 시작한다 — 틀은 막힐 때 꺼내 쓰는 도구이지 써야
 * 하는 양식이 아니라는 걸 화면에서부터 보여주려는 것이다. 펼치면 틀이 아래로
 * 쌓이고, 누르면 커서 자리에 들어가 첫 빈칸이 골라진다.
 */
export function TemplateChips({ onPick }: { onPick: (t: SentenceTemplate) => void }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()

  return (
    <div className="border border-rule bg-sheet">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        <span className="flex-1">
          <span className="flex items-center gap-2 text-sm font-semibold">
            문장 틀
            <span className="border border-rule px-1.5 py-px font-mono text-[10px] font-medium tracking-[0.1em] text-ink-3">
              선택
            </span>
          </span>
          <span className="mt-0.5 block text-xs text-ink-3">
            막힐 때만 꺼내 쓰세요. 안 써도 괜찮아요.
          </span>
        </span>
        <span
          aria-hidden
          className={`font-mono text-sm text-ink-3 transition-transform ${open ? "rotate-90" : ""}`}
        >
          ›
        </span>
      </button>

      {open && (
        <div id={panelId} className="border-t border-rule-2 px-4 pt-3 pb-4">
          <p className="text-xs text-ink-3">누르면 입력창에 들어가요. ___ 부분을 내 말로 채우세요.</p>
          <ul className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
            {SENTENCE_TEMPLATES.map((t) => (
              <li key={t.en}>
                <button
                  type="button"
                  // 누르는 순간 입력창의 포커스·커서를 빼앗지 않게 한다
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onPick(t)
                    // 고른 뒤엔 접는다 — 펼친 목록이 휴대폰에서 입력창을 화면 밖으로 민다
                    setOpen(false)
                  }}
                  className="w-full border border-rule px-3 py-2 text-left text-[13px] leading-snug text-ink transition-colors hover:border-ink-3 active:bg-pen-soft"
                >
                  {t.en}
                  <small className="block text-[11px] text-ink-3">{t.ko}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
