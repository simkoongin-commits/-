import assert from "node:assert/strict";
import test from "node:test";
import {
  gradeFor,
  currentKoreanTerm,
  normalizeClubMember,
  memberIdForAuth,
  membersWithIdentity,
  validMemberTerm,
} from "../lib/members.ts";

test("member grade follows join term and current term", () => {
  assert.equal(gradeFor("26-2", "26-2"), "예비신사");
  assert.equal(gradeFor("26-1", "26-2"), "신사");
  assert.equal(gradeFor("25-2", "26-2"), "구사");
});

test("name and term identify members, including normalized Korean names", () => {
  const members = [{ id: "a", name: "홍길동", joinTerm: "26-2" }, { id: "b", name: "홍길동", joinTerm: "25-2" }];
  assert.deepEqual(membersWithIdentity(members, "  홍길동  ", "26-2").map((member) => member.id), ["a"]);
  assert.equal(membersWithIdentity(members, "홍길동", "24-2").length, 0);
  assert.equal(membersWithIdentity([...members, { ...members[0], id: "c" }], "홍길동", "26-2").length, 2);
});

test("custom token UID preserves existing member ID and supports new members", () => {
  const members = [{ id: "123", authUid: "legacy-uid" }, { id: "uuid", authUid: "member-uuid" }, { id: "456" }];
  assert.equal(memberIdForAuth(members, "legacy-uid"), "123");
  assert.equal(memberIdForAuth(members, "member-uuid"), "uuid");
  assert.equal(memberIdForAuth(members, "old-uid", "456@simgunghoe.local"), "456");
  assert.equal(memberIdForAuth(members, "other-uid", "123@simgunghoe.local"), undefined);
});

test("Korean semesters switch at midnight in Seoul", () => {
  assert.equal(currentKoreanTerm(new Date("2027-02-28T14:59:59Z")), "26-2");
  assert.equal(currentKoreanTerm(new Date("2027-02-28T15:00:00Z")), "27-1");
  assert.equal(currentKoreanTerm(new Date("2027-08-31T14:59:59Z")), "27-1");
  assert.equal(currentKoreanTerm(new Date("2027-08-31T15:00:00Z")), "27-2");
});

test("legacy member roles are ignored and grades are derived", () => {
  assert.deepEqual(normalizeClubMember({ id: "123", name: "회원", joinTerm: "26-2", role: "관리자", team: "장비팀", position: "장비팀장" }, "27-1"), {
    id: "123", name: "회원", joinTerm: "26-2", grade: "신사",
  });
  assert.equal(validMemberTerm("26-2"), true);
  assert.equal(validMemberTerm("2026-2"), false);
});
