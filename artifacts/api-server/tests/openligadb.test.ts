import assert from "node:assert/strict";
import test from "node:test";
import { normalizeOpenLigaLiveScores, normalizeOpenLigaMatches } from "../src/lib/openligadb.ts";

test("OpenLigaDB fixtures are filtered by the selected window and converted to Nairobi time", () => {
  const now = new Date("2026-11-27T12:00:00.000Z");
  const fixtures = normalizeOpenLigaMatches("bl1", [
    {
      matchID: 123,
      matchDateTimeUTC: "2026-11-27T19:30:00.000Z",
      matchIsFinished: false,
      leagueName: "1. Bundesliga",
      team1: { teamName: "Home FC" },
      team2: { teamName: "Away FC" },
    },
    {
      matchID: 124,
      matchDateTimeUTC: "2026-11-27T18:00:00.000Z",
      matchIsFinished: true,
      team1: { teamName: "Finished Home" },
      team2: { teamName: "Finished Away" },
    },
    {
      matchID: 125,
      matchDateTimeUTC: "2026-12-02T18:00:00.000Z",
      matchIsFinished: false,
      team1: { teamName: "Too Far Home" },
      team2: { teamName: "Too Far Away" },
    },
  ], 3, now);

  assert.equal(fixtures.length, 1);
  assert.deepEqual(fixtures[0], {
    fixtureId: "openligadb:bl1:123",
    competition: "1. Bundesliga",
    matchDate: "2026-11-27",
    kickoff: "22:30",
    homeTeam: "Home FC",
    awayTeam: "Away FC",
    suggestedSelection: null,
    rationale: "There are not enough recent completed results to make a reliable statistical suggestion. Choose a prediction and verify odds manually.",
  });
});

test("OpenLigaDB exact-date filtering uses Nairobi calendar dates", () => {
  const now = new Date("2026-11-26T18:00:00.000Z");
  const fixtures = normalizeOpenLigaMatches("bl1", [
    {
      matchID: 201,
      matchDateTimeUTC: "2026-11-26T21:30:00.000Z",
      matchIsFinished: false,
      team1: { teamName: "Selected Day Home" },
      team2: { teamName: "Selected Day Away" },
    },
    {
      matchID: 202,
      matchDateTimeUTC: "2026-11-26T20:30:00.000Z",
      matchIsFinished: false,
      team1: { teamName: "Previous Day Home" },
      team2: { teamName: "Previous Day Away" },
    },
    {
      matchID: 203,
      matchDateTimeUTC: "2026-11-27T21:30:00.000Z",
      matchIsFinished: false,
      team1: { teamName: "Next Day Home" },
      team2: { teamName: "Next Day Away" },
    },
  ], { mode: "date", matchDate: "2026-11-27" }, now);

  assert.equal(fixtures.length, 1);
  assert.equal(fixtures[0].fixtureId, "openligadb:bl1:201");
  assert.equal(fixtures[0].matchDate, "2026-11-27");
  assert.equal(fixtures[0].kickoff, "00:30");
});

test("OpenLigaDB malformed fixtures are skipped safely", () => {
  const fixtures = normalizeOpenLigaMatches("bl1", [{
    matchID: 1,
    matchDateTimeUTC: "not-a-date",
    team1: { teamName: "Home FC" },
    team2: { teamName: "Away FC" },
  }], 3, new Date("2026-11-27T12:00:00.000Z"));

  assert.deepEqual(fixtures, []);
});

test("OpenLigaDB suggests one primary pick from recent completed results", () => {
  const now = new Date("2026-11-27T12:00:00.000Z");
  const matches = [
    ...[1, 2, 3, 4, 5, 6].map((day) => ({
      matchID: day,
      matchDateTimeUTC: `2026-11-${String(20 - day).padStart(2, "0")}T18:00:00.000Z`,
      matchIsFinished: true,
      team1: { teamName: "Home FC" },
      team2: { teamName: `Other ${day}` },
      matchResults: [{ resultTypeKind: "After90Minutes", pointsTeam1: 3, pointsTeam2: 0 }],
    })),
    ...[1, 2, 3, 4, 5, 6].map((day) => ({
      matchID: day + 10,
      matchDateTimeUTC: `2026-11-${String(20 - day).padStart(2, "0")}T19:00:00.000Z`,
      matchIsFinished: true,
      team1: { teamName: `Opponent ${day}` },
      team2: { teamName: "Away FC" },
      matchResults: [{ resultTypeKind: "After90Minutes", pointsTeam1: 2, pointsTeam2: 0 }],
    })),
    {
      matchID: 30,
      matchDateTimeUTC: "2026-11-27T20:00:00.000Z",
      matchIsFinished: false,
      team1: { teamName: "Home FC" },
      team2: { teamName: "Away FC" },
    },
  ];

  const [fixture] = normalizeOpenLigaMatches("bl1", matches, 3, now);
  assert.ok(fixture.suggestedSelection);
  assert.match(fixture.rationale, /last 6 completed matches/);
  assert.match(fixture.rationale, /Estimated likelihood/);
});

test("OpenLigaDB scores match fixtures by local date and show current or final score", () => {
  const targets = [{
    id: "saved-match",
    matchDate: "2026-11-27",
    kickoff: "22:30",
    homeTeam: "FC Bayern",
    awayTeam: "VfB Stuttgart",
  }];
  const live = normalizeOpenLigaLiveScores([{
    matchID: 1,
    matchDateTimeUTC: "2026-11-27T19:30:00.000Z",
    matchIsFinished: false,
    lastUpdateDateTime: "2026-11-27T20:45:00.000Z",
    team1: { teamName: "FC Bayern" },
    team2: { teamName: "VfB Stuttgart" },
    goals: [{ scoreTeam1: 2, scoreTeam2: 1, matchMinute: 65 }],
  }], targets, new Date("2026-11-27T21:00:00.000Z"));

  assert.deepEqual(live.get("saved-match"), {
    tipEntryId: "saved-match",
    status: "live",
    homeScore: 2,
    awayScore: 1,
    source: "OpenLigaDB",
    updatedAt: "2026-11-27T20:45:00.000Z",
  });

  const finished = normalizeOpenLigaLiveScores([{
    matchID: 2,
    matchDateTimeUTC: "2026-11-27T19:30:00.000Z",
    matchIsFinished: true,
    team1: { teamName: "FC Bayern" },
    team2: { teamName: "VfB Stuttgart" },
    matchResults: [{ resultTypeKind: "After90Minutes", pointsTeam1: 3, pointsTeam2: 2 }],
  }], targets, new Date("2026-11-27T21:00:00.000Z"));
  assert.equal(finished.get("saved-match")?.status, "finished");
  assert.equal(finished.get("saved-match")?.homeScore, 3);
  assert.equal(finished.get("saved-match")?.awayScore, 2);
});
