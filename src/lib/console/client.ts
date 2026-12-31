"use client"

import { auth } from "../firebase/client"
import { appUrl } from "../basePath"
import type {
  AssignmentRow,
  IssueResult,
  IssuedRow,
  BoardReport,
  ClassSummary,
  StudentReport,
  StudentRow,
} from "../server/console.types"

/**
 * 콘솔이 서버에 묻는 말.
 *
 * 콘솔은 Firestore를 직접 읽지 않는다. 규칙은 "본인만"이라 선생님이라도
 * 학생 문서에 닿지 못한다 — 그래서 전부 이 길로 간다.
 */

export class ConsoleError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = "ConsoleError"
  }
}

async function ask<T>(
  path: string,
  params: Record<string, string | number>,
  init?: { method: string; body?: unknown },
): Promise<T> {
  const user = auth.currentUser
  if (!user) throw new ConsoleError("로그인이 풀렸어요. 다시 들어와주세요.", 401)

  /*
   * 토큰을 강제로 갱신한다. 방금 선생님으로 임명된 계정은 역할이 실리지
   * 않은 토큰을 들고 있고, 그대로 보내면 "선생님만 볼 수 있어요"로
   * 거절당한다. 캐시된 토큰은 한 시간까지 묵는다.
   */
  const token = await user.getIdToken(true)

  const url = new URL(appUrl(path), window.location.origin)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))

  let res: Response
  try {
    res = await fetch(url, {
      method: init?.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        ...(init?.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
  } catch {
    throw new ConsoleError("서버에 연결하지 못했어요. 잠시 후 다시 시도해주세요.", 0)
  }

  const data = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new ConsoleError(data.error ?? "읽지 못했어요.", res.status)
  return data as T
}

export const fetchClasses = () =>
  ask<{ classes: ClassSummary[] }>("/api/console/classes", {})

export const fetchRoster = (classId: string, days: number) =>
  ask<{ room: ClassSummary; since: string; students: StudentRow[] }>("/api/console/class", {
    classId,
    days,
  })

export const fetchStudent = (uid: string, days: number) =>
  ask<StudentReport>("/api/console/student", { uid, days })

export const fetchAssignments = (classId: string) =>
  ask<{ assignments: AssignmentRow[] }>("/api/console/assignments", { classId })

export const fetchBoard = (id: string) => ask<BoardReport>("/api/console/assignment", { id })

export const createAssignment = (body: {
  classId: string
  title: string
  dueAt: number
  minWords: number
}) => ask<AssignmentRow>("/api/assignments", {}, { method: "POST", body })

export const removeAssignment = (id: string) =>
  ask<{ ok: true }>("/api/assignments", { id }, { method: "DELETE" })

export const issueStudents = (body: { classId: string; students: Array<{ name: string; handle: string }> }) =>
  ask<IssueResult>("/api/students", {}, { method: "POST", body })

export const resetStudent = (uid: string) =>
  ask<Omit<IssuedRow, "uid">>("/api/students/reset", {}, { method: "POST", body: { uid } })

export const updateStudent = (body: {
  uid: string
  name?: string
  active?: boolean
  classId?: string | null
}) => ask<{ ok: true }>("/api/students", {}, { method: "PATCH", body })
