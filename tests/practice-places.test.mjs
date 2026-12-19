import assert from "node:assert/strict";
import test from "node:test";
import { addPracticePlace, defaultPracticePlaces, normalizePracticePlaces } from "../lib/practicePlaces.ts";

test("adding a place preserves the existing shared list and selects the normalized name", () => {
  const result = addPracticePlace(defaultPracticePlaces, "  새   활터  ");
  assert.equal(result.place, "새 활터");
  assert.equal(result.places.length, defaultPracticePlaces.length + 1);
  assert.ok(defaultPracticePlaces.every((place) => result.places.includes(place)));
});

test("duplicate places reuse the existing option without adding another", () => {
  const places = ["난지국궁장", "새 활터"];
  assert.deepEqual(addPracticePlace(places, " 새  활터 "), { place: "새 활터", places });
});

test("missing legacy lists keep defaults and invalid input is rejected", () => {
  assert.deepEqual(normalizePracticePlaces(undefined), [...defaultPracticePlaces].sort((a, b) => a.localeCompare(b, "ko")));
  assert.throws(() => addPracticePlace([], "   "));
  assert.throws(() => addPracticePlace([], "가".repeat(101)));
});
