export type MemberGrade = "예비신사" | "신사" | "구사";

export type ClubMember = {
  id: string;
  authUid?: string;
  name: string;
  joinTerm: string;
  grade: MemberGrade;
};

export const normalizeMemberName = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ");

export function membersWithIdentity<T extends { name?: string; joinTerm?: string }>(
  members: readonly T[], name: string, joinTerm: string,
): T[] {
  const normalized = normalizeMemberName(name);
  return members.filter((member) =>
    typeof member.name === "string" && normalizeMemberName(member.name) === normalized && member.joinTerm === joinTerm);
}

export function memberIdForAuth(
  members: readonly Pick<ClubMember, "id" | "authUid">[],
  uid: string,
  email?: string | null,
): string | undefined {
  const bound = members.find((member) => member.authUid === uid);
  if (bound) return bound.id;
  const legacyId = email?.match(/^(\d+)@simgunghoe\.local$/)?.[1];
  return legacyId && members.some((member) => member.id === legacyId && !member.authUid) ? legacyId : undefined;
}

// A spring semester starts on March 1, an autumn semester on September 1.
export function currentKoreanTerm(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul", year: "numeric", month: "numeric",
  }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const termYear = month < 3 ? year - 1 : year;
  return `${String(termYear % 100).padStart(2, "0")}-${month >= 3 && month <= 8 ? 1 : 2}`;
}

export const validMemberTerm = (term: unknown): term is string =>
  typeof term === "string" && /^\d{2}-[12]$/.test(term);

export const termIndex = (term: string): number => {
  const safeTerm = validMemberTerm(term) ? term : "00-1";
  const [year, semester] = safeTerm.split("-").map(Number);
  return year * 2 + semester - 1;
};

export const gradeFor = (joinTerm: string, currentTerm: string): MemberGrade => {
  const gap = termIndex(currentTerm) - termIndex(joinTerm);
  return gap <= 0 ? "예비신사" : gap === 1 ? "신사" : "구사";
};

export const normalizeClubMember = (member: Pick<ClubMember, "id" | "name" | "joinTerm" | "authUid">, term = currentKoreanTerm()): ClubMember => ({
  id: member.id,
  ...(member.authUid ? { authUid: member.authUid } : {}),
  name: member.name,
  joinTerm: member.joinTerm,
  grade: gradeFor(member.joinTerm, term),
});
