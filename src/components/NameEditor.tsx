"use client"

import { useState } from "react"
import { changeDisplayName } from "@/lib/firebase/auth"
import { Pill } from "./ui"

/**
 * 이름 고치기.
 *
 * 한동안 이름을 넣을 곳은 가입 양식뿐이었다. 가입을 닫으면서 그 입구가
 * 사라졌고, 선생님이 발급한 계정은 받은 이름 그대로 살아야 했다.
 * 핸들 옆에 같은 모양으로 둔다.
 */
export function NameEditor({
  current,
  onDone,
}: {
  current: string | null
  onDone: () => Promise<void> | void
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const name = value.trim()
  const changed = name.length > 0 && name !== (current ?? "").trim()

  const start = () => {
    setValue(current ?? "")
    setError(null)
    setOpen(true)
  }

  const save = async () => {
    if (!changed || busy) return
    setBusy(true)
    setError(null)
    try {
      await changeDisplayName(name)
      await onDone()
      setOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : "이름을 바꾸지 못했어요.")
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <div className="mt-2">
        <button
          type="button"
          onClick={start}
          className="font-mono text-[11px] tracking-[0.08em] text-ink-3 uppercase underline underline-offset-4 hover:text-ink"
        >
          이름 고치기
        </button>
      </div>
    )
  }

  return (
    <div className="mt-3 border-l-2 border-rule pl-4">
      <label className="block">
        <span className="label-sm block">이름</span>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void save()}
          autoFocus
          maxLength={40}
          autoComplete="name"
          className="mt-1.5 w-full max-w-xs rounded-xl border border-field bg-transparent px-3 py-2.5 text-sm"
        />
      </label>
      {error && (
        <p role="alert" className="mt-2 text-xs text-pen">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Pill variant="outline" onClick={() => void save()} disabled={!changed} busy={busy}>
          바꾸기
        </Pill>
        <Pill
          variant="quiet"
          onClick={() => {
            setOpen(false)
            setError(null)
          }}
        >
          취소
        </Pill>
      </div>
    </div>
  )
}
