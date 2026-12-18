import { NextRequest, NextResponse } from "next/server";
import { authenticatedMember } from "@/app/lib/firebaseAdmin";
import { currentKoreanTerm, membersWithIdentity, normalizeClubMember, normalizeMemberName, termIndex, validMemberTerm, type ClubMember } from "@/lib/members";
import { normalizeTermSnapshots, normalizeWithdrawals, termOrder, validTerm } from "@/lib/membershipHistory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ studentId: string }> };

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const auth = await authenticatedMember(request.headers.get("authorization"));
    const { studentId } = await context.params;
    if (!auth?.member || auth.studentId !== studentId) {
      return NextResponse.json({ error: "본인 정보만 수정할 수 있어요." }, { status: 403 });
    }
    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === "string" ? normalizeMemberName(body.name) : "";
    const joinTerm = body.joinTerm;
    const term = currentKoreanTerm();
    if (!name || name.length > 100 || !validMemberTerm(joinTerm) || termIndex(joinTerm) > termIndex(term)) {
      return NextResponse.json({ error: "이름과 입부 학기를 확인해주세요." }, { status: 400 });
    }
    const updated = await auth.adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(auth.clubRef);
      const members = (snapshot.data()?.members || []) as ClubMember[];
      const target = members.find((item) => item.id === studentId);
      if (!target) throw new Error("회원 정보를 찾을 수 없어요.");
      if (membersWithIdentity(members, name, joinTerm).some((item) => item.id !== studentId)) return false;
      const member = normalizeClubMember({ id: studentId, authUid: target.authUid || auth.uid, name, joinTerm }, term);
      transaction.update(auth.clubRef, { members: members.map((item) => item.id === studentId ? member : item) });
      return true;
    });
    if (!updated) return NextResponse.json({ error: "같은 이름과 입부 학기의 회원 정보가 이미 있어요." }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Member profile update failed", error);
    return NextResponse.json({ error: "회원 정보를 저장하지 못했어요." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const auth = await authenticatedMember(request.headers.get("authorization"));
    const { studentId } = await context.params;
    if (!auth || auth.studentId !== studentId) {
      return NextResponse.json({ error: "본인 계정만 삭제할 수 있어요." }, { status: 403 });
    }
    const body = await request.json().catch(() => ({}));
    const mode = body.mode === "withdraw" ? "withdraw" : "delete";
    const withdrawnTerm = body.withdrawnTerm;
    const result = await auth.adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(auth.clubRef);
      const data = snapshot.data() || {};
      const members = (data.members || []) as ClubMember[];
      const target = members.find((member) => member.id === studentId);
      if (!target) return { ok: true } as const;
      if (mode === "withdraw" && (typeof withdrawnTerm !== "string" || !validTerm(withdrawnTerm)
        || termOrder(withdrawnTerm) < termOrder(target.joinTerm)
        || termOrder(withdrawnTerm) > termOrder(currentKoreanTerm()))) {
        return { ok: false } as const;
      }
      const historyId = `withdrawn-${crypto.randomUUID()}`;
      const termSnapshots = normalizeTermSnapshots(data.termSnapshots).map((snapshot) => ({
        ...snapshot,
        members: mode === "delete"
          ? snapshot.members.filter((member) => member.id !== studentId)
          : snapshot.members.map((member) => member.id === studentId ? { ...member, id: historyId } : member),
      }));
      const withdrawals = normalizeWithdrawals(data.withdrawals);
      if (mode === "withdraw") withdrawals.push({ name: target.name, joinTerm: target.joinTerm, withdrawnTerm });
      const practices = Array.isArray(data.practices) ? data.practices.map((practice: {
        applicants?: string[]; applicantIds?: string[]; attendeeIds?: string[];
        [key: string]: unknown;
      }) => ({
        ...practice,
        applicants: (practice.applicants || []).filter((name) => name !== target.name),
        applicantIds: (practice.applicantIds || []).filter((id) => id !== studentId),
        attendeeIds: (practice.attendeeIds || []).filter((id) => id !== studentId),
      })) : [];
      transaction.update(auth.clubRef, {
        members: members.filter((member) => member.id !== studentId),
        termSnapshots,
        withdrawals,
        practices,
        ...(data.roomStatus?.openedBy === studentId ? { roomStatus: { isOpen: false } } : {}),
      });
      return { ok: true } as const;
    });
    if (!result.ok) return NextResponse.json({ error: "탈퇴 학기를 확인해주세요." }, { status: 400 });
    await auth.adminAuth.deleteUser(auth.uid).catch((error) => {
      if (error.code !== "auth/user-not-found") throw error;
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Member deletion failed", error);
    return NextResponse.json({ error: "계정을 삭제하지 못했어요. 다시 시도해주세요." }, { status: 500 });
  }
}
