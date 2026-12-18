import { NextRequest, NextResponse } from "next/server";
import { authenticatedMember } from "@/app/lib/firebaseAdmin";
import { currentKoreanTerm, googleMemberId, normalizeClubMember, termIndex, validMemberTerm, type ClubMember } from "@/lib/members";
import { normalizeSignupName } from "@/lib/signupPermissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticatedMember(request.headers.get("authorization"));
    if (!auth || auth.signInProvider !== "google.com") {
      return NextResponse.json({ error: "Google 로그인을 먼저 해주세요." }, { status: 401 });
    }
    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === "string" ? normalizeSignupName(body.name) : "";
    const joinTerm = body.joinTerm;
    const term = currentKoreanTerm();
    if (!name || name.length > 100 || !validMemberTerm(joinTerm) || termIndex(joinTerm) > termIndex(term)) {
      return NextResponse.json({ error: "이름과 입부 학기를 확인해주세요." }, { status: 400 });
    }
    await auth.adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(auth.clubRef);
      const members = (snapshot.data()?.members || []) as ClubMember[];
      if (auth.member || members.some((member) => member.authUid === auth.uid || member.id === googleMemberId(auth.uid))) return;
      const member = normalizeClubMember({ id: googleMemberId(auth.uid), authUid: auth.uid, name, joinTerm }, term);
      transaction.set(auth.clubRef, { members: [...members, member] }, { merge: true });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Google member registration failed", error);
    return NextResponse.json({ error: "회원가입을 완료하지 못했어요. 잠시 후 다시 시도해주세요." }, { status: 500 });
  }
}

// Preserve the legacy member ID and Firebase UID before linking Google.
export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticatedMember(request.headers.get("authorization"));
    if (!auth?.member) return NextResponse.json({ error: "기존 계정으로 로그인해주세요." }, { status: 403 });
    await auth.adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(auth.clubRef);
      const members = (snapshot.data()?.members || []) as ClubMember[];
      const target = members.find((member) => member.id === auth.studentId);
      if (!target || (target.authUid && target.authUid !== auth.uid)) throw new Error("회원 정보를 찾을 수 없어요.");
      transaction.update(auth.clubRef, {
        members: members.map((member) => member.id === target.id ? { ...member, authUid: auth.uid } : member),
      });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Member account binding failed", error);
    return NextResponse.json({ error: "계정을 연결하지 못했어요. 다시 시도해주세요." }, { status: 500 });
  }
}
