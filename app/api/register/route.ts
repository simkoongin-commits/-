import { NextRequest, NextResponse } from "next/server";
import { getAdminServices } from "@/app/lib/firebaseAdmin";
import { currentKoreanTerm, membersWithIdentity, normalizeClubMember, normalizeMemberName, termIndex, validMemberTerm, type ClubMember } from "@/lib/members";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === "string" ? normalizeMemberName(body.name) : "";
    const joinTerm = typeof body.joinTerm === "string" ? body.joinTerm.trim() : "";
    const mode = body.mode;
    const term = currentKoreanTerm();
    if (!name || name.length > 100 || !validMemberTerm(joinTerm) || termIndex(joinTerm) > termIndex(term)
      || (mode !== "login" && mode !== "signup")) {
      return NextResponse.json({ error: "이름과 입부 학기를 확인해주세요." }, { status: 400 });
    }
    const { adminAuth, adminDb } = await getAdminServices();
    const clubRef = adminDb.collection("clubs").doc("simgunghoe");
    const newId = crypto.randomUUID();
    const result = await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      const members = (snapshot.data()?.members || []) as ClubMember[];
      const matches = membersWithIdentity(members, name, joinTerm);
      if (matches.length > 1) {
        return { error: "같은 이름과 입부 학기의 회원이 여러 명 있어요. 기존 기록을 보호하기 위해 로그인할 수 없어요.", status: 409 } as const;
      }
      const existing = matches[0];
      if (mode === "signup" && existing) return { error: "이미 가입한 회원이에요. 로그인해주세요.", status: 409 } as const;
      if (mode === "login" && !existing) return { error: "일치하는 회원이 없어요. 이름과 입부 학기를 확인하거나 가입해주세요.", status: 404 } as const;

      const memberId = existing?.id || newId;
      let uid = existing?.authUid;
      if (!uid && existing && /^\d+$/.test(existing.id)) {
        // Legacy Auth accounts used a synthetic address. Preserve their UID and records.
        try {
          uid = (await adminAuth.getUserByEmail(`${existing.id}@simgunghoe.local`)).uid;
        } catch (error) {
          if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
        }
      }
      uid ||= `member-${memberId}`;
      const member = normalizeClubMember({ id: memberId, authUid: uid, name, joinTerm }, term);
      if (!existing || existing.authUid !== uid) {
        transaction.set(clubRef, {
          members: existing ? members.map((item) => item.id === existing.id ? member : item) : [...members, member],
        }, { merge: true });
      }
      return { uid } as const;
    });
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    // A custom token creates a Firebase session for the chosen member, without a password.
    const token = await adminAuth.createCustomToken(result.uid);
    return NextResponse.json({ token }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Name and term login failed", error);
    return NextResponse.json({ error: "로그인 또는 가입을 완료하지 못했어요. 잠시 후 다시 시도해주세요." }, { status: 500 });
  }
}
