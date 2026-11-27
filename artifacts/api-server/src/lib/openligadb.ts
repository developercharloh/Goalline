const API_BASE_URL = "https://api.openligadb.de";
const CACHE_TTL_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const SUPPORTED_COMPETITIONS = [
  { shortcut: "bl1", label: "German Bundesliga" },
  { shortcut: "bl2", label: "German 2. Bundesliga" },
  { shortcut: "bl3", label: "German 3. Liga" },
  { shortcut: "dfb", label: "DFB Pokal" },
  { shortcut: "ucl", label: "UEFA Champions League" },
  { shortcut: "pl", label: "Premier League" },
  { shortcut: "ERE", label: "Eredivisie" },
  { shortcut: "öbl", label: "Austrian Bundesliga" },
  { shortcut: "ffb1", label: "German Women's Bundesliga" },
  { shortcut: "WCL", label: "UEFA Women's Champions League" },
] as const;

export type OpenLigaMatch = {
  matchID?: number;
  matchDateTimeUTC?: string;
  lastUpdateDateTime?: string;
  matchIsFinished?: boolean;
  leagueName?: string;
  team1?: { teamId?: number; teamName?: string };
  team2?: { teamId?: number; teamName?: string };
  matchResults?: Array<{
    pointsTeam1?: number | null;
    pointsTeam2?: number | null;
    resultOrderID?: number;
    resultTypeKind?: string | null;
  }>;
  goals?: Array<{
    scoreTeam1?: number | null;
    scoreTeam2?: number | null;
    matchMinute?: number | null;
  }>;
};

export type OpenLigaFixture = {
  fixtureId: string;
  competition: string;
  matchDate: string;
  kickoff: string;
  homeTeam: string;
  awayTeam: string;
  suggestedSelection: string | null;
  rationale: string;
};

export type OpenLigaFixtureResult = {
  fixtures: OpenLigaFixture[];
  unavailableCompetitions: string[];
  sourceNote: string;
};

export type FixtureDateFilter =
  | { mode: "lookahead"; lookaheadDays: number }
  | { mode: "date"; matchDate: string };

type CacheItem = { expiresAt: number; value: OpenLigaFixtureResult };
const fixtureCache = new Map<string, CacheItem>();
type LiveScore = {
  status: "upcoming" | "live" | "finished" | "unavailable";
  homeScore: number | null;
  awayScore: number | null;
  source: "OpenLigaDB";
  updatedAt: string | null;
};
type LiveScoreCacheItem = { expiresAt: number; value: Map<string, LiveScore> };
const liveScoreCache = new Map<string, LiveScoreCacheItem>();
type OpenLigaGroupCacheItem = { lastChanged: string | null; matches: OpenLigaMatch[] };
const groupDataCache = new Map<string, OpenLigaGroupCacheItem>();
const currentGroupCache = new Map<string, { expiresAt: number; orderId: number }>();

const normalizeTeamName = (name: string) => name
  .normalize("NFKD")
  .replace(/\p{M}/gu, "")
  .replace(/[^a-z0-9]+/gi, "")
  .toLowerCase();

function seasonForDate(matchDate: string): number {
  const [year, month] = matchDate.split("-").map(Number);
  return month >= 7 ? year : year - 1;
}

function currentSeason(now: Date): number {
  return now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}

function finalScore(match: OpenLigaMatch): [number, number] | null {
  const result = match.matchResults?.find((item) => item.resultTypeKind === "After90Minutes");
  if (result && Number.isInteger(result.pointsTeam1) && Number.isInteger(result.pointsTeam2)) {
    return [result.pointsTeam1!, result.pointsTeam2!];
  }
  const goals = [...(match.goals ?? [])].sort((a, b) => (a.matchMinute ?? 0) - (b.matchMinute ?? 0));
  const lastGoal = goals.at(-1);
  if (Number.isInteger(lastGoal?.scoreTeam1) && Number.isInteger(lastGoal?.scoreTeam2)) {
    return [lastGoal!.scoreTeam1!, lastGoal!.scoreTeam2!];
  }
  return null;
}

type RecentTeamMatch = { playedAt: number; goalsFor: number; goalsAgainst: number };

function recentMatchesByTeam(matches: OpenLigaMatch[], before: number): Map<string, RecentTeamMatch[]> {
  const result = new Map<string, RecentTeamMatch[]>();
  for (const match of matches) {
    if (!match.matchIsFinished) continue;
    const playedAt = Date.parse(match.matchDateTimeUTC ?? "");
    const score = finalScore(match);
    const home = match.team1?.teamName?.trim();
    const away = match.team2?.teamName?.trim();
    if (!Number.isFinite(playedAt) || playedAt >= before || !score || !home || !away) continue;
    const add = (team: string, goalsFor: number, goalsAgainst: number) => {
      const key = normalizeTeamName(team);
      result.set(key, [...(result.get(key) ?? []), { playedAt, goalsFor, goalsAgainst }]);
    };
    add(home, score[0], score[1]);
    add(away, score[1], score[0]);
  }
  for (const teamMatches of result.values()) {
    teamMatches.sort((a, b) => b.playedAt - a.playedAt);
  }
  return result;
}

function poisson(lambda: number, maxGoals = 8): number[] {
  const probabilities = [Math.exp(-lambda)];
  for (let goals = 1; goals <= maxGoals; goals += 1) {
    probabilities.push(probabilities[goals - 1] * lambda / goals);
  }
  return probabilities;
}

function suggestFromRecentResults(
  homeTeam: string,
  awayTeam: string,
  history: Map<string, RecentTeamMatch[]>,
): { selection: string; rationale: string } | null {
  const home = (history.get(normalizeTeamName(homeTeam)) ?? []).slice(0, 6);
  const away = (history.get(normalizeTeamName(awayTeam)) ?? []).slice(0, 6);
  if (home.length < 4 || away.length < 4) return null;
  const average = (matches: RecentTeamMatch[], key: "goalsFor" | "goalsAgainst") =>
    matches.reduce((sum, match) => sum + match[key], 0) / matches.length;
  const expectedHomeGoals = Math.max(0.15, Math.min(4, (
    average(home, "goalsFor") + average(away, "goalsAgainst")
  ) / 2 * 1.08));
  const expectedAwayGoals = Math.max(0.15, Math.min(4, (
    average(away, "goalsFor") + average(home, "goalsAgainst")
  ) / 2 * 0.92));
  const homeGoals = poisson(expectedHomeGoals);
  const awayGoals = poisson(expectedAwayGoals);
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let bothScore = 0;
  const totalGoals: number[] = Array(17).fill(0);
  for (let h = 0; h < homeGoals.length; h += 1) {
    for (let a = 0; a < awayGoals.length; a += 1) {
      const probability = homeGoals[h] * awayGoals[a];
      if (h > a) homeWin += probability;
      else if (h === a) draw += probability;
      else awayWin += probability;
      if (h > 0 && a > 0) bothScore += probability;
      totalGoals[h + a] += probability;
    }
  }
  const candidates: Array<{ selection: string; probability: number }> = [
    { selection: "Home win", probability: homeWin },
    { selection: "Draw", probability: draw },
    { selection: "Away win", probability: awayWin },
    { selection: "Home or draw (1X)", probability: homeWin + draw },
    { selection: "Draw or away (X2)", probability: draw + awayWin },
    { selection: "Home or away (12)", probability: homeWin + awayWin },
    { selection: "Both teams to score: Yes", probability: bothScore },
    { selection: "Both teams to score: No", probability: 1 - bothScore },
  ];
  for (const line of [1.5, 2.5, 3.5]) {
    const over = totalGoals.reduce((sum, probability, goals) => sum + (goals > line ? probability : 0), 0);
    candidates.push(
      { selection: `Over ${line} goals`, probability: over },
      { selection: `Under ${line} goals`, probability: 1 - over },
    );
  }
  const best = candidates.reduce((current, candidate) =>
    candidate.probability > current.probability ? candidate : current,
  );
  if (best.probability < 0.62) return null;
  const sampleSize = Math.min(home.length, away.length);
  return {
    selection: best.selection,
    rationale: `Statistical estimate from each club’s last ${sampleSize} completed matches, using goals scored and conceded. Estimated likelihood: ${Math.round(best.probability * 100)}%. Review the pick and odds before posting.`,
  };
}

function liveScoreForMatch(match: OpenLigaMatch, now: Date): LiveScore | null {
  const kickoff = Date.parse(match.matchDateTimeUTC ?? "");
  if (!Number.isFinite(kickoff)) return null;
  const finished = match.matchIsFinished === true;
  const status = finished ? "finished" : kickoff <= now.getTime() ? "live" : "upcoming";
  const score = finished
    ? finalScore(match)
    : (() => {
        const goals = [...(match.goals ?? [])]
          .sort((a, b) => (a.matchMinute ?? 0) - (b.matchMinute ?? 0));
        const latest = goals.at(-1);
        if (Number.isInteger(latest?.scoreTeam1) && Number.isInteger(latest?.scoreTeam2)) {
          return [latest!.scoreTeam1!, latest!.scoreTeam2!] as [number, number];
        }
        const halfTime = match.matchResults?.find((item) => item.resultTypeKind === "HalfTime");
        return Number.isInteger(halfTime?.pointsTeam1) && Number.isInteger(halfTime?.pointsTeam2)
          ? [halfTime!.pointsTeam1!, halfTime!.pointsTeam2!] as [number, number]
          : null;
      })();
  return {
    status,
    homeScore: score?.[0] ?? null,
    awayScore: score?.[1] ?? null,
    source: "OpenLigaDB",
    updatedAt: match.lastUpdateDateTime && Number.isFinite(Date.parse(match.lastUpdateDateTime))
      ? new Date(match.lastUpdateDateTime).toISOString()
      : null,
  };
}

export function normalizeOpenLigaLiveScores(
  matches: OpenLigaMatch[],
  targets: MatchScoreTarget[],
  now: Date = new Date(),
): Map<string, MatchScoreUpdate> {
  const byMatch = new Map<string, OpenLigaMatch>();
  for (const match of matches) {
    const local = match.matchDateTimeUTC ? localFixtureDateTime(match.matchDateTimeUTC) : null;
    const home = match.team1?.teamName?.trim();
    const away = match.team2?.teamName?.trim();
    if (!local || !home || !away) continue;
    byMatch.set(`${local.matchDate}|${normalizeTeamName(home)}|${normalizeTeamName(away)}`, match);
  }
  const updates = new Map<string, MatchScoreUpdate>();
  for (const target of targets) {
    const key = `${target.matchDate}|${normalizeTeamName(target.homeTeam)}|${normalizeTeamName(target.awayTeam)}`;
    const match = byMatch.get(key);
    const score = match ? liveScoreForMatch(match, now) : null;
    if (score) updates.set(target.id, { tipEntryId: target.id, ...score });
  }
  return updates;
}

export type MatchScoreTarget = {
  id: string;
  matchDate: string;
  kickoff: string;
  homeTeam: string;
  awayTeam: string;
};

export type MatchScoreUpdate = LiveScore & { tipEntryId: string };

function localFixtureDateTime(utcDate: string): { matchDate: string; kickoff: string } | null {
  const date = new Date(utcDate);
  if (!Number.isFinite(date.getTime())) return null;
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

export function normalizeOpenLigaMatches(
  shortcut: string,
  matches: OpenLigaMatch[],
  filter: FixtureDateFilter | number,
  now: Date = new Date(),
): OpenLigaFixture[] {
  const normalizedFilter: FixtureDateFilter = typeof filter === "number"
    ? { mode: "lookahead", lookaheadDays: filter }
    : filter;
  const start = now.getTime();
  const end = normalizedFilter.mode === "date"
    ? Date.parse(`${normalizedFilter.matchDate}T23:59:59.999+03:00`)
    : start + normalizedFilter.lookaheadDays * DAY_MS;
  const history = recentMatchesByTeam(matches, end);
  return matches.flatMap((match) => {
    const kickoffMs = Date.parse(match.matchDateTimeUTC ?? "");
    const homeTeam = match.team1?.teamName?.trim();
    const awayTeam = match.team2?.teamName?.trim();
    const local = match.matchDateTimeUTC ? localFixtureDateTime(match.matchDateTimeUTC) : null;
    if (
      !Number.isFinite(match.matchID) ||
      !Number.isFinite(kickoffMs) ||
      !local ||
      kickoffMs < start ||
      (normalizedFilter.mode === "lookahead" && kickoffMs > end) ||
      (normalizedFilter.mode === "date" && local.matchDate !== normalizedFilter.matchDate) ||
      match.matchIsFinished === true ||
      !homeTeam ||
      !awayTeam
    ) return [];
    const analysis = suggestFromRecentResults(homeTeam, awayTeam, history);
    return [{
      fixtureId: `openligadb:${shortcut}:${match.matchID}`,
      competition: match.leagueName?.trim() || shortcut,
      ...local,
      homeTeam,
      awayTeam,
      suggestedSelection: analysis?.selection ?? null,
      rationale: analysis?.rationale ?? "There are not enough recent completed results to make a reliable statistical suggestion. Choose a prediction and verify odds manually.",
    }];
  });
}

async function fixturesForCompetition(
  shortcut: string,
  label: string,
  filter: FixtureDateFilter,
  now: Date,
): Promise<{ fixtures: OpenLigaFixture[]; unavailable: string | null }> {
  try {
    const seasons = filter.mode === "date"
      ? [seasonForDate(filter.matchDate)]
      : [...new Set([
          currentSeason(now),
          currentSeason(new Date(now.getTime() + filter.lookaheadDays * DAY_MS)),
        ])];
    const seasonResults = await Promise.all(seasons.map(async (season) => {
      try {
        return { matches: await matchesForSeason(shortcut, season), unavailable: false };
      } catch {
        return { matches: [] as OpenLigaMatch[], unavailable: true };
      }
    }));
    const matches = seasonResults.flatMap((result) => result.matches);
    if (!matches.length && seasonResults.every((result) => result.unavailable)) {
      return { fixtures: [], unavailable: label };
    }
    return {
      fixtures: normalizeOpenLigaMatches(shortcut, matches, filter, now),
      unavailable: seasonResults.some((result) => result.unavailable) ? label : null,
    };
  } catch {
    return { fixtures: [], unavailable: label };
  }
}

export async function configureOpenLigaDbFixtures(filter: FixtureDateFilter): Promise<OpenLigaFixtureResult> {
  const now = new Date();
  const today = localFixtureDateTime(now.toISOString())?.matchDate ?? now.toISOString().slice(0, 10);
  const filterKey = filter.mode === "date" ? `date:${filter.matchDate}` : `lookahead:${filter.lookaheadDays}`;
  const cacheKey = `${today}:${filterKey}`;
  const cached = fixtureCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const results = await Promise.all(SUPPORTED_COMPETITIONS.map(({ shortcut, label }) =>
    fixturesForCompetition(shortcut, label, filter, now),
  ));
  const fixtures = results
    .flatMap((result) => result.fixtures)
    .sort((a, b) => `${a.matchDate} ${a.kickoff}`.localeCompare(`${b.matchDate} ${b.kickoff}`));
  const unavailableCompetitions = results
    .flatMap((result) => result.unavailable ? [result.unavailable] : []);
  const sourceNote = [
    "OpenLigaDB provides fixtures and recent match results for selected European competitions. Suggestions are calculated from those results; odds must be checked manually.",
    unavailableCompetitions.length
      ? `Could not load these OpenLigaDB competitions: ${unavailableCompetitions.join(", ")}.`
      : "",
  ].filter(Boolean).join(" ");
  const result = { fixtures, unavailableCompetitions, sourceNote };
  fixtureCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: result });
  return result;
}

async function matchesForSeason(shortcut: string, season: number): Promise<OpenLigaMatch[]> {
  const response = await fetch(`${API_BASE_URL}/getmatchdata/${encodeURIComponent(shortcut)}/${season}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("OpenLigaDB returned an error.");
  const payload: unknown = await response.json();
  return Array.isArray(payload) ? payload as OpenLigaMatch[] : [];
}

async function currentGroupOrder(shortcut: string): Promise<number | null> {
  const cached = currentGroupCache.get(shortcut);
  if (cached && cached.expiresAt > Date.now()) return cached.orderId;
  const response = await fetch(`${API_BASE_URL}/getcurrentgroup/${encodeURIComponent(shortcut)}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return null;
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object") return null;
  const orderId = Number((payload as { groupOrderID?: unknown }).groupOrderID);
  if (!Number.isInteger(orderId) || orderId < 1) return null;
  currentGroupCache.set(shortcut, { expiresAt: Date.now() + 15 * 60 * 1000, orderId });
  return orderId;
}

async function matchesForGroup(shortcut: string, season: number, orderId: number): Promise<OpenLigaMatch[]> {
  const cacheKey = `${shortcut}:${season}:${orderId}`;
  const cached = groupDataCache.get(cacheKey);
  let lastChanged: string | null = null;
  try {
    const response = await fetch(`${API_BASE_URL}/getlastchangedate/${encodeURIComponent(shortcut)}/${season}/${orderId}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (response.ok) {
      const raw = await response.text();
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === "string") lastChanged = parsed;
      } catch {
        lastChanged = raw.trim().replace(/^"|"$/g, "");
      }
    }
  } catch {
    // If the inexpensive change check is temporarily unavailable, use cached data when possible.
  }
  if (cached && (lastChanged == null || cached.lastChanged === lastChanged)) return cached.matches;
  const matches = await matchesForGroupData(shortcut, season, orderId);
  groupDataCache.set(cacheKey, { lastChanged, matches });
  return matches;
}

async function matchesForGroupData(shortcut: string, season: number, orderId: number): Promise<OpenLigaMatch[]> {
  const response = await fetch(`${API_BASE_URL}/getmatchdata/${encodeURIComponent(shortcut)}/${season}/${orderId}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error("OpenLigaDB returned an error.");
  const payload: unknown = await response.json();
  return Array.isArray(payload) ? payload as OpenLigaMatch[] : [];
}

export async function getOpenLigaDbLiveScores(
  targets: MatchScoreTarget[],
  now: Date = new Date(),
): Promise<Map<string, MatchScoreUpdate>> {
  const seasons = [...new Set(targets.map((target) => seasonForDate(target.matchDate)))].sort();
  if (!seasons.length) return new Map();
  const cacheKey = seasons.join(",");
  const cached = liveScoreCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const updates = new Map<string, MatchScoreUpdate>();
    for (const target of targets) {
      const key = `${target.matchDate}|${normalizeTeamName(target.homeTeam)}|${normalizeTeamName(target.awayTeam)}`;
      const score = cached.value.get(key);
      if (score) updates.set(target.id, { tipEntryId: target.id, ...score });
    }
    return updates;
  }

  const includePreviousGroup = targets.some((target) => {
    const kickoffAt = Date.parse(`${target.matchDate}T${target.kickoff}:00+03:00`);
    return Number.isFinite(kickoffAt) && kickoffAt < now.getTime();
  });
  const results = await Promise.all(SUPPORTED_COMPETITIONS.flatMap(({ shortcut }) =>
    seasons.map(async (season) => {
      try {
        if (season !== currentSeason(now)) return [];
        const currentOrder = await currentGroupOrder(shortcut);
        if (currentOrder == null) return [];
        const groupOrders = includePreviousGroup && currentOrder > 1
          ? [currentOrder, currentOrder - 1]
          : [currentOrder];
        const groupResults = await Promise.all(groupOrders.map((orderId) =>
          matchesForGroup(shortcut, season, orderId).catch(() => []),
        ));
        return groupResults.flat();
      } catch {
        return [];
      }
    }),
  ));
  const matches = results.flat();
  const updates = normalizeOpenLigaLiveScores(matches, targets, now);
  const cacheValue = new Map<string, LiveScore>();
  for (const [id, update] of updates) {
    const target = targets.find((item) => item.id === id);
    if (target) {
      cacheValue.set(
        `${target.matchDate}|${normalizeTeamName(target.homeTeam)}|${normalizeTeamName(target.awayTeam)}`,
        {
          status: update.status,
          homeScore: update.homeScore,
          awayScore: update.awayScore,
          source: update.source,
          updatedAt: update.updatedAt,
        },
      );
    }
  }
  liveScoreCache.set(cacheKey, { expiresAt: Date.now() + 55_000, value: cacheValue });
  return updates;
}
