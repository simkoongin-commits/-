export const defaultPracticePlaces = ["부천정", "난지국궁장", "살곶이정"];

export const normalizePlaceName = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ");

export function normalizePracticePlaces(value: unknown, fallback = defaultPracticePlaces): string[] {
  const source = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : fallback;
  return Array.from(new Set(source.map((place) => place.trim()).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, "ko"));
}

export function addPracticePlace(places: string[], input: string) {
  const name = normalizePlaceName(input);
  if (!name || name.length > 100) throw new Error("장소 이름을 1~100자로 입력해주세요.");
  const existing = places.find((place) => normalizePlaceName(place) === name);
  return existing
    ? { place: existing, places }
    : { place: name, places: normalizePracticePlaces([...places, name]) };
}
