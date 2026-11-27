import assert from "node:assert/strict";
import test from "node:test";
import { configureUpcomingFixtures, suggestFixtureSelection } from "../src/lib/football-data.ts";

test("fixture suggestions favor the stronger side and account for home advantage", () => {
  const strongHome = {
    team: { id: 1 },
    playedGames: 5,
    points: 12,
    goalDifference: 8,
    form: "W,W,W,D,W",
  };
  const weakerAway = {
    team: { id: 2 },
    playedGames: 5,
    points: 3,
    goalDifference: -6,
    form: "L,L,D,L,L",
  };
  assert.equal(suggestFixtureSelection(strongHome, weakerAway), "Home win");
  assert.equal(suggestFixtureSelection(weakerAway, strongHome), "Away win");
});

test("fixture suggestions return no pick without usable standings", () => {
  assert.equal(suggestFixtureSelection(undefined, undefined), null);
  assert.equal(suggestFixtureSelection(
    { team: { id: 1 }, playedGames: 0, points: 0, goalDifference: 0 },
    { team: { id: 2 }, playedGames: 3, points: 4, goalDifference: 0 },
  ), null);
});

test("fixture date search includes only matches on the selected Nairobi date", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls: URL[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(input.toString());
    requestedUrls.push(url);
    if (url.pathname.endsWith("/matches")) {
      return new Response(JSON.stringify({
        matches: [
          {
            id: 1001,
            status: "SCHEDULED",
            utcDate: "2026-11-26T21:30:00.000Z",
            competition: { id: 11, name: "Night Fixture Cup" },
            homeTeam: { id: 21, name: "Selected Date Home" },
            awayTeam: { id: 22, name: "Selected Date Away" },
          },
          {
            id: 1002,
            status: "SCHEDULED",
            utcDate: "2026-11-27T21:30:00.000Z",
            competition: { id: 11, name: "Night Fixture Cup" },
            homeTeam: { id: 23, name: "Next Date Home" },
            awayTeam: { id: 24, name: "Next Date Away" },
          },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ standings: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const result = await configureUpcomingFixtures("test-token", {
      mode: "date",
      matchDate: "2026-11-27",
    });

    assert.equal(result.fixtures.length, 1);
    assert.equal(result.fixtures[0].fixtureId, "1001");
    assert.equal(result.fixtures[0].matchDate, "2026-11-27");
    const matchRequest = requestedUrls.find((url) => url.pathname.endsWith("/matches"));
    assert.equal(matchRequest?.searchParams.get("dateFrom"), "2026-11-26");
    assert.equal(matchRequest?.searchParams.get("dateTo"), "2026-11-28");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
