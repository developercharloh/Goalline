import assert from "node:assert/strict";
import test from "node:test";
import {
  CORRECT_SCORE_SELECTION,
  HALF_TIME_CORRECT_SCORE_SELECTION,
  formatScoreSelection,
  parseScoreSelection,
} from "../src/lib/match-selections.ts";

test("admins can enter any full-time score, including 4:2", () => {
  assert.equal(formatScoreSelection(CORRECT_SCORE_SELECTION, "4", "2"), "Correct score: 4:2");
});

test("existing hyphenated score picks still load for editing", () => {
  assert.deepEqual(parseScoreSelection("Correct score: 4-2"), {
    selectionChoice: CORRECT_SCORE_SELECTION,
    homeGoals: "4",
    awayGoals: "2",
  });
});

test("half-time scores use the same unrestricted score inputs", () => {
  assert.equal(
    formatScoreSelection(HALF_TIME_CORRECT_SCORE_SELECTION, "3", "1"),
    "Half-time correct score: 3:1",
  );
});

test("score inputs reject blank and out-of-range values", () => {
  assert.equal(formatScoreSelection(CORRECT_SCORE_SELECTION, "", "2"), null);
  assert.equal(formatScoreSelection(CORRECT_SCORE_SELECTION, "100", "2"), null);
});
