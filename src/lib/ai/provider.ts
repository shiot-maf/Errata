"use client"

/**
 * 제공자 설정을 브라우저에 넣어두는 자리.
 *
 * 주소와 이름 목록 자체는 presets.ts에 있다 — 서버도 같은 것을 써야 해서
 * 갈라뒀다. 여기 남은 것은 "이 브라우저가 무엇을 고랐는가"뿐이다.
 */

import { STORAGE_KEYS } from "../storageKeys"
import { notifyStoredValueChanged } from "../browserStore"
import { trimSlash, type ProviderId } from "./presets"

export * from "./presets"

export function getProvider(): ProviderId {
  if (typeof window === "undefined") return "anthropic"
  return window.localStorage.getItem(STORAGE_KEYS.provider) === "compat"
    ? "compat"
    : "anthropic"
}

export function setProvider(provider: ProviderId): void {
  if (typeof window === "undefined") return
  window.localStorage.setItem(STORAGE_KEYS.provider, provider)
  notifyStoredValueChanged()
}

export function getCompatBaseUrl(): string {
  if (typeof window === "undefined") return ""
  return window.localStorage.getItem(STORAGE_KEYS.compatBaseUrl) ?? ""
}

export function getCompatModel(): string {
  if (typeof window === "undefined") return ""
  return window.localStorage.getItem(STORAGE_KEYS.compatModel) ?? ""
}

export function setCompatEndpoint(baseUrl: string, model: string): void {
  if (typeof window === "undefined") return
  window.localStorage.setItem(STORAGE_KEYS.compatBaseUrl, trimSlash(baseUrl))
  window.localStorage.setItem(STORAGE_KEYS.compatModel, model.trim())
  notifyStoredValueChanged()
}
