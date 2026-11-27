import type { FixtureDateFilter } from "./openligadb.js";

const API_BASE_URL = "https://api.football-data.org/v4";
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_STANDINGS_LOOKUPS = 8;
const LIVE_SCORE_CACHE_TTL_MS = 55 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

type ApiMatch = {
  id: number;
  status: string;
  utcDate: string;
  lastUpdated?: string;
  competition?: { id: number; name: string };
  homeTeam?: { id: number; name: string };
  awayTeam?: { id: number; name: string };
  score?: {
    fullTime?: { home?: number | null; away?: number | null } | null;
    regularTime?: { home?: number | null; away?: number | null } | null;
    halfTime?: { home?: number | null; away?: number | null } | null;
  };
};

type StandingRow = {
  team?: { id: number };
  playedGames?: number;
  points?: number;
  goalDifference?: number;
  form?: string | null;
};

type StandingResponse = {
  standings?: Array<{ table?: StandingRow[] }>;
};

type FixtureResponse = {
  fixtures: Array<{
    fixtureId: string;
    competition: string;
    matchDate: string;
    kickoff: string;
    homeTeam: string;
    awayTeam: string;
    suggestedSelection: string | null;
    rationale: string;
  }>;
  unavailableCompetitions: string[];
  sourceNote: string;
};

type CacheItem<T> = { expiresAt: number; value: T };
const standingsCache = new Map<number, CacheItem<Map<number, StandingRow>>>();
const fixturesCache = new Map<string, CacheItem<FixtureResponse>>();
const liveScoreCache = new Map<string, CacheItem<Map<string, {
  status: "upcoming" | "live" | "finished";
  homeScore: number | null;
  awayScore: number | null;
  source: "Football-Data.org";
  updatedAt: string | null;
}>>>();

export type LiveScoreTarget = {
  id: string;
  matchDate: string;
  kickoff: string;
  homeTeam: string;
  awayTeam: string;
};

export type FootballDataLiveScore = {
  tipEntryId: string;
  status: "upcoming" | "live" | "finished";
  homeScore: number | null;
  awayScore: number | null;
  source: "Football-Data.org";
  updatedAt: string | null;
};

function normalizedTeamName(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/gi, "").toLowerCase();
}

function isIntegerScore(value: number | null | undefined): value is number {
  return Number.isInteger(value) && value! >= 0;
}

export class FixtureProviderError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

function localFixtureDateTime(utcDate: string): { matchDate: string; kickoff: string } {
  const date = new Date(utcDate);
  if (!Number.isFinite(date.getTime())) throw new FixtureProviderError("The fixture provider returned an invalid kickoff time.", 502);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    matchDate: `${values.year}-${values.month}-${values.day}`,
    kickoff: `${values.hour}:${values.minute}`,
  };
}

function formPoints(form?: string | null): number | null {
  if (!form) return null;
  const results = form.replaceAll(",", "").replaceAll(" ", "").toUpperCase().slice(-5);
  if (!results) return null;
  return [...results].reduce((points, result) => points + (result === "W" ? 3 : result === "D" ? 1 : 0), 0) / results.length;
}

function teamStrength(row: StandingRow): number | null {
  const played = Number(row.playedGames);
  if (!Number.isFinite(played) || played <= 0) return null;
  const pointsPerGame = Number(row.points ?? 0) / played;
  const goalDifferencePerGame = Number(row.goalDifference ?? 0) / played;
  const recentForm = formPoints(row.form);
  const recentFormPerGame = recentForm ?? pointsPerGame;
  return pointsPerGame * 0.65 + goalDifferencePerGame * 0.1 + recentFormPerGame * 0.25;
}

export function suggestFixtureSelection(
  home: StandingRow | undefined,
  away: StandingRow | undefined,
): string | null {
  if (!home || !away) return null;
  const homeStrength = teamStrength(home);
  const awayStrength = teamStrength(away);
  if (homeStrength == null || awayStrength == null) return null;
  const advantage = homeStrength - awayStrength + 0.22;
  if (advantage >= 0.65) return "Home win";
  if (advantage <= -0.65) return "Away win";
  if (advantage >= 0.18) return "Home or draw (1X)";
  if (advantage <= -0.18) return "Draw or away (X2)";
  return "Draw";
}

async function providerJson<T>(token: string, path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      headers: {
        "X-Auth-Token": token,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new FixtureProviderError("The football fixture service could not be reached. Please try again shortly.", 502);
  }
  if (response.status === 429) {
    throw new FixtureProviderError("The free fixture-service request limit was reached. Please wait a minute and try again.", 429);
  }
  if (response.status === 401 || response.status === 403) {
    throw new FixtureProviderError("The fixture-service token was rejected. Check the Football-Data.org token in the Vercel project settings.", 503);
  }
  if (!response.ok) {
    throw new FixtureProviderError("The football fixture service could not return data. Please try again later.", 502);
  }
  return await response.json() as T;
}

function dateInNairobi(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDate(date: string, days: number): string {
  const shifted = new Date(`${date}T12:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

async function standingsFor(token: string, competitionId: number): Promise<Map<number, StandingRow>> {
  const cached = standingsCache.get(competitionId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const payload = await providerJson<StandingResponse>(token, `/competitions/${competitionId}/standings`);
  const rows = payload.standings?.flatMap((standing) => standing.table ?? []) ?? [];
  const rowsByTeam = new Map<number, StandingRow>();
  for (const row of rows) {
    const teamId = Number(row.team?.id);
    const strength = teamStrength(row);
    if (Number.isFinite(teamId) && strength != null) rowsByTeam.set(teamId, row);
  }
  standingsCache.set(competitionId, { expiresAt: Date.now() + CACHE_TTL_MS, value: rowsByTeam });
  return rowsByTeam;
}

export async function configureUpcomingFixtures(
  token: string,
  filter: FixtureDateFilter | number,
): Promise<FixtureResponse> {
  const normalizedFilter: FixtureDateFilter = typeof filter === "number"
    ? { mode: "lookahead", lookaheadDays: filter }
    : filter;
  const now = new Date();
  const dateFrom = normalizedFilter.mode === "date"
    ? shiftDate(normalizedFilter.matchDate, -1)
    : dateInNairobi(now);
  const dateTo = normalizedFilter.mode === "date"
    ? shiftDate(normalizedFilter.matchDate, 1)
    : dateInNairobi(new Date(now.getTime() + normalizedFilter.lookaheadDays * DAY_MS));
  const cacheKey = normalizedFilter.mode === "date"
    ? `${dateInNairobi(now)}:date:${normalizedFilter.matchDate}`
    : `${dateFrom}:${dateTo}`;
  const cached = fixturesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const search = new URLSearchParams({ dateFrom, dateTo });
  const payload = await providerJson<{ matches?: ApiMatch[] }>(token, `/matches?${search}`);
  const matches = (payload.matches ?? [])
    .filter((match) => ["SCHEDULED", "TIMED"].includes(match.status))
    .filter((match) => match.competition?.id && match.homeTeam?.id && match.awayTeam?.id && match.utcDate)
    .sort((a, b) => a.utcDate.localeCompare(b.utcDate));

  const competitions = [...new Map(matches.map((match) => [match.competition!.id, match.competition!.name])).entries()];
  const standingsByCompetition = new Map<number, Map<number, StandingRow>>();
  const unavailableCompetitions: string[] = [];
  for (const [index, [competitionId, competitionName]] of competitions.entries()) {
    if (index >= MAX_STANDINGS_LOOKUPS) {
      unavailableCompetitions.push(competitionName);
      continue;
    }
    try {
      standingsByCompetition.set(competitionId, await standingsFor(token, competitionId));
    } catch (error) {
      if (error instanceof FixtureProviderError && error.statusCode === 429) {
        unavailableCompetitions.push(competitionName, ...competitions.slice(index + 1).map(([, name]) => name));
        break;
      }
      unavailableCompetitions.push(competitionName);
    }
  }

  const fixtures = matches.flatMap((match) => {
    const competitionId = match.competition!.id;
    const standings = standingsByCompetition.get(competitionId);
    const suggestion = standings
      ? suggestFixtureSelection(
          standings.get(match.homeTeam!.id),
          standings.get(match.awayTeam!.id),
        )
      : null;
    const local = localFixtureDateTime(match.utcDate);
    if (normalizedFilter.mode === "date" && local.matchDate !== normalizedFilter.matchDate) return [];
    return {
      fixtureId: String(match.id),
      competition: match.competition!.name,
      ...local,
      homeTeam: match.homeTeam!.name,
      awayTeam: match.awayTeam!.name,
      suggestedSelection: suggestion,
      rationale: suggestion
        ? "Initial suggestion based on current league performance and recent form. Review it before publishing."
        : "No current table data is available for this competition. Choose a prediction manually.",
    };
  });
  const result = {
    fixtures,
    unavailableCompetitions: [...new Set(unavailableCompetitions)],
    sourceNote: "Fixtures come from Football-Data.org. Suggestions use current standings and recent form; review each selection and enter the odds before publishing.",
  };
  fixturesCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: result });
  return result;
}

export async function getFootballDataLiveScores(
  token: string,
  targets: LiveScoreTarget[],
  now: Date = new Date(),
): Promise<Map<string, FootballDataLiveScore>> {
  if (!targets.length) return new Map();
  const cacheKey = dateInNairobi(now);
  const cached = liveScoreCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const targetKeys = new Set(targets.map((target) =>
      `${target.matchDate}|${normalizedTeamName(target.homeTeam)}|${normalizedTeamName(target.awayTeam)}`,
    ));
    const results = new Map<string, FootballDataLiveScore>();
    for (const [key, score] of cached.value) {
      if (!targetKeys.has(key)) continue;
      const target = targets.find((item) =>
        `${item.matchDate}|${normalizedTeamName(item.homeTeam)}|${normalizedTeamName(item.awayTeam)}` === key,
      );
      if (target) results.set(target.id, { tipEntryId: target.id, ...score });
    }
    return results;
  }

  const dateFrom = dateInNairobi(new Date(now.getTime() - 3 * DAY_MS));
  const dateTo = dateInNairobi(new Date(now.getTime() + DAY_MS));
  const query = new URLSearchParams({ dateFrom, dateTo });
  const payload = await providerJson<{ matches?: ApiMatch[] }>(token, `/matches?${query}`);
  const byMatch = new Map<string, ApiMatch>();
  for (const match of payload.matches ?? []) {
    const local = localFixtureDateTime(match.utcDate);
    const home = match.homeTeam?.name?.trim();
    const away = match.awayTeam?.name?.trim();
    if (!local || !home || !away) continue;
    byMatch.set(`${local.matchDate}|${normalizedTeamName(home)}|${normalizedTeamName(away)}`, match);
  }

  const cacheValue = new Map<string, {
    status: "upcoming" | "live" | "finished";
    homeScore: number | null;
    awayScore: number | null;
    source: "Football-Data.org";
    updatedAt: string | null;
  }>();
  const results = new Map<string, FootballDataLiveScore>();
  for (const target of targets) {
    const key = `${target.matchDate}|${normalizedTeamName(target.homeTeam)}|${normalizedTeamName(target.awayTeam)}`;
    const match = byMatch.get(key);
    if (!match) continue;
    const status: "upcoming" | "live" | "finished" = ["IN_PLAY", "PAUSED", "LIVE"].includes(match.status)
      ? "live"
      : match.status === "FINISHED" ? "finished" : "upcoming";
    const score = status === "finished"
      ? match.score?.fullTime ?? match.score?.regularTime
      : match.score?.fullTime ?? match.score?.regularTime ?? match.score?.halfTime;
    const value = {
      status,
      homeScore: isIntegerScore(score?.home) ? score.home : null,
      awayScore: isIntegerScore(score?.away) ? score.away : null,
      source: "Football-Data.org" as const,
      updatedAt: match.lastUpdated && Number.isFinite(Date.parse(match.lastUpdated))
        ? new Date(match.lastUpdated).toISOString()
        : null,
    };
    cacheValue.set(key, value);
    results.set(target.id, { tipEntryId: target.id, ...value });
  }
  liveScoreCache.set(cacheKey, { expiresAt: Date.now() + LIVE_SCORE_CACHE_TTL_MS, value: cacheValue });
  return results;
}
