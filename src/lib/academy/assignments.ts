"use client"

import { useState } from "react"
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore"
import { db } from "../firebase/client"
import { isDemo } from "../demo/store"
import { ORG_ID } from "../org"

/**
 * 학생이 보는 과제.
 *
 * 과제 문서는 규칙에서 로그인한 사람에게 읽기가 열려 있고, 쓰기는 아무에게도
 * 열려 있지 않다. 그래서 읽는 것은 서버를 거치지 않는다 — 내는 것만 서버가
 * 한다.
 *
 * 반은 명부 문서에서 가져온다. 프로필 문서에 복사해두지 않은 이유가 있다.
 * 반이 바뀌면 두 곳을 고쳐야 하고, 한쪽을 빠뜨리면 학생이 지난 반의 과제를
 * 받는다. 명부가 한 벌이다.
 */

export interface OpenAssignment {
  id: string
  classId: string
  title: string
  dueAt: number
  minWords: number
}

export interface AssignmentView {
  /** 지금 쓰면 붙을 과제. 없으면 null */
  next: OpenAssignment | null
  /** 아직 안 낸 과제가 몇 개 더 있는지 (next 제외) */
  more: number
  /** 이미 낸 과제 중 마감이 가장 가까운 것 — "다 냈어요"를 보여주려고 */
  done: OpenAssignment | null
}

const empty: AssignmentView = { next: null, more: 0, done: null }

export async function loadAssignments(uid: string): Promise<AssignmentView> {
  if (isDemo()) return empty

  const member = await getDoc(doc(db, `orgs/${ORG_ID}/members/${uid}`))
  const classId = member.exists() ? ((member.get("classId") as string | null) ?? null) : null
  if (!classId) return empty

  /*
   * 조건은 반 하나뿐이고 정렬은 메모리에서 한다. classId에 등호를 걸고
   * dueAt으로 정렬하면 복합 색인이 필요한데, 색인은 에뮬레이터에서
   * 강제되지 않아 배포하고 나서야 터진다. 한 반의 과제는 한 학기에
   * 수십 개다.
   */
  const snap = await getDocs(
    query(collection(db, `orgs/${ORG_ID}/assignments`), where("classId", "==", classId)),
  )

  const now = Date.now()
  const open = snap.docs
    .map((d) => ({
      id: d.id,
      classId,
      title: (d.get("title") as string) ?? "",
      dueAt: (d.get("dueAt") as number) ?? 0,
      minWords: (d.get("minWords") as number) ?? 0,
    }))
    // 마감이 지난 과제도 남겨둔다. 늦게라도 내는 길은 열어두고, 늦은 것은
    // 서버가 표시한다. 다만 한 주 넘게 지난 것은 더 보여주지 않는다.
    .filter((a) => a.dueAt > now - 7 * 86_400_000)
    .sort((a, b) => a.dueAt - b.dueAt)

  if (open.length === 0) return empty

  // 이미 낸 것 — 첨삭이 끝난 일기가 그 과제를 가리키고 있으면 낸 것이다.
  const ids = open.slice(0, 30).map((a) => a.id)
  const mine = await getDocs(
    query(collection(db, `diaryUsers/${uid}/entries`), where("assignmentId", "in", ids)),
  )
  const submitted = new Set(
    mine.docs.filter((d) => d.get("feedback") != null).map((d) => d.get("assignmentId") as string),
  )

  const todo = open.filter((a) => !submitted.has(a.id))
  return {
    next: todo[0] ?? null,
    more: Math.max(todo.length - 1, 0),
    done: todo.length === 0 ? (open[open.length - 1] ?? null) : null,
  }
}

/** 마감까지 남은 시간을 사람 말로. */
export function dueLabel(dueAt: number, now = Date.now()): string {
  const ms = dueAt - now
  if (ms <= 0) {
    const over = Math.floor(-ms / 86_400_000)
    return over === 0 ? "마감 지남" : `${over}일 지남`
  }
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 1) return "곧 마감"
  if (hours < 24) return `${hours}시간 남음`
  return `${Math.floor(hours / 24)}일 남음`
}

/**
 * 렌더 중에 읽는 시계.
 *
 * 그냥 Date.now()를 JSX 안에서 부르면 같은 화면이 다시 그려질 때마다 값이
 * 달라진다. "3일 남음"이 렌더 사이에 "2일 남음"으로 바뀌는 식이다. 한 번만
 * 읽고 그 값을 들고 다닌다 — 마감까지 남은 시간은 초 단위로 맞을 필요가 없다.
 */
export function useNow(): number {
  const [now] = useState(() => Date.now())
  return now
}
