import assert from "node:assert/strict";
import test from "node:test";
import {
  gradeFor,
  currentKoreanTerm,
  normalizeClubMember,
  memberIdForIdentity,
  validMemberTerm,
} from "../lib/members.ts";

test("member grade follows join term and current term", () => {
  assert.equal(gradeFor("26-2", "26-2"), "예비신사");
  assert.equal(gradeFor("26-1", "26-2"), "신사");
  assert.equal(gradeFor("25-2", "26-2"), "구사");
});

test("Google accounts are identified by Firebase UID and linked legacy accounts retain their IDs", () => {
  const members = [
    { id: "123", authUid: "linked-uid" },
    { id: "456" },
    { id: "google-new-uid", authUid: "new-uid" },
  ];
  assert.equal(memberIdForIdentity(members, "linked-uid", "user@gmail.com"), "123");
  assert.equal(memberIdForIdentity(members, "new-uid", "new@gmail.com"), "google-new-uid");
  assert.equal(memberIdForIdentity(members, "old-uid", "456@simgunghoe.local"), "456");
  assert.equal(memberIdForIdentity(members, "other-uid", "123@simgunghoe.local"), "google-other-uid");
  assert.equal(memberIdForIdentity(members, "another-uid", "456@gmail.com"), "google-another-uid");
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
