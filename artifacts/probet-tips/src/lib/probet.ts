import type { QueryClient } from "@tanstack/react-query";
import {
  getGetDashboardQueryKey,
  getGetWalletQueryKey,
  getGetTransactionsQueryKey,
  getGetTipsQueryKey,
} from "@workspace/api-client-react";

export const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

export function money(n: number | undefined | null, currency = "KES") {
  const v = typeof n === "number" ? n : 0;
  return new Intl.NumberFormat("en-KE", { style: "currency", currency: currency || "KES" }).format(v);
}

function rawErrMsg(e: unknown): string {
  if (!e) return "Something went wrong.";
  const anyE = e as { data?: unknown; message?: string };
  const d = anyE.data as { error?: string; message?: string } | string | null | undefined;
  if (typeof d === "string" && d) return d;
  if (d && typeof d === "object") {
    if (d.error) return d.error;
    if (d.message) return d.message;
  }
  return anyE.message || "Something went wrong.";
}

const PRIVATE_TECHNICAL_DETAILS = /\b(api|backend|database|provider|server|token|secret|stack trace|sql|neon|internal error|failed to fetch|network error|request failed|timed out|timeout|http\s*[45]\d\d|cashia|payhero|football-data|openligadb|clerk|constraint|schema|relation|column|duplicate key|econn|enotfound|referenceerror|typeerror|undefined)\b|does not exist/i;

export function errMsg(e: unknown): string {
  const value = e as { status?: number; response?: { status?: number } } | null;
  const status = value?.status ?? value?.response?.status;
  const message = rawErrMsg(e);
  if ((typeof status === "number" && status >= 500) || PRIVATE_TECHNICAL_DETAILS.test(message)) {
    return "We couldn’t complete that request. Please try again shortly.";
  }
  return message;
}

export function adminErrMsg(e: unknown): string {
  return rawErrMsg(e);
}

export function invalidateMoney(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
  qc.invalidateQueries({ queryKey: getGetWalletQueryKey() });
  qc.invalidateQueries({ queryKey: getGetTransactionsQueryKey() });
  qc.invalidateQueries({ queryKey: getGetTipsQueryKey() });
}

export function fmtDate(s: string) {
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
