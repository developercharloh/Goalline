import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAdminTipPackagesQueryKey,
  getGetDashboardQueryKey,
  getGetTipsQueryKey,
  useConfigureAdminFixtures,
  useUpdateAdminTipPackage,
  type AdminTipPackage,
  type AdminTipPackageInput,
  type FixtureSuggestion,
} from "@workspace/api-client-react";
import { Check, LoaderCircle, RefreshCw } from "lucide-react";
import { adminErrMsg } from "@/lib/probet";
import {
  CORRECT_SCORE_PACKAGE_ID,
  CORRECT_SCORE_SELECTION,
  formatScoreSelection,
  isScoreSelectionChoice,
  matchSelectionGroups,
  parseScoreSelection,
} from "@/lib/match-selections";

type FixtureDraft = FixtureSuggestion & {
  packageId: string;
  selection: string;
  correctScoreHome: string;
  correctScoreAway: string;
  odds: string;
};

function fixtureKey(fixture: Pick<FixtureSuggestion, "matchDate" | "kickoff" | "homeTeam" | "awayTeam">) {
  return `${fixture.matchDate}|${fixture.kickoff}|${fixture.homeTeam.trim().toLowerCase()}|${fixture.awayTeam.trim().toLowerCase()}`;
}

function isSelectionSupported(selection: string | null): selection is string {
  return !!selection && (
    parseScoreSelection(selection) !== null ||
    matchSelectionGroups.some((group) => group.options.some((option) => option.value === selection))
  );
}

function todayInNairobi(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function AdminFixtureConfigurator({ packages }: { packages: AdminTipPackage[] }) {
  const configure = useConfigureAdminFixtures();
  const updatePackage = useUpdateAdminTipPackage();
  const queryClient = useQueryClient();
  const saveInProgress = useRef(false);
  const [filterMode, setFilterMode] = useState<"lookahead" | "date">("lookahead");
  const [lookaheadDays, setLookaheadDays] = useState(7);
  const [matchDate, setMatchDate] = useState(todayInNairobi);
  const [fixtures, setFixtures] = useState<FixtureDraft[]>([]);
  const [message, setMessage] = useState("");
  const [savingFixtureId, setSavingFixtureId] = useState<string | null>(null);
  const [savedPackageByFixtureId, setSavedPackageByFixtureId] = useState<Record<string, string>>({});
  const defaultPackageId = useMemo(
    () => packages.find((pkg) => pkg.id === "weekly-premium-vip")?.id ?? packages[0]?.id ?? "",
    [packages],
  );
  const existingFixtureKeys = useMemo(
    () => new Set(packages.flatMap((pkg) => pkg.matches.map(fixtureKey))),
    [packages],
  );
  function loadFixtures() {
    setMessage("");
    setSavedPackageByFixtureId({});
    const filter = filterMode === "date"
      ? { mode: "date" as const, matchDate }
      : { mode: "lookahead" as const, lookaheadDays };
    configure.mutate({ data: filter }, {
      onSuccess: (result) => {
        setFixtures(result.fixtures.map((fixture) => ({
          ...fixture,
          packageId: defaultPackageId,
          selection: isSelectionSupported(fixture.suggestedSelection) ? fixture.suggestedSelection : "",
          correctScoreHome: "",
          correctScoreAway: "",
          odds: "",
        })));
        setMessage(result.fixtures.length
          ? filter.mode === "date"
            ? `${result.fixtures.length} upcoming fixtures loaded for ${matchDate}. Review each match and save it individually.`
            : `${result.fixtures.length} upcoming fixtures loaded. Review each match and save it individually.`
          : filter.mode === "date"
            ? `No upcoming fixtures were found for ${matchDate}.`
            : "No upcoming fixtures were found in this date range.");
      },
      onError: (error) => setMessage(adminErrMsg(error)),
    });
  }

  function updateFixture(fixtureId: string, changes: Partial<FixtureDraft>) {
    setFixtures((current) => current.map((fixture) => fixture.fixtureId === fixtureId
      ? { ...fixture, ...changes }
      : fixture));
  }

  async function saveFixture(fixture: FixtureDraft) {
    if (saveInProgress.current) return;
    setMessage("");
    if (existingFixtureKeys.has(fixtureKey(fixture)) || savedPackageByFixtureId[fixture.fixtureId]) {
      setMessage("This match has already been added to a package.");
      return;
    }
    const scoreSelection = formatScoreSelection(fixture.selection, fixture.correctScoreHome, fixture.correctScoreAway);
    const selection = scoreSelection ?? fixture.selection;
    if (!fixture.packageId || !selection || (isScoreSelectionChoice(fixture.selection) && !scoreSelection) || !Number.isFinite(Number(fixture.odds)) ||
      Number(fixture.odds) < 1.01 || Number(fixture.odds) > 100_000) {
      setMessage("Choose a package and prediction, enter both correct-score values if needed, and enter valid odds.");
      return;
    }

    const pkg = packages.find((item) => item.id === fixture.packageId);
    if (!pkg) {
      setMessage("The selected VIP package could not be found. Reload and try again.");
      return;
    }
    if (pkg.id === CORRECT_SCORE_PACKAGE_ID && !/^Correct score: \d{1,2}:\d{1,2}$/.test(selection)) {
      setMessage("Monthly Correct Score accepts full-time correct-score picks only.");
      return;
    }

    saveInProgress.current = true;
    setSavingFixtureId(fixture.fixtureId);
    try {
      const matches = [
        ...pkg.matches.map((match) => ({
          id: match.id,
          matchDate: match.matchDate,
          kickoff: match.kickoff,
          homeTeam: match.homeTeam,
          awayTeam: match.awayTeam,
          selection: match.selection,
          odds: match.odds,
        })),
        {
          matchDate: fixture.matchDate,
          kickoff: fixture.kickoff,
          homeTeam: fixture.homeTeam,
          awayTeam: fixture.awayTeam,
          selection,
          odds: Number(fixture.odds),
        },
      ];
      const input: AdminTipPackageInput = {
        totalOdds: pkg.totalOdds,
        stakeLevel: pkg.stakeLevel,
        matches,
      };
      await updatePackage.mutateAsync({ id: pkg.id, data: input });
      setSavedPackageByFixtureId((current) => ({ ...current, [fixture.fixtureId]: pkg.title }));
      setMessage(`${fixture.homeTeam} vs ${fixture.awayTeam} saved to ${pkg.title}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetAdminTipPackagesQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetTipsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
      ]);
    } catch (error) {
      setMessage(adminErrMsg(error));
    } finally {
      saveInProgress.current = false;
      setSavingFixtureId(null);
    }
  }

  return (
    <section className="glass mb-5 rounded-3xl p-5 md:p-6" data-testid="admin-fixture-configurator">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-extrabold">Configure upcoming fixtures</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Load fixtures, review each prediction and odds, then save every match individually to the package you choose.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="grid gap-1 text-xs font-semibold">
            Filter fixtures by
            <select
              value={filterMode}
              onChange={(event) => setFilterMode(event.target.value as "lookahead" | "date")}
              className="rounded-lg border border-border bg-background/70 px-3 py-2.5 text-sm"
              data-testid="select-fixture-filter-mode"
            >
              <option value="lookahead">Look-ahead period</option>
              <option value="date">Specific date</option>
            </select>
          </label>
          {filterMode === "date" ? (
            <label className="grid gap-1 text-xs font-semibold">
              Match date
              <input
                type="date"
                value={matchDate}
                min={todayInNairobi()}
                onChange={(event) => setMatchDate(event.target.value)}
                className="rounded-lg border border-border bg-background/70 px-3 py-2.5 text-sm"
                data-testid="input-fixture-match-date"
              />
            </label>
          ) : (
            <label className="grid gap-1 text-xs font-semibold">
              Look ahead
              <select
                value={lookaheadDays}
                onChange={(event) => setLookaheadDays(Number(event.target.value))}
                className="rounded-lg border border-border bg-background/70 px-3 py-2.5 text-sm"
                data-testid="select-fixture-lookahead"
              >
                {[3, 7, 14].map((days) => <option key={days} value={days}>{days} days</option>)}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={loadFixtures}
            disabled={configure.isPending || !packages.length || (filterMode === "date" && !matchDate)}
            className="btn-blue flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold disabled:opacity-60"
            data-testid="button-configure-fixtures"
          >
            {configure.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {configure.isPending ? "Loading fixtures…" : "Configure"}
          </button>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Suggestions are estimates from current league position and recent form, not guarantees. Review every prediction and price before publishing.
      </p>
      <p className="mt-3 text-xs text-muted-foreground">
        Choose a specific date to show only that day’s fixtures, or keep the look-ahead period for a wider range.
      </p>
      <p className="mt-3 text-xs text-muted-foreground">
        OpenLigaDB supplies fixtures and recent results for supported leagues without a token. Optional Football-Data.org can add wider coverage and standings-based suggestions.
      </p>
      {message && (
        <p
          className={`mt-4 rounded-xl border p-3 text-sm ${
            message.includes("saved") || message.includes("loaded") || message.includes("found")
              ? "border-win/30 bg-win/10 text-win"
              : "border-loss/30 bg-loss/10 text-loss"
          }`}
          role="status"
          data-testid="fixture-config-status"
        >
          {message}
        </p>
      )}
      {configure.data?.sourceNote && (
        <p className="mt-3 rounded-xl border border-border bg-background/35 p-3 text-xs text-muted-foreground" data-testid="fixture-source-note">
          {configure.data.sourceNote}
        </p>
      )}
      {configure.data?.unavailableCompetitions.length ? (
        <p className="mt-3 rounded-xl border border-gold/30 bg-gold/5 p-3 text-xs text-muted-foreground" data-testid="fixture-unavailable-competitions">
          Current table data was unavailable for: {configure.data.unavailableCompetitions.join(", ")}. Those fixtures still have their date and teams, but need a prediction selected manually.
        </p>
      ) : null}
      {fixtures.length > 0 && (
        <>
          <p className="mt-5 text-sm font-bold">Save matches one at a time</p>
          <div className="mt-4 grid gap-3">
            {fixtures.map((fixture) => {
              const savedPackage = packages.find((pkg) => pkg.matches.some((match) => fixtureKey(match) === fixtureKey(fixture)));
              const alreadyAdded = existingFixtureKeys.has(fixtureKey(fixture)) || !!savedPackageByFixtureId[fixture.fixtureId];
              const savedPackageTitle = savedPackageByFixtureId[fixture.fixtureId] ?? savedPackage?.title;
              const isSaving = savingFixtureId === fixture.fixtureId;
              const selectionGroups = fixture.packageId === CORRECT_SCORE_PACKAGE_ID
                ? matchSelectionGroups.filter((group) => group.label === "Correct score")
                : matchSelectionGroups;
              return (
                <fieldset
                  key={fixture.fixtureId}
                  className={`grid gap-3 rounded-2xl border p-4 ${alreadyAdded ? "border-win/30 bg-win/5" : "border-border bg-background/30"}`}
                  data-testid={`configured-fixture-${fixture.fixtureId}`}
                >
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-muted-foreground">{fixture.competition} · {fixture.matchDate} · {fixture.kickoff} EAT</p>
                      <p className="mt-1 font-bold">{fixture.homeTeam} <span className="text-muted-foreground">vs</span> {fixture.awayTeam}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{fixture.rationale}</p>
                    </div>
                    {alreadyAdded && (
                      <span className="shrink-0 inline-flex items-center gap-1 text-xs font-bold text-win">
                        <Check className="h-4 w-4" />Saved{savedPackageTitle ? ` to ${savedPackageTitle}` : ""}
                      </span>
                    )}
                  </div>
                  {!alreadyAdded && (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="grid gap-1 text-xs font-semibold">
                        VIP package
                        <select
                          value={fixture.packageId}
                          onChange={(event) => {
                            const packageId = event.target.value;
                            updateFixture(fixture.fixtureId, {
                              packageId,
                              selection: packageId === CORRECT_SCORE_PACKAGE_ID
                                ? CORRECT_SCORE_SELECTION
                                : isScoreSelectionChoice(fixture.selection) ? "" : fixture.selection,
                              correctScoreHome: "",
                              correctScoreAway: "",
                            });
                          }}
                          className="rounded-lg border border-border bg-background/70 px-3 py-2.5 text-sm"
                          data-testid={`select-configured-package-${fixture.fixtureId}`}
                        >
                          {packages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.title} · {pkg.durationDays} days</option>)}
                        </select>
                      </label>
                      <label className="grid gap-1 text-xs font-semibold">
                        Prediction selection
                        <select
                          value={fixture.selection}
                          onChange={(event) => updateFixture(fixture.fixtureId, { selection: event.target.value })}
                          className="rounded-lg border border-border bg-background/70 px-3 py-2.5 text-sm"
                          data-testid={`select-configured-selection-${fixture.fixtureId}`}
                        >
                          <option value="">Choose a selection</option>
                          {selectionGroups.map((group) => (
                            <optgroup key={group.label} label={group.label}>
                              {group.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </optgroup>
                          ))}
                        </select>
                      </label>
                      {isScoreSelectionChoice(fixture.selection) && (
                        <div className="grid gap-3 sm:col-span-3 sm:grid-cols-2">
                          <label className="grid gap-1 text-xs font-semibold">
                            Home goals
                            <input
                              type="number"
                              inputMode="numeric"
                              min="0"
                              max="99"
                              step="1"
                              value={fixture.correctScoreHome}
                              onChange={(event) => updateFixture(fixture.fixtureId, { correctScoreHome: event.target.value })}
                              placeholder="0 to 99"
                              className="rounded-lg border border-border bg-background/70 px-3 py-2.5 text-sm"
                              data-testid={`input-configured-score-home-${fixture.fixtureId}`}
                            />
                          </label>
                          <label className="grid gap-1 text-xs font-semibold">
                            Away goals
                            <input
                              type="number"
                              inputMode="numeric"
                              min="0"
                              max="99"
                              step="1"
                              value={fixture.correctScoreAway}
                              onChange={(event) => updateFixture(fixture.fixtureId, { correctScoreAway: event.target.value })}
                              placeholder="0 to 99"
                              className="rounded-lg border border-border bg-background/70 px-3 py-2.5 text-sm"
                              data-testid={`input-configured-score-away-${fixture.fixtureId}`}
                            />
                          </label>
                        </div>
                      )}
                      <label className="grid gap-1 text-xs font-semibold">
                        Odds (check before saving)
                        <input
                          type="number"
                          min="1.01"
                          max="100000"
                          step="0.01"
                          value={fixture.odds}
                          onChange={(event) => updateFixture(fixture.fixtureId, { odds: event.target.value })}
                          placeholder="Enter verified odds"
                          className="rounded-lg border border-border bg-background/70 px-3 py-2.5 text-sm"
                          data-testid={`input-configured-odds-${fixture.fixtureId}`}
                        />
                      </label>
                      <div className="sm:col-span-3">
                        <button
                          type="button"
                          onClick={() => void saveFixture(fixture)}
                          disabled={!!savingFixtureId}
                          className="btn-gold flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-extrabold disabled:opacity-60"
                          data-testid={`button-save-configured-fixture-${fixture.fixtureId}`}
                        >
                          {isSaving && <LoaderCircle className="h-4 w-4 animate-spin" />}
                          {isSaving ? "Saving match…" : `Save to ${packages.find((pkg) => pkg.id === fixture.packageId)?.title ?? "package"}`}
                        </button>
                      </div>
                    </div>
                  )}
                </fieldset>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Each save adds only that match. Review package total odds separately in the package editor.</p>
        </>
      )}
    </section>
  );
}
