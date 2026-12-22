"use client"

import { useState, type ReactNode } from "react"
import { appUrl } from "@/lib/basePath"
import {
  authErrorMessage,
  signInWithEmail,
  signInWithGoogle,
} from "@/lib/firebase/auth"
import { toLoginEmail } from "@/lib/studentEmail"
import { ErrorNote } from "./ui"

/**
 * 로그인 전 화면.
 *
 * 가입 창구가 없다. 계정은 선생님이 발급한다.
 *
 * 한동안은 누구나 가입할 수 있었다. 개인용 앱일 때는 그게 맞았지만, 학원
 * 숙제 도구가 되면서 모르는 사람이 계정을 만들 이유가 사라졌다. 남는 것은
 * 비용과 관리할 거리뿐이다.
 *
 * 화면에서 양식을 치우는 것만으로는 닫히지 않는다는 점이 중요하다. Firebase의
 * 가입 엔드포인트는 공개 API이고, 웹 설정값은 어차피 번들에 실려 있다. 실제로
 * 막는 것은 콘솔의 "사용자 작업 → 가입(create) 사용 안 함"이고, 그걸 켜두면
 * 클라이언트 가입이 admin-restricted-operation으로 거절된다. 여기 양식을
 * 없애는 것은 그 거절을 사람에게 보여주지 않으려는 것이다.
 *
 * 구글 버튼은 남긴다. 이미 그걸로 쓰던 계정이 있고, 새 계정 생성은 위의 콘솔
 * 설정이 막는다 — 기존 사용자의 로그인은 그대로 된다.
 *
 * 비밀번호 재설정도 뺐다. 학생 계정의 주소는 받지 않는 합성 주소라 메일이
 * 갈 곳이 없고, 재발급은 선생님이 한다.
 */

export function Landing() {
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")

  const [busy, setBusy] = useState<null | "email" | "google">(null)
  const [error, setError] = useState<string | null>(null)

  /** 성공하면 onAuthStateChanged가 화면을 갈아치우므로 여기서 할 일은 없다 */
  const run = async (kind: "email" | "google", job: () => Promise<unknown>) => {
    setBusy(kind)
    setError(null)
    try {
      await job()
    } catch (e) {
      setError(authErrorMessage(e))
      setBusy(null)
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    // 학생은 자기 주소가 아니라 핸들을 안다. 둘 다 받는다.
    await run("email", () => signInWithEmail(toLoginEmail(login), password))
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-8 md:py-16">
      <div className="sheet reveal">
        <div className="px-6 pt-8 pb-4 md:px-12 md:pt-12">
          <span className="font-mono text-3xl font-semibold tracking-[0.22em] md:text-5xl">
            ERR<span className="text-pen">A</span>TA
          </span>
          <p className="mt-3 text-ink-3">
            Write. Correct. Count. — 틀린 것을 세어 두는 일기
          </p>
        </div>
        <div className="rule-double" />
        <div className="flex gap-5 border-b border-rule px-6 py-2 font-mono text-[10px] tracking-[0.1em] text-ink-3 uppercase md:px-12">
          <span>English diary</span>
          <span>26 categories</span>
          <span>Bring your own key</span>
        </div>

        <div className="px-6 py-8 md:px-12 md:py-12">
          <h1 className="text-2xl leading-snug font-semibold tracking-[-0.02em] md:text-3xl">
            영어로 하루를 적으면
            <br />
            내가 반복해서 틀리는 지점이 데이터로 쌓입니다.
          </h1>

          <ol className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            <Step no="01" title="쓰면 바로 첨삭">
              무엇이 왜 틀렸는지 한국어로 설명합니다.
            </Step>
            <Step no="02" title="모든 실수에 태그">
              시제·관사·전치사 등 26개 카테고리로 자동 분류됩니다.
            </Step>
            <Step no="03" title="취약점 리포트">
              무엇을 가장 많이 틀리는지, 나아지고 있는지 추이로 봅니다.
            </Step>
            <Step no="04" title="내 오답으로 복습">
              자주 틀린 것부터 골라 다시 물어봅니다.
            </Step>
          </ol>

          {/* ── 계정 ── */}
          <div className="mt-10 border-t border-rule pt-8">
            <h2 className="text-[15px] font-semibold">로그인</h2>
            <p className="mt-1.5 max-w-prose text-sm text-ink-3">
              계정은 선생님이 발급합니다. 받으신 아이디와 비밀번호로 들어오세요.
            </p>

            <form onSubmit={submit} className="mt-6 max-w-md space-y-4">
              <Field label="아이디 또는 이메일" hint="선생님께 받은 아이디(@ 없이)도 됩니다.">
                <input
                  type="text"
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  required
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="w-full rounded-xl border border-field bg-transparent px-3 py-2.5 font-mono text-sm"
                />
              </Field>

              <Field label="비밀번호">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-field bg-transparent px-3 py-2.5 font-mono text-sm"
                />
              </Field>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={busy !== null}
                  aria-busy={busy === "email"}
                  className="w-full bg-ink px-6 py-4 font-mono text-xs font-semibold tracking-[0.14em] text-sheet uppercase transition-opacity hover:opacity-90 disabled:opacity-50 sm:w-auto"
                >
                  {busy === "email" ? "연결 중" : "로그인"}
                </button>
              </div>
            </form>

            {error && (
              <div className="mt-4 max-w-md">
                <ErrorNote>{error}</ErrorNote>
              </div>
            )}

            <div className="mt-8 border-t border-rule-2 pt-6">
              <button
                onClick={() => void run("google", signInWithGoogle)}
                disabled={busy !== null}
                aria-busy={busy === "google"}
                className="w-full border border-rule px-6 py-3.5 font-mono text-xs font-semibold tracking-[0.14em] uppercase transition-colors hover:bg-paper-2 disabled:opacity-50 sm:w-auto"
              >
                {busy === "google" ? "연결 중" : "Google 계정으로 로그인"}
              </button>
              <p className="mt-4 max-w-prose text-xs text-ink-3">
                비밀번호를 잊었으면 선생님에게 말씀하세요 — 새로 발급해 드립니다.
                일기는 내 계정에만 저장되고, API 키는 브라우저를 벗어나지 않습니다.
              </p>
            </div>

            <p className="mt-6 border-t border-rule-2 pt-5 text-sm text-ink-3">
              계정이 없어도 어떤 앱인지 볼 수 있습니다 —{" "}
              <a
                href={appUrl("/?demo=1")}
                className="font-medium text-ink underline underline-offset-4"
              >
                샘플 데이터로 둘러보기
              </a>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="block">
      <span className="label-sm block">{label}</span>
      <span className="mt-1.5 block">{children}</span>
      {hint && <span className="mt-1.5 block text-xs text-ink-3">{hint}</span>}
    </label>
  )
}

function Step({
  no,
  title,
  children,
}: {
  no: string
  title: string
  children: ReactNode
}) {
  return (
    <li className="border-t border-rule-2 pt-4">
      <span className="font-mono text-[11px] font-semibold tracking-[0.1em] text-pen">
        {no}
      </span>
      <p className="mt-2 font-medium">{title}</p>
      <p className="mt-1 text-sm leading-relaxed text-ink-3">{children}</p>
    </li>
  )
}
