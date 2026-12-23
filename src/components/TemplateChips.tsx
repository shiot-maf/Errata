"use client"

import { SENTENCE_TEMPLATES, type SentenceTemplate } from "@/lib/templates"

/**
 * 일기 입력창 위의 문장 틀 목록. 누르면 커서 자리에 들어가고 첫 빈칸이 골라진다.
 * 첫 문장을 시작하는 문턱만 낮추는 장치라서, 눈에 띄되 입력창보다 앞서지 않게
 * 작게 둔다.
 */
export function TemplateChips({ onPick }: { onPick: (t: SentenceTemplate) => void }) {
  return (
    <div>
      <p className="label-sm">
        문장 틀 <span className="normal-case tracking-normal">· 눌러서 넣고 ___ 를 채우세요</span>
      </p>
      {/* 한 줄로 두고 옆으로 넘긴다 — 열두 개를 접어 쌓으면 휴대폰에서 입력창이 화면 밖으로 밀린다 */}
      <div className="-mx-1 mt-2 flex snap-x gap-1.5 overflow-x-auto px-1 pb-2">
        {SENTENCE_TEMPLATES.map((t) => (
          <button
            key={t.en}
            type="button"
            // 누르는 순간 입력창의 포커스·커서를 빼앗지 않게 한다
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(t)}
            className="shrink-0 snap-start whitespace-nowrap rounded-sm border border-rule bg-sheet px-2.5 py-1.5 text-left text-[13px] leading-snug text-ink transition-colors hover:border-ink-3 active:bg-pen-soft"
          >
            {t.en}
            <small className="block text-[11px] text-ink-3">{t.ko}</small>
          </button>
        ))}
      </div>
    </div>
  )
}
