"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import {
  browserLocalPersistence,
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  doc,
  onSnapshot,
  runTransaction,
  setDoc,
  deleteField,
} from "firebase/firestore";
import dynamic from "next/dynamic";
import { auth, db } from "@/lib/firebase";
import type { EquipmentDraft } from "@/app/components/EquipmentManagement";
import { defaultPracticePlaces } from "@/lib/practicePlaces";
import {
  assignBowIndexes,
  bowGroupKey,
  canRentEquipment,
  equipmentName,
  makeEquipmentId,
  releaseEquipment,
  restoreEquipmentCondition,
  validateArrowDeletion,
  type Equipment,
  type EquipmentRental,
  type RentalNote,
} from "@/lib/equipment";
import {
  calendarArchive,
  type ArchivedPractice,
} from "@/lib/practiceStats";
import { nextTerm, termOrder, validTerm } from "@/lib/membershipHistory";
import { memberDisplayLabel } from "@/lib/memberDisplay";
import { currentKoreanTerm, gradeFor, memberIdForIdentity, normalizeClubMember, type ClubMember } from "@/lib/members";

const EquipmentManagement = dynamic(() => import("@/app/components/EquipmentManagement"));
const HeartFive = dynamic(() => import("@/app/components/HeartFive"));

type Member = ClubMember;
type Practice = {
  id: number;
  type: "regular" | "general" | "competition";
  title: string;
  round?: number;
  date: string;
  start: string;
  end: string;
  place: string;
  leader?: string;
  deadline: string;
  capacity: number;
  mandatory?: boolean;
  applicants: string[];
  note?: string;
  timeNote?: string;
  updated?: string[];
  timetable?: string;
  createdBy?: string;
  applicantIds?: string[];
  attendeeIds?: string[];
  attendanceTracking?: boolean;
};
type MemberView =
  | "cards"
  | "members"
  | "hall"
  | "equipment"
  | "statistics"
  | "heartFive";
type AppNavigationState = {
  simkoong: true;
  view: MemberView;
};
type RoomStatus = { isOpen: boolean; openedBy?: string; openedByName?: string };
type HallRank = "초1중" | "초2중" | "초3중" | "초4중" | "초몰기" | "단";
type HallOfFame = Record<HallRank, string[]>;
type StoredHallOfFame = Partial<HallOfFame> & { "초5중"?: string[] };
const hallRanks: HallRank[] = ["초1중", "초2중", "초3중", "초4중", "초몰기", "단"];
const emptyHall = (): HallOfFame => ({ "초1중": [], "초2중": [], "초3중": [], "초4중": [], "초몰기": [], "단": [] });
const normalizeHall = (stored?: StoredHallOfFame): HallOfFame => {
  const normalized = emptyHall();
  const seen = new Set<string>();
  [...hallRanks].reverse().forEach((rank) => {
    const ids = rank === "초몰기" ? stored?.[rank] || stored?.["초5중"] || [] : stored?.[rank] || [];
    normalized[rank] = ids.filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  });
  return normalized;
};
const preparePractices = (value: unknown): Practice[] => {
  const practices = Array.isArray(value) ? value as Practice[] : seedPractices;
  const now = Date.now();
  return practices.map((practice) => {
    if (practice.attendanceTracking !== undefined) return practice;
    const cleanupAt = new Date(`${practice.date}T${practice.end || "23:59"}`).getTime() + 24 * 60 * 60 * 1000;
    return cleanupAt > now ? { ...practice, attendanceTracking: true, attendeeIds: practice.attendeeIds || [] } : practice;
  });
};
const initialMembers: Member[] = [
  {
    id: "20231234",
    name: "변수인",
    joinTerm: "23-1",
    grade: "구사",
  },
  {
    id: "20261234",
    name: "조성현",
    joinTerm: "26-2",
    grade: "예비신사",
  },
  {
    id: "20251234",
    name: "한예희",
    joinTerm: "26-1",
    grade: "신사",
  },
  {
    id: "20241234",
    name: "신상학",
    joinTerm: "25-2",
    grade: "구사",
  },
  {
    id: "20239999",
    name: "Lotte",
    joinTerm: "25-1",
    grade: "구사",
  },
];
const seedPractices: Practice[] = [
  {
    id: 1,
    type: "regular",
    title: "정규습사 1회차",
    round: 1,
    date: "2026-09-12",
    start: "09:00",
    end: "11:00",
    place: "부천정",
    leader: "변수인",
    deadline: "2026-09-11T23:59",
    capacity: 12,
    mandatory: true,
    timetable: "09:00 동아리방에서 출발\n10:00 부천정 도착\n11:00 마무리",
    applicants: ["조성현", "한예희", "신상학"],
    note: "함께 가고싶은 신구사분들은 댓글로 이름 적어주세요!",
  },
  {
    id: 2,
    type: "general",
    title: "난지 습사",
    date: "2026-09-27",
    start: "14:00",
    end: "16:30",
    place: "난지국궁장",
    deadline: "2026-09-20T23:59",
    capacity: 10,
    applicants: ["조성현", "한예희", "신상학", "Lotte"],
    note: "예비신사 교육이 같이 이루어집니다!!",
    timeNote: "시간 바뀔 수 있음",
    updated: ["장소: 난자국궁장 → 난지국궁장"],
  },
  {
    id: 3,
    type: "general",
    title: "야간 자유습사",
    date: "2026-09-09",
    start: "18:30",
    end: "20:30",
    place: "살곶이정",
    deadline: "2026-09-08T22:00",
    capacity: 8,
    applicants: ["변수인", "한예희"],
    note: "개인 활과 장비를 챙겨주세요.",
  },
];
const normalizePracticePlaces = (value: unknown, practices: Practice[] = []) => {
  const source = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [...defaultPracticePlaces, ...practices.map((practice) => practice.place)];
  return Array.from(new Set(source.map((place) => place.trim()).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, "ko"));
};

const koDate = (date: string) => {
  const d = new Date(`${date}T12:00:00`);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${"일월화수목금토"[d.getDay()]})`;
};
const shortDate = (date: string) => {
  const d = new Date(`${date}T12:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()} (${"일월화수목금토"[d.getDay()]})`;
};
const deadlineText = (value: string, regular: boolean) => {
  const d = new Date(value);
  const base = `${d.getMonth() + 1}월 ${d.getDate()}일(${"일월화수목금토"[d.getDay()]})`;
  return regular
    ? `${base} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} 전까지 작성해주세요!`
    : `${base} 까지 작성해주세요!`;
};
const deadlineCardText = (value: string) => {
  const d = new Date(value);
  return `${d.getMonth() + 1}월 ${d.getDate()}일(${"일월화수목금토"[d.getDay()]}) ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const defaultCopyFormats = {
  reminder: "{date} {time} {place}에서 습사 예정입니다!",
  added: "{name} {date} 습사 참여합니다!",
  announcementRegular:
    "{title}\n\n일시: {date} {start}-{end}\n\n장소: {place}\n인솔: {leader}\n\n마감일: {deadline}\n\n{timetable}\n\n{note}",
  announcementGeneral:
    "{title}\n\n일시: {date} {start}~{end}\n장소: {place}\n\n{applicants}\n\n마감일: {deadline}\n\n{note}",
  announcementCompetition:
    "{title}\n\n일시: {date} {start}~{end}\n장소: {place}\n\n{applicants}\n\n마감일: {deadline}\n\n{note}",
};
type CopyFormats = typeof defaultCopyFormats;
function announcement(p: Practice, formats: CopyFormats) {
  const names = [...p.applicants, ""]
    .map((n, i) => `${i + 1}. ${n}`)
    .join("\n");
  const template =
    p.type === "regular"
      ? formats.announcementRegular
      : p.type === "competition"
        ? formats.announcementCompetition
        : formats.announcementGeneral;
  const values: Record<string, string> = {
    title: p.type === "regular" ? `{정규습사 ${p.round}회차}` : `{${p.title}}`,
    date: p.type === "regular" ? koDate(p.date) : shortDate(p.date),
    start: p.start,
    end: p.end,
    place: p.place,
    leader: p.leader || "미정",
    deadline: deadlineText(p.deadline, p.type === "regular"),
    timetable: p.timetable || `${p.start} ${p.place} 습사\n${p.end} 마무리`,
    applicants: names,
    note: p.note || "",
  };
  return Object.entries(values).reduce(
    (text, [key, value]) => text.split(`{${key}}`).join(value),
    template,
  );
}

function LoginScreen({ error }: { error?: string }) {
  const [legacy, setLegacy] = useState(false);
  const [studentId, setStudentId] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  async function login(event: React.FormEvent, useLegacy: boolean) {
    event.preventDefault();
    setSubmitting(true);
    setMessage("");
    try {
      await setPersistence(auth, browserLocalPersistence);
      if (useLegacy) {
        await signInWithEmailAndPassword(auth, `${studentId.trim()}@simgunghoe.local`, password);
      } else {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        await signInWithPopup(auth, provider);
      }
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
      setMessage(useLegacy ? "기존 학번 또는 비밀번호를 다시 확인해주세요." :
        code === "auth/popup-blocked" ? "팝업을 허용한 뒤 다시 시도해주세요." :
        "Google 로그인에 실패했어요. 잠시 후 다시 시도해주세요.");
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <main className="login-screen">
      <section className="login-card">
        <span className="brandmark"><img src="/hanyang-mark.png" alt="한양대학교 마크" /></span>
        <p className="eyebrow">한양대학교 국궁동아리</p>
        <h1>심궁회<br /><em>회원 전용</em></h1>
        <p>Google 계정으로 간편하게 시작하세요.</p>
        <p className="login-search-copy">심궁앱(심쿵앱)은 한양대학교 국궁동아리 심궁회의 회원 전용 웹앱입니다.</p>
        <form onSubmit={(event) => void login(event, false)}>
          <button className="primary" disabled={submitting}>Google로 시작하기</button>
        </form>
        <button className="text-button" onClick={() => setLegacy(!legacy)} disabled={submitting}>기존 계정으로 로그인</button>
        {legacy && <form onSubmit={(event) => void login(event, true)}>
          <label>기존 학번<input value={studentId} onChange={(event) => setStudentId(event.target.value.replace(/\D/g, ""))} inputMode="numeric" required /></label>
          <label>기존 비밀번호<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
          <button className="primary" disabled={submitting}>기존 계정 로그인</button>
        </form>}
        {(message || error) && <small className="login-error" role="alert">{message || error}</small>}
      </section>
    </main>
  );
}

function GoogleRegistration({ user, onRegister }: {
  user: User;
  onRegister: (name: string, joinTerm: string) => Promise<void>;
}) {
  const [name, setName] = useState(user.displayName || "");
  const [joinTerm, setJoinTerm] = useState(currentKoreanTerm);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  return (
    <main className="login-screen">
      <section className="login-card">
        <span className="brandmark"><img src="/hanyang-mark.png" alt="한양대학교 마크" /></span>
        <h1>회원가입</h1>
        <p>이름과 입부 학기를 입력해주세요.</p>
        <p className="login-search-copy">기존 회원은 기존 계정으로 로그인한 후 내 프로필에서 Google 계정을 연결하면 이전 기록을 이어서 사용할 수 있어요.</p>
        <form onSubmit={async (event) => {
          event.preventDefault();
          setMessage("");
          setSubmitting(true);
          try { await onRegister(name, joinTerm); }
          catch (error) { setMessage(error instanceof Error ? error.message : "가입하지 못했어요."); }
          finally { setSubmitting(false); }
        }}>
          <label>이름<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
          <label>입부 학기<input value={joinTerm} onChange={(event) => setJoinTerm(event.target.value)} pattern="[0-9]{2}-[12]" placeholder="예: 26-2" required /></label>
          {message && <small className="login-error" role="alert">{message}</small>}
          <button className="primary" disabled={submitting}>{submitting ? "가입 중…" : "가입하기"}</button>
          <button type="button" className="text-button" disabled={submitting} onClick={() => void signOut(auth)}>다른 계정으로 로그인</button>
        </form>
      </section>
    </main>
  );
}

export default function Home() {
  const [practices, setPractices] = useState<Practice[]>(seedPractices);
  const [view, setView] = useState<MemberView>("heartFive");
  const [sort, setSort] = useState<"asc" | "desc">("asc");
  const [filter, setFilter] = useState<
    "all" | "regular" | "general" | "competition"
  >("all");
  const [toast, setToast] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Practice | null>(null);
  const [participantPracticeId, setParticipantPracticeId] = useState<number | null>(null);
  const [cancelTarget, setCancelTarget] = useState<number | null>(null);
  const [participationPendingId, setParticipationPendingId] = useState<number | null>(null);
  const [deletingPracticeIds, setDeletingPracticeIds] = useState<number[]>([]);
  const [cardMenu, setCardMenu] = useState<number | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [copyFormats, setCopyFormats] = useState<CopyFormats>(defaultCopyFormats);
  const [storedMembers, setClubMembers] = useState<Member[]>([]);
  const [storedSession, setSession] = useState<Member>(initialMembers[0]);
  const [currentTerm, setCurrentTerm] = useState(currentKoreanTerm);
  const clubMembers = useMemo(() => storedMembers.map((member) => normalizeClubMember(member, currentTerm)), [storedMembers, currentTerm]);
  const session = normalizeClubMember(storedSession, currentTerm);
  const [ready, setReady] = useState(false);
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const [googleLinked, setGoogleLinked] = useState(false);
  const [authUser, setAuthUser] = useState<User | null | undefined>(undefined);
  const [cloudLoadTimedOut, setCloudLoadTimedOut] = useState(false);
  const [accessError, setAccessError] = useState("");
  const [roomStatus, setRoomStatus] = useState<RoomStatus>({ isOpen: false });
  const [hallOfFame, setHallOfFame] = useState<HallOfFame>(emptyHall);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [equipmentRentals, setEquipmentRentals] = useState<EquipmentRental[]>([]);
  const [deletionTarget, setDeletionTarget] = useState<Member | null>(null);
  const [deletionTerm, setDeletionTerm] = useState(currentKoreanTerm);
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [practicePlaces, setPracticePlaces] = useState<string[]>(defaultPracticePlaces);
  const [attendanceOverrides, setAttendanceOverrides] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const menuPanelRef = useRef<HTMLElement>(null);
  const deletionInProgress = useRef(false);
  const initializedMemberViewFor = useRef("");
  const appHistoryInitialized = useRef(false);
  const applyingHistory = useRef(false);
  useEffect(() => {
    let authResolved = false;
    let activeUid: string | undefined;
    const resolveAuth = (user: User | null) => {
      authResolved = true;
      if (activeUid !== user?.uid) {
        setReady(false);
        setNeedsRegistration(false);
        activeUid = user?.uid;
      }
      setCloudLoadTimedOut(false);
      setAuthUser(user);
      setGoogleLinked(Boolean(user?.providerData.some((provider) => provider.providerId === "google.com")));
      if (user) setAccessError("");
    };
    const unsubscribe = onAuthStateChanged(auth, resolveAuth, () => resolveAuth(null));
    void auth.authStateReady().then(() => resolveAuth(auth.currentUser)).catch(() => resolveAuth(null));
    const fallback = window.setTimeout(() => {
      if (!authResolved) resolveAuth(auth.currentUser);
    }, 3500);
    return () => {
      window.clearTimeout(fallback);
      unsubscribe();
    };
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    const closeMenu = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      window.requestAnimationFrame(() => menuToggleRef.current?.focus());
    };
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    document.addEventListener("keydown", closeMenu);
    window.requestAnimationFrame(() => menuPanelRef.current?.querySelector<HTMLButtonElement>("button")?.focus());
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
      document.removeEventListener("keydown", closeMenu);
    };
  }, [menuOpen]);
  useEffect(() => {
    if (!authUser || !ready) {
      appHistoryInitialized.current = false;
      return;
    }
    if (applyingHistory.current) return;
    const nextState: AppNavigationState = {
      simkoong: true,
      view,
    };
    const currentState = window.history.state as Partial<AppNavigationState> | null;
    if (!appHistoryInitialized.current) {
      window.history.replaceState(nextState, "", window.location.href);
      window.history.pushState(nextState, "", window.location.href);
      appHistoryInitialized.current = true;
      return;
    }
    if (
      currentState?.simkoong &&
      currentState.view === nextState.view
    )
      return;
    window.history.pushState(nextState, "", window.location.href);
  }, [authUser, ready, view]);
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (!authUser || !ready) return;
      const state = event.state as AppNavigationState | null;
      if (!state?.simkoong) return;
      applyingHistory.current = true;
      setMenuOpen(false);
      setProfileOpen(false);
      setView(
        (state.view as string) === "cards" ||
          (state.view as string) === "statistics" ||
          (state.view as string) === "education" || (state.view as string) === "calendar"
          ? "heartFive"
          : state.view,
      );
      window.setTimeout(() => {
        applyingHistory.current = false;
      }, 50);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [authUser, ready]);
  useEffect(() => {
    const refreshTerm = () => setCurrentTerm(currentKoreanTerm());
    refreshTerm();
    const timer = window.setInterval(refreshTerm, 60_000);
    window.addEventListener("focus", refreshTerm);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshTerm);
    };
  }, []);
  useEffect(() => {
    if (!authUser) return;
    const clubDoc = doc(db, "clubs", "simgunghoe");
    const loadingFallback = window.setTimeout(() => {
      setCloudLoadTimedOut(true);
    }, 10000);
    const unsubscribe = onSnapshot(
      clubDoc,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot.metadata.fromCache) {
          window.clearTimeout(loadingFallback);
          setCloudLoadTimedOut(false);
        }
        if (!snapshot.exists()) {
          if (snapshot.metadata.fromCache || deletionInProgress.current) return;
          if (authUser.providerData.some((provider) => provider.providerId === "google.com")) {
            setNeedsRegistration(true);
            setReady(false);
            return;
          }
          setAccessError("회원 정보를 찾을 수 없어요. 다시 가입해주세요.");
          void signOut(auth);
          return;
        }
        const data = snapshot.data();
        const term = currentKoreanTerm();
        const members = Array.isArray(data.members)
          ? (data.members as Member[]).map((member) => normalizeClubMember(member, term))
          : [];
        const memberId = memberIdForIdentity(members, authUser.uid, authUser.email);
        const member = members.find((item) => item.id === memberId);
        if (!member) {
          if (snapshot.metadata.fromCache || deletionInProgress.current) return;
          if (authUser.providerData.some((provider) => provider.providerId === "google.com")) {
            setNeedsRegistration(true);
            setReady(false);
            return;
          }
          setAccessError("등록된 회원 정보를 찾지 못했어요.");
          void signOut(auth);
          return;
        }
        const storedEquipment = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
        const storedPractices = preparePractices(data.practices);
        const storedArchives = Array.isArray(data.archivedPractices) ? (data.archivedPractices as ArchivedPractice[]).map(calendarArchive) : [];
        if (data.practiceStats || JSON.stringify(data.archivedPractices || []) !== JSON.stringify(storedArchives)) {
          void setDoc(clubDoc, { practiceStats: deleteField(), archivedPractices: storedArchives }, { merge: true });
        }
        const storedPlaces = normalizePracticePlaces(data.practicePlaces, storedPractices);
        const indexedEquipment = assignBowIndexes(storedEquipment);
        if (JSON.stringify(indexedEquipment) !== JSON.stringify(storedEquipment)) {
          void setDoc(clubDoc, { equipment: indexedEquipment }, { merge: true });
        }
        const next = {
          practices: storedPractices,
          members,
          currentTerm: term,
          copyFormats: { ...defaultCopyFormats, ...(data.copyFormats || {}) },
          roomStatus: (data.roomStatus as RoomStatus) || { isOpen: false },
          hallOfFame: normalizeHall(data.hallOfFame as StoredHallOfFame | undefined),
          equipment: indexedEquipment,
          equipmentRentals: Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [],
          practicePlaces: storedPlaces,
        };
        setPractices(next.practices);
        setClubMembers(next.members);
        setCurrentTerm(next.currentTerm);
        setCopyFormats(next.copyFormats);
        setRoomStatus(next.roomStatus);
        setHallOfFame(next.hallOfFame);
        setEquipment(next.equipment);
        setEquipmentRentals(next.equipmentRentals);
        setPracticePlaces(next.practicePlaces);
        setSession(member);
        setNeedsRegistration(false);
        window.clearTimeout(loadingFallback);
        setCloudLoadTimedOut(false);
        if (initializedMemberViewFor.current !== authUser.uid) {
          initializedMemberViewFor.current = authUser.uid;
          setView("heartFive");
        }
        setReady(true);
      },
      () => {
        window.clearTimeout(loadingFallback);
        setAccessError(
          "공동 일정 데이터를 불러오지 못했어요. 다시 로그인한 뒤 시도해주세요.",
        );
        void signOut(auth);
      },
    );
    return () => {
      window.clearTimeout(loadingFallback);
      unsubscribe();
    };
  }, [authUser]);
  useEffect(() => {
    if (!ready || !authUser) return;
    const cleanExpiredRentals = async () => {
      const clubRef = doc(db, "clubs", "simgunghoe");
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(clubRef);
        if (!snapshot.exists()) return;
        const current = Array.isArray(snapshot.data().equipmentRentals) ? snapshot.data().equipmentRentals as EquipmentRental[] : [];
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const next = current.filter((rental) => !(rental.status === "returned" && (rental.notes || []).length === 0 && rental.completedAt && new Date(rental.completedAt).getTime() <= cutoff));
        if (next.length !== current.length) transaction.set(clubRef, { equipmentRentals: next }, { merge: true });
      });
    };
    void cleanExpiredRentals();
    const timer = window.setInterval(() => void cleanExpiredRentals(), 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [ready, authUser]);
  useEffect(() => {
    if (!ready || !authUser) return;
    const archiveExpired = async () => {
      const clubRef = doc(db, "clubs", "simgunghoe");
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(clubRef);
        if (!snapshot.exists()) return;
        const data = snapshot.data();
        const currentPractices = Array.isArray(data.practices) ? data.practices as Practice[] : [];
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const expired = currentPractices.filter((practice) => new Date(`${practice.date}T${practice.end || "23:59"}`).getTime() <= cutoff);
        if (!expired.length) return;
        const nextArchives = Array.isArray(data.archivedPractices) ? (data.archivedPractices as ArchivedPractice[]).map(calendarArchive) : [];
        const archivedIds = new Set(nextArchives.map((practice) => practice.id));
        expired.forEach((practice) => {
          if (archivedIds.has(practice.id)) return;
          nextArchives.push(calendarArchive(practice));
          archivedIds.add(practice.id);
        });
        transaction.set(clubRef, {
          practices: currentPractices.filter((practice) => !expired.some((item) => item.id === practice.id)),
          archivedPractices: nextArchives,
          practiceStats: deleteField(),
        }, { merge: true });
      });
    };
    void archiveExpired().catch(() => setToast("지난 습사 기록을 정리하지 못했어요. 잠시 후 다시 시도해주세요."));
    const timer = window.setInterval(() => void archiveExpired(), 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [ready, authUser]);
  const registerMember = async (name: string, joinTerm: string) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error("Google 로그인을 먼저 해주세요.");
    const response = await fetch("/api/register", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name, joinTerm }),
    });
    const result = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(result.error || "회원가입을 완료하지 못했어요.");
  };
  const [today] = useState(() => new Date());
  const visible = useMemo(
    () =>
      practices
        .filter((p) => {
          if (deletingPracticeIds.includes(p.id)) return false;
          if (
            new Date(`${p.date}T${p.end || "23:59"}`).getTime() <
            today.getTime() - 24 * 60 * 60 * 1000
          )
            return false;
          if (filter === "regular" && p.type !== "regular") return false;
          if (filter === "general" && p.type !== "general") return false;
          if (filter === "competition" && p.type !== "competition")
            return false;
          return true;
        })
        .sort(
          (a, b) => (sort === "asc" ? 1 : -1) * a.date.localeCompare(b.date),
        ),
    [practices, deletingPracticeIds, filter, sort, today],
  );
  const nextPractice = useMemo(
    () =>
      practices
        .filter((p) => !deletingPracticeIds.includes(p.id) && new Date(`${p.date}T23:59:59`) >= today)
        .sort((a, b) =>
          `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`),
        )[0],
    [practices, deletingPracticeIds, today],
  );
  if (authUser === undefined)
    return (
      <main className="login-screen">
        <p>심궁회 일정을 준비하고 있어요.</p>
      </main>
    );
  if (!authUser)
    return (
      <LoginScreen error={accessError} />
    );
  if (needsRegistration)
    return <GoogleRegistration key={authUser.uid} user={authUser} onRegister={registerMember} />;
  if (!ready)
    return (
      <main className="login-screen">
        {cloudLoadTimedOut ? (
          <section className="loading-recovery" role="alert">
            <b>공동 일정을 불러오는 데 시간이 걸리고 있어요.</b>
            <p>PC 브라우저의 저장된 로그인 정보가 오래됐을 수 있습니다.</p>
            <button type="button" className="primary" onClick={() => window.location.reload()}>
              다시 불러오기
            </button>
            <button type="button" className="text-button" onClick={() => void signOut(auth)}>
              로그아웃
            </button>
          </section>
        ) : (
          <p>공동 일정을 불러오고 있어요.</p>
        )}
      </main>
    );
  const nextRegularRound =
    Math.max(
      0,
      ...practices.filter((p) => p.type === "regular").map((p) => p.round || 0),
    ) + 1;
  const nextLabel = nextPractice
    ? (() => {
        const eventDate = new Date(`${nextPractice.date}T12:00:00`);
        const diff = Math.round(
          (eventDate.getTime() - today.getTime()) / 86400000,
        );
        const [hour, minute] = nextPractice.start.split(":").map(Number);
        const time = `${hour < 12 ? "오전" : "오후"} ${hour > 12 ? hour - 12 : hour}${minute ? `:${String(minute).padStart(2, "0")}` : "시"}`;
        return `${diff === 0 ? "오늘" : diff === 1 ? "내일" : `${eventDate.getMonth() + 1}월 ${eventDate.getDate()}일`}, ${time}`;
      })()
    : "예정된 습사가 없어요";
  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 1900);
  };
  const linkGoogleAccount = async () => {
    const user = auth.currentUser;
    if (!user) throw new Error("다시 로그인해주세요.");
    const token = await user.getIdToken();
    const response = await fetch("/api/register", {
      method: "PATCH", headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error("기존 계정을 확인하지 못했어요.");
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await linkWithPopup(user, provider);
      await user.getIdToken(true);
      setGoogleLinked(true);
      notify("Google 계정을 연결했어요.");
    } catch (error) {
      const code = (error as { code?: string }).code;
      throw new Error(code === "auth/credential-already-in-use" || code === "auth/email-already-in-use"
        ? "이미 다른 계정에 연결된 Google 계정이에요."
        : "Google 계정 연결에 실패했어요. 다시 시도해주세요.");
    }
  };
  const persistHallOfFame = async (rank: HallRank, name: string, action: "add" | "remove") => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    try {
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(clubRef);
        if (!snapshot.exists()) throw new Error("명예의 전당 정보를 찾지 못했어요.");
        const hall = normalizeHall(snapshot.data().hallOfFame);
        const members = (snapshot.data().members || []) as Member[];
        const displayName = (value: string) => members.find((member) => member.id === value)?.name || value;
        if (action === "add") {
          const duplicate = hallRanks.some((key) => hall[key].some((value) =>
            displayName(value).trim().toLocaleLowerCase("ko-KR") === name.toLocaleLowerCase("ko-KR")));
          if (duplicate) throw new Error("이미 명예의 전당에 등록된 이름입니다.");
          hall[rank].push(name);
        } else {
          hall[rank] = hall[rank].filter((value) => value !== name);
        }
        transaction.update(clubRef, { hallOfFame: hall });
      });
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : "명예의 전당을 저장하지 못했어요.");
      return false;
    }
  };
  const saveOwnProfile = async (updated: Member) => {
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error("로그인이 필요해요.");
      const response = await fetch(`/api/members/${encodeURIComponent(session.id)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: updated.name, joinTerm: updated.joinTerm }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "회원 정보를 저장하지 못했어요.");
      setProfileOpen(false);
      notify("회원 정보를 저장했어요");
    } catch (error) {
      notify(error instanceof Error ? error.message : "회원 정보를 저장하지 못했어요.");
    }
  };
  const requestAccountDeletion = async (studentId: string, mode: "delete" | "withdraw" = "delete", withdrawnTerm?: string) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error("로그인이 필요해요.");
    const response = await fetch(`/api/members/${encodeURIComponent(studentId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ mode, withdrawnTerm }),
    });
    const responseText = await response.text();
    let result: { error?: string } = {};
    try {
      result = responseText ? JSON.parse(responseText) as { error?: string } : {};
    } catch {
      if (!response.ok) throw new Error("계정 삭제 서버에 일시적인 오류가 있어요. 배포가 완료된 뒤 다시 시도해주세요.");
    }
    if (!response.ok) throw new Error(result.error || "계정을 삭제하지 못했어요.");
  };
  const openDeletion = (member: Member) => {
    setDeletionTarget(member);
    setDeletionTerm(currentTerm);
  };
  const confirmDeletion = async (mode: "delete" | "withdraw") => {
    const target = deletionTarget;
    if (!target || deletionBusy) return;
    if (target.id !== session.id) return;
    if (mode === "withdraw" && (!validTerm(deletionTerm) || termOrder(deletionTerm) < termOrder(target.joinTerm))) {
      notify("탈퇴 학기를 입부 학기 이후로 선택해주세요");
      return;
    }
    if (!window.confirm(`${target.name}님의 ${mode === "withdraw" ? `${deletionTerm} 심궁회 탈퇴` : "계정 삭제"}를 확정할까요? 복구할 수 없어요.`)) return;
    setDeletionBusy(true);
    deletionInProgress.current = true;
    try {
      await requestAccountDeletion(target.id, mode, mode === "withdraw" ? deletionTerm : undefined);
      setDeletionTarget(null);
      await signOut(auth);
    } catch (error) {
      notify(error instanceof Error ? error.message : "계정을 삭제하지 못했어요");
    } finally {
      deletionInProgress.current = false;
      setDeletionBusy(false);
    }
  };
  const addEquipment = async (draft: EquipmentDraft | EquipmentDraft[]) => {
    const drafts = Array.isArray(draft) ? draft : [draft];
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      const current = snapshot.exists() && Array.isArray(snapshot.data().equipment)
        ? assignBowIndexes(snapshot.data().equipment as Equipment[])
        : [];
      if (drafts.some((candidate) => candidate.kind === "arrow" && current.some((item) => item.kind === "arrow" && item.lengthWeight === candidate.lengthWeight && item.index === candidate.index && item.indexNumber === candidate.indexNumber))) {
        throw new Error("같은 인덱스 넘버의 화살이 이미 등록되어 있어요.");
      }
      const items: Equipment[] = [];
      drafts.forEach((candidate) => {
        if (candidate.kind === "bow") {
          const key = bowGroupKey(candidate);
          const sameGroup = [...current, ...items].filter(
            (item) => item.kind === "bow" && bowGroupKey(item) === key,
          );
          const indexNumber = Math.max(0, ...sameGroup.map((item) => item.kind === "bow" ? item.indexNumber || 0 : 0)) + 1;
          items.push({ ...candidate, id: makeEquipmentId(), manualAvailable: true, status: "available", createdAt: new Date().toISOString(), indexNumber });
        } else {
          items.push({ ...candidate, id: makeEquipmentId(), manualAvailable: true, status: "available", createdAt: new Date().toISOString() });
        }
      });
      transaction.set(clubRef, { equipment: [...current, ...items] }, { merge: true });
    });
  };
  const toggleEquipmentAvailability = async (id: string) => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      const current = snapshot.exists() && Array.isArray(snapshot.data().equipment) ? snapshot.data().equipment as Equipment[] : [];
      transaction.set(clubRef, { equipment: current.map((item) => item.id === id ? { ...item, manualAvailable: !item.manualAvailable } : item) }, { merge: true });
    });
  };
  const markEquipmentCondition = async (id: string, condition: "lost" | "damaged", detail = "") => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      if (!snapshot.exists()) throw new Error("장비 데이터를 불러오지 못했어요.");
      const data = snapshot.data();
      const current = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
      const rentals = Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [];
      const target = current.find((item) => item.id === id);
      if (!target || (target.status !== "available" && target.status !== "rented")) throw new Error("장비 상태가 이미 변경됐어요.");
      if (!target.manualAvailable) throw new Error("기존 대여 불가능 설정을 먼저 해제해주세요.");
      const rental = target.activeRentalId ? rentals.find((item) => item.id === target.activeRentalId && item.status === "active") : undefined;
      if (target.status === "rented" && !rental) throw new Error("연결된 대여 기록을 찾을 수 없어요.");
      if (rental && condition === "damaged" && !detail.trim()) throw new Error("손상된 장비의 내용을 입력해주세요.");
      const note: RentalNote = {
        id: makeEquipmentId(),
        type: condition,
        itemIds: [id],
        ...(condition === "damaged" && rental ? { details: { [id]: detail.trim() } } : {}),
      };
      transaction.set(clubRef, {
        equipment: current.map((item) => item.id === id ? { ...item, status: condition } : item),
        ...(rental ? { equipmentRentals: rentals.map((item) => item.id === rental.id ? { ...item, notes: [...(item.notes || []), note] } : item) } : {}),
      }, { merge: true });
    });
  };
  const markEquipmentConditionMany = async (ids: string[], condition: "lost") => {
    const selectedIds = [...new Set(ids)];
    if (!selectedIds.length) return;
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      if (!snapshot.exists()) throw new Error("장비 데이터를 불러오지 못했어요.");
      const data = snapshot.data();
      const current = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
      const rentals = Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [];
      const selected = selectedIds.map((id) => current.find((item) => item.id === id));
      if (selected.some((item) => !item || item.kind !== "arrow")) {
        throw new Error("선택한 화살 목록을 다시 확인해주세요.");
      }
      const selectedArrows = selected as Equipment[];
      if (selectedArrows.some((item) =>
        !item.manualAvailable || (item.status !== "available" && item.status !== "rented"),
      )) {
        throw new Error("이미 분실·손상됐거나 대여 불가능한 화살이 포함되어 있어요.");
      }
      const rentalItemIds = new Map<string, string[]>();
      selectedArrows.forEach((item) => {
        if (item.status !== "rented") return;
        const rental = rentals.find((candidate) =>
          candidate.id === item.activeRentalId && candidate.status === "active",
        );
        if (!rental) throw new Error("대여 기록을 찾을 수 없는 화살이 포함되어 있어요.");
        rentalItemIds.set(rental.id, [...(rentalItemIds.get(rental.id) || []), item.id]);
      });
      const nextRentals = rentals.map((rental) => {
        const itemIds = rentalItemIds.get(rental.id);
        if (!itemIds?.length) return rental;
        const note: RentalNote = { id: makeEquipmentId(), type: condition, itemIds };
        return { ...rental, notes: [...(rental.notes || []), note] };
      });
      transaction.set(clubRef, {
        equipment: current.map((item) => selectedIds.includes(item.id)
          ? { ...item, status: condition }
          : item),
        equipmentRentals: nextRentals,
      }, { merge: true });
    });
  };
  const updateEquipmentNote = async (id: string, note: string) => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      const current = snapshot.exists() && Array.isArray(snapshot.data().equipment) ? snapshot.data().equipment as Equipment[] : [];
      if (!current.some((item) => item.id === id)) throw new Error("장비를 찾을 수 없어요.");
      transaction.set(clubRef, { equipment: current.map((item) => item.id === id ? { ...item, note: note.trim() } : item) }, { merge: true });
    });
  };
  const validateRentalNotes = (notes: RentalNote[], itemIds: string[]) => {
    for (const note of notes) {
      if (note.type === "custom" && !note.text?.trim()) throw new Error("직접입력 비고 내용을 작성해주세요.");
      if (note.type !== "custom" && note.itemIds.length === 0) throw new Error(`${note.type === "lost" ? "분실" : "손상"} 장비를 선택해주세요.`);
      if (note.itemIds.some((id) => !itemIds.includes(id))) throw new Error("대여 목록에 없는 장비가 비고에 포함되어 있어요.");
      if (note.type === "damaged" && note.itemIds.some((id) => !note.details?.[id]?.trim())) throw new Error("손상된 장비마다 손상 내용을 입력해주세요.");
    }
  };
  const createEquipmentRental = async (itemIds: string[], loanDate: string) => {
    if (!loanDate) throw new Error("대여일을 선택해주세요.");
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      if (!snapshot.exists()) throw new Error("장비 데이터를 불러오지 못했어요.");
      const data = snapshot.data();
      const current = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
      const currentRentals = Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [];
      const selected = itemIds.map((id) => current.find((item) => item.id === id));
      if (selected.some((item) => !item)) throw new Error("삭제된 장비가 포함되어 대여가 취소됐습니다.");
      const unavailable = selected.filter((item): item is Equipment => Boolean(item && !canRentEquipment(item)));
      if (unavailable.length) throw new Error(`선택한 장비 중 다른 회원이 먼저 대여했거나 대여할 수 없는 장비가 있어 전체 대여를 취소했어요: ${unavailable.map(equipmentName).join(", ")}`);
      const rentalId = makeEquipmentId();
      const nextEquipment = current.map((item) => {
        if (!itemIds.includes(item.id)) return item;
        return { ...item, status: "rented", holderId: session.id, holderName: session.name, activeRentalId: rentalId, rentalCount: (item.rentalCount || 0) + 1 } as Equipment;
      });
      const rental: EquipmentRental = { id: rentalId, memberId: session.id, memberName: session.name, loanDate, itemIds, notes: [], status: "active", createdAt: new Date().toISOString() };
      transaction.set(clubRef, { equipment: nextEquipment, equipmentRentals: [...currentRentals, rental] }, { merge: true });
    });
  };
  const addEquipmentRentalNotes = async (rentalId: string, notes: RentalNote[]) => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      if (!snapshot.exists()) throw new Error("대여 기록을 불러오지 못했어요.");
      const data = snapshot.data();
      const current = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
      const currentRentals = Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [];
      const rental = currentRentals.find((item) => item.id === rentalId);
      if (!rental || rental.status !== "active") throw new Error("이미 반납된 대여 기록이에요.");
      validateRentalNotes(notes, rental.itemIds);
      const lostIds = new Set(notes.filter((note) => note.type === "lost").flatMap((note) => note.itemIds));
      const damagedIds = new Set(notes.filter((note) => note.type === "damaged").flatMap((note) => note.itemIds));
      const nextEquipment = current.map((item) => {
        if (!rental.itemIds.includes(item.id)) return item;
        if (lostIds.has(item.id)) return { ...item, status: "lost" } as Equipment;
        if (damagedIds.has(item.id) && item.status !== "lost") return { ...item, status: "damaged" } as Equipment;
        return item;
      });
      transaction.set(clubRef, {
        equipment: nextEquipment,
        equipmentRentals: currentRentals.map((item) => item.id === rentalId ? { ...item, notes: [...(item.notes || []), ...notes] } : item),
      }, { merge: true });
    });
  };
  const returnEquipmentRental = async (rentalId: string) => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      if (!snapshot.exists()) throw new Error("대여 기록을 불러오지 못했어요.");
      const data = snapshot.data();
      const current = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
      const currentRentals = Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [];
      const rental = currentRentals.find((item) => item.id === rentalId);
      if (!rental || rental.status === "returned") throw new Error("이미 반납 완료된 기록이에요.");
      const completedAt = new Date().toISOString();
      const returnDate = completedAt.slice(0, 10);
      transaction.set(clubRef, {
        equipment: current.map((item) => item.activeRentalId === rentalId && item.status === "rented" ? releaseEquipment(item) : item),
        equipmentRentals: currentRentals.map((item) => item.id === rentalId ? { ...item, status: "returned", returnDate, completedAt } : item),
      }, { merge: true });
    });
  };
  const restoreEquipmentItem = async (itemId: string, action: "recover" | "repair") => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      const data = snapshot.exists() ? snapshot.data() : {};
      const current = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
      const currentRentals = Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [];
      const target = current.find((item) => item.id === itemId);
      const expected = action === "recover" ? "lost" : "damaged";
      if (!target || target.status !== expected) throw new Error("장비 상태가 이미 변경됐어요.");
      const noteType = action === "recover" ? "lost" : "damaged";
      const nextRentals = currentRentals.map((rental) => ({
        ...rental,
        notes: rental.id !== target.activeRentalId ? (rental.notes || []) : (rental.notes || []).flatMap((note) => {
          if (note.type !== noteType || !note.itemIds.includes(itemId)) return [note];
          const itemIds = note.itemIds.filter((id) => id !== itemId);
          if (itemIds.length === 0) return [];
          const details = note.details ? Object.fromEntries(Object.entries(note.details).filter(([id]) => id !== itemId)) : undefined;
          const withoutDetails = { ...note, details: undefined };
          return [{ ...withoutDetails, itemIds, ...(details && Object.keys(details).length ? { details } : {}) }];
        }),
      }));
      const activeRental = currentRentals.some((rental) => rental.id === target.activeRentalId && rental.status === "active");
      transaction.set(clubRef, { equipment: current.map((item) => item.id === itemId ? restoreEquipmentCondition(item, activeRental) : item), equipmentRentals: nextRentals }, { merge: true });
    });
  };
  const deleteEquipmentRental = async (rentalId: string) => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      const currentRentals = snapshot.exists() && Array.isArray(snapshot.data().equipmentRentals) ? snapshot.data().equipmentRentals as EquipmentRental[] : [];
      const target = currentRentals.find((item) => item.id === rentalId);
      if (!target || target.status !== "returned") throw new Error("반납 완료된 기록만 삭제할 수 있어요.");
      transaction.set(clubRef, { equipmentRentals: currentRentals.filter((item) => item.id !== rentalId) }, { merge: true });
    });
  };
  const deleteEquipment = async (equipmentId: string) => {
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      if (!snapshot.exists()) throw new Error("장비 데이터를 불러오지 못했어요.");
      const data = snapshot.data();
      const current = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
      const currentRentals = Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [];
      const target = current.find((item) => item.id === equipmentId);
      if (!target) throw new Error("이미 삭제된 장비예요.");
      if (target.status !== "available") throw new Error("대여·분실·손상 상태를 먼저 해제해주세요.");
      if (currentRentals.some((rental) => rental.itemIds.includes(equipmentId))) {
        throw new Error("대여 기록에 연결된 장비예요. 관련 대여 기록을 먼저 삭제해주세요.");
      }
      transaction.set(clubRef, { equipment: current.filter((item) => item.id !== equipmentId) }, { merge: true });
    });
  };
  const deleteEquipmentMany = async (ids: string[]) => {
    if (!ids.length) return;
    const clubRef = doc(db, "clubs", "simgunghoe");
    await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(clubRef);
      if (!snapshot.exists()) throw new Error("장비 데이터를 불러오지 못했어요.");
      const data = snapshot.data();
      const current = Array.isArray(data.equipment) ? data.equipment as Equipment[] : [];
      const rentals = Array.isArray(data.equipmentRentals) ? data.equipmentRentals as EquipmentRental[] : [];
      validateArrowDeletion(current, rentals, ids);
      const selectedIds = new Set(ids);
      transaction.set(clubRef, { equipment: current.filter((item) => !selectedIds.has(item.id)) }, { merge: true });
    });
  };
  const copy = async (text: string, message = "공지 내용을 복사했어요") => {
    await navigator.clipboard.writeText(text);
    notify(message);
  };
  const deletePractice = async (practice: Practice) => {
    if (deletingPracticeIds.includes(practice.id)) return;
    setDeletingPracticeIds((current) => [...current, practice.id]);
    setCardMenu(null);
    try {
      let committedPractices: Practice[] = [];
      await runTransaction(db, async (transaction) => {
        const clubRef = doc(db, "clubs", "simgunghoe");
        const snapshot = await transaction.get(clubRef);
        if (!snapshot.exists()) throw new Error("습사 정보를 불러오지 못했어요.");
        const current = Array.isArray(snapshot.data().practices) ? snapshot.data().practices as Practice[] : [];
        if (!current.some((item) => item.id === practice.id)) {
          committedPractices = current;
          return;
        }
        committedPractices = current.filter((item) => item.id !== practice.id);
        transaction.set(clubRef, { practices: committedPractices }, { merge: true });
      });
      setPractices(committedPractices);
      notify("습사 일정을 삭제했어요");
    } catch (error) {
      notify(error instanceof Error ? error.message : "습사 일정을 삭제하지 못했어요.");
    } finally {
      setDeletingPracticeIds((current) => current.filter((id) => id !== practice.id));
    }
  };
  const toggleJoin = async (id: number) => {
    const practice = practices.find((item) => item.id === id);
    const alreadyJoined = practice?.applicantIds?.includes(session.id) || practice?.applicants.includes(session.name);
    if (alreadyJoined) {
      setCancelTarget(id);
      return;
    }
    if (!practice || participationPendingId !== null) return;
    setParticipationPendingId(id);
    try {
      let committedPractice: Practice | null = null;
      await runTransaction(db, async (transaction) => {
        const clubRef = doc(db, "clubs", "simgunghoe");
        const snapshot = await transaction.get(clubRef);
        if (!snapshot.exists()) throw new Error("습사 정보를 불러오지 못했어요.");
        const current = Array.isArray(snapshot.data().practices) ? snapshot.data().practices as Practice[] : [];
        const target = current.find((item) => item.id === id);
        if (!target) throw new Error("이미 정리된 습사예요.");
        const applicantIds = new Set(target.applicantIds || []);
        const joined = applicantIds.has(session.id) || target.applicants.includes(session.name);
        if (!joined && target.capacity > 0 && target.applicants.length >= target.capacity) throw new Error("정원이 모두 찼어요");
        committedPractice = joined ? target : {
          ...target,
          applicants: [...target.applicants, session.name],
          applicantIds: [...applicantIds, session.id],
        };
        transaction.set(clubRef, {
          practices: current.map((item) => item.id === id ? committedPractice : item),
        }, { merge: true });
      });
      if (committedPractice) {
        const savedPractice = committedPractice as Practice;
        setPractices((current) => current.map((item) => item.id === id ? savedPractice : item));
      }
      notify("참가 신청했어요");
    } catch (error) {
      notify(error instanceof Error ? error.message : "참가 신청을 저장하지 못했어요.");
    } finally {
      setParticipationPendingId(null);
    }
  };
  const toggleAttendance = async (practiceId: number, memberId: string) => {
    if (!(session.grade === "신사" || session.grade === "구사")) {
      notify("신사·구사만 출석을 확인할 수 있어요");
      return;
    }
    const targetPractice = practices.find((practice) => practice.id === practiceId);
    if (!targetPractice) {
      notify("이미 정리된 습사예요.");
      return;
    }
    if (Date.now() < new Date(`${targetPractice.date}T${targetPractice.start}`).getTime()) {
      notify("습사 시작 시간부터 출석체크할 수 있어요.");
      return;
    }
    const overrideKey = `${practiceId}:${memberId}`;
    if (Object.prototype.hasOwnProperty.call(attendanceOverrides, overrideKey)) return;
    const shouldAttend = !(targetPractice.attendeeIds || []).includes(memberId);
    setAttendanceOverrides((current) => ({ ...current, [overrideKey]: shouldAttend }));
    const clubRef = doc(db, "clubs", "simgunghoe");
    try {
      let committedAttendeeIds: string[] = [];
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(clubRef);
        if (!snapshot.exists()) throw new Error("습사 정보를 불러오지 못했어요.");
        const current = Array.isArray(snapshot.data().practices) ? snapshot.data().practices as Practice[] : [];
        const target = current.find((practice) => practice.id === practiceId);
        if (!target) throw new Error("이미 정리된 습사예요.");
        if (Date.now() < new Date(`${target.date}T${target.start}`).getTime()) throw new Error("습사 시작 시간부터 출석체크할 수 있어요.");
        const attendeeIds = new Set(target.attendeeIds || []);
        if (shouldAttend) attendeeIds.add(memberId);
        else attendeeIds.delete(memberId);
        committedAttendeeIds = [...attendeeIds];
        transaction.set(clubRef, {
          practices: current.map((practice) => practice.id === practiceId ? { ...practice, attendanceTracking: true, attendeeIds: committedAttendeeIds } : practice),
        }, { merge: true });
      });
      setPractices((current) => current.map((practice) => practice.id === practiceId
        ? { ...practice, attendanceTracking: true, attendeeIds: committedAttendeeIds }
        : practice));
    } catch (error) {
      notify(error instanceof Error ? error.message : "출석 상태를 변경하지 못했어요.");
    } finally {
      setAttendanceOverrides((current) => {
        const next = { ...current };
        delete next[overrideKey];
        return next;
      });
    }
  };
  const confirmCancellation = async () => {
    if (cancelTarget === null) return;
    const practiceId = cancelTarget;
    if (participationPendingId !== null) return;
    setParticipationPendingId(practiceId);
    try {
      let committedPractice: Practice | null = null;
      await runTransaction(db, async (transaction) => {
        const clubRef = doc(db, "clubs", "simgunghoe");
        const snapshot = await transaction.get(clubRef);
        if (!snapshot.exists()) throw new Error("습사 정보를 불러오지 못했어요.");
        const current = Array.isArray(snapshot.data().practices) ? snapshot.data().practices as Practice[] : [];
        const target = current.find((item) => item.id === practiceId);
        if (!target) throw new Error("이미 정리된 습사예요.");
        committedPractice = {
          ...target,
          applicants: target.applicants.filter((name) => name !== session.name),
          applicantIds: (target.applicantIds || []).filter((memberId) => memberId !== session.id),
          attendeeIds: (target.attendeeIds || []).filter((memberId) => memberId !== session.id),
        };
        transaction.set(clubRef, {
          practices: current.map((item) => item.id === practiceId ? committedPractice : item),
        }, { merge: true });
      });
      if (committedPractice) {
        const savedPractice = committedPractice as Practice;
        setPractices((current) => current.map((item) => item.id === practiceId ? savedPractice : item));
      }
      setCancelTarget(null);
      notify("신청을 취소했어요");
    } catch (error) {
      notify(error instanceof Error ? error.message : "신청 취소를 저장하지 못했어요.");
    } finally {
      setParticipationPendingId(null);
    }
  };
  return (
    <main>
      <header className="member-toolbar">
        <div className="brand">
          <span className="brandmark">
            <img src="/hanyang-mark.png" alt="한양대학교 마크" />
          </span>
          <span>
            <b>심궁회</b>
            <small>회원 전용</small>
          </span>
        </div>
        <div className="room-status">
          <button
            className={roomStatus.isOpen ? "room-toggle on" : "room-toggle"}
            disabled={session.grade === "예비신사"}
            onClick={() => {
              const clubRef = doc(db, "clubs", "simgunghoe");
              void runTransaction(db, async (transaction) => {
                const snapshot = await transaction.get(clubRef);
                const current = snapshot.data()?.roomStatus as RoomStatus | undefined;
                if (current?.isOpen && current.openedBy !== session.id) return;
                transaction.update(clubRef, { roomStatus: current?.isOpen ? { isOpen: false } : { isOpen: true, openedBy: session.id, openedByName: session.name } });
              }).catch(() => notify("동방 상태를 저장하지 못했어요."));
            }}
          >동방 {roomStatus.isOpen ? "ON" : "OFF"}</button>
          {roomStatus.isOpen && <small>{roomStatus.openedByName}</small>}
        </div>
        <div className="account">
          <button
            className="avatar profile-trigger"
            onClick={() => setProfileOpen(true)}
            aria-label="내 프로필 열기"
          >
            {session.name[0]}
          </button>
          <span className="account-copy">
            <b>{session.name}</b>
            <small>
              {memberDisplayLabel(session)}{" "}
            </small>
          </span>
          <button className="logout" onClick={() => void signOut(auth)}>
            로그아웃
          </button>
        </div>
      </header>
      {view === "cards" && <section className="hero" aria-labelledby="member-home-title">
        <img
          className="hero-logo"
          src="/simkoong-heart.png"
          alt="심궁회 로고"
        />
        <div>
          <p className="eyebrow">한양대학교 국궁동아리</p>
          <h1 id="member-home-title">
            심궁<em>회</em>
          </h1>
        </div>
        <button
          className="next-box"
          onClick={() => {
            if (nextPractice) {
              setView("cards");
              window.setTimeout(
                () =>
                  document
                    .getElementById(`practice-${nextPractice.id}`)
                    ?.scrollIntoView({ behavior: "smooth", block: "center" }),
                80,
              );
            }
          }}
        >
          <span>가장 가까운 습사</span>
          <strong>{nextLabel}</strong>
          <p>
            {nextPractice
              ? `${nextPractice.place} · ${nextPractice.title}`
              : "새 일정을 등록해주세요"}
          </p>
          <div className="progress">
            <i
              style={{
                width: nextPractice
                  ? `${Math.min(100, (nextPractice.applicants.length / (nextPractice.capacity > 0 ? nextPractice.capacity : 10)) * 100)}%`
                  : "0%",
              }}
            />
          </div>
          <small>
            {nextPractice
              ? `${nextPractice.applicants.length}명 신청 · ${nextPractice.capacity > 0 ? `${Math.max(0, nextPractice.capacity - nextPractice.applicants.length)}자리 남음` : "정원 제한 없음"}`
              : "등록된 일정 없음"}
          </small>
        </button>
      </section>}
      {menuOpen && <button className="menu-scrim" tabIndex={-1} aria-label="메뉴 닫기" onClick={() => setMenuOpen(false)} />}
      <button
        ref={menuToggleRef}
        className={menuOpen ? "menu-toggle open" : "menu-toggle"}
        type="button"
        aria-label={menuOpen ? "메뉴 닫기" : "메뉴 펼치기"}
        aria-expanded={menuOpen}
        aria-controls="member-menu"
        onClick={() => setMenuOpen((open) => !open)}
      ><span aria-hidden="true">{menuOpen ? "×" : "☰"}</span></button>
      <nav ref={menuPanelRef} id="member-menu" className={menuOpen ? "tabs expanded" : "tabs"} aria-label="회원 메뉴" aria-hidden={!menuOpen}>
        {menuOpen && <div className="drawer-head"><b>심궁<em>회</em></b><span>원하는 메뉴를 선택해주세요</span></div>}
        <button className={view === "heartFive" ? "active" : ""} aria-current={view === "heartFive" ? "page" : undefined} onClick={() => { setView("heartFive"); setMenuOpen(false); }}>
          <span aria-hidden="true">◎</span>心五시 心五중
        </button>
        <button className={view === "equipment" ? "active" : ""} aria-current={view === "equipment" ? "page" : undefined} onClick={() => { setView("equipment"); setMenuOpen(false); }}>
          <span aria-hidden="true">⌁</span>장비 관리
        </button>
        <button className={view === "members" ? "active" : ""} aria-current={view === "members" ? "page" : undefined} onClick={() => { setView("members"); setMenuOpen(false); }}>
          <span aria-hidden="true">♙</span>회원
        </button>
        <button className={view === "hall" ? "active" : ""} aria-current={view === "hall" ? "page" : undefined} onClick={() => { setView("hall"); setMenuOpen(false); }}>
          <span aria-hidden="true">♛</span>명예의 전당
        </button>
      </nav>
      {view === "cards" && (
        <section className="content">
          <div className="section-head">
            <div>
              <h2>습사 일정</h2>
              <p>지난 습사는 종료 후 하루 동안 표시돼요.</p>
            </div>
            <button
              className="primary add-button"
              onClick={() => {
                setShowForm(true);
              }}
              aria-label="습사 등록"
            >
              <span aria-hidden="true">＋</span>
            </button>
          </div>
          <div className="toolbar">
            <div className="chips">
              <button
                className={filter === "all" ? "selected" : ""}
                onClick={() => setFilter("all")}
              >
                전체
              </button>
              <button
                className={filter === "regular" ? "selected" : ""}
                onClick={() => setFilter("regular")}
              >
                정규습사
              </button>
              <button
                className={filter === "general" ? "selected" : ""}
                onClick={() => setFilter("general")}
              >
                자유습사
              </button>
              <button
                className={filter === "competition" ? "selected" : ""}
                onClick={() => setFilter("competition")}
              >
                대회
              </button>
            </div>
            <button
              className="sort"
              onClick={() => setSort(sort === "asc" ? "desc" : "asc")}
            >
              습사일 {sort === "asc" ? "가까운 순 ↑" : "먼 순 ↓"}
            </button>
          </div>
          <div className="cards">
            {visible.map((p) => {
              const past = new Date(`${p.date}T${p.end || "23:59"}`) < today;
              const joined = p.applicantIds?.includes(session.id) || p.applicants.includes(session.name);
              return (
                <article
                  id={`practice-${p.id}`}
                  key={p.id}
                  className={`card ${past ? "past" : ""} ${p.mandatory ? "mandatory" : ""}`}
                >
                  <div className="card-top">
                    <span className={`badge ${past ? "ended" : p.type}`}>
                      {past
                        ? "지난 습사"
                        : p.type === "regular"
                          ? "정규습사"
                          : p.type === "competition"
                            ? "대회"
                            : "자유습사"}
                    </span>
                    {p.mandatory && (
                      <span className="mandatory-badge">필수 참여</span>
                    )}
                    <div className="more-wrap">
                      <button
                        className="more-button"
                        onClick={() =>
                          setCardMenu(cardMenu === p.id ? null : p.id)
                        }
                        aria-label="게시물 더보기"
                      >
                        •••
                      </button>
                      {cardMenu === p.id && (
                        <div className="card-menu">
                          <button
                            onClick={() => {
                              const d = new Date(`${p.date}T12:00:00`);
                              copy(
                                copyFormats.reminder
                                  .replace(
                                    "{date}",
                                    `${d.getMonth() + 1}월 ${d.getDate()}일`,
                                  )
                                  .replace("{time}", `${p.start}~${p.end}`)
                                  .replace("{place}", p.place),
                                "일정 리마인드를 복사했어요",
                              );
                              setCardMenu(null);
                            }}
                          >
                            일정 리마인드 복사
                          </button>
                          <button
                            disabled={!p.applicants.length}
                            onClick={() => {
                              const d = new Date(`${p.date}T12:00:00`);
                              copy(
                                copyFormats.added
                                  .replace("{name}", p.applicants.at(-1) || "")
                                  .replace(
                                    "{date}",
                                    `${d.getMonth() + 1}월 ${d.getDate()}일`,
                                  ),
                                "최근 추가 인원을 복사했어요",
                              );
                              setCardMenu(null);
                            }}
                          >
                            인원 추가 복사
                          </button>
                          {p.createdBy === session.id && (
                            <>
                              <button
                                onClick={() => {
                                  setEditing(p);
                                  setCardMenu(null);
                                }}
                              >
                                일정 수정
                              </button>
                              <button
                                className="danger"
                                onClick={() => {
                                  if (window.confirm(`'${p.title}' 습사 일정을 삭제할까요?`)) void deletePractice(p);
                                }}
                              >
                                일정 삭제
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="date-block">
                    <b className="date-full">{koDate(p.date)}</b>
                  </div>
                  <h3>{p.title}</h3>
                  <p className="meta">
                    <span>
                      ◷ {p.start}–{p.end}
                    </span>
                    <span>⌖ {p.place}</span>
                    {p.type !== "general" &&
                      p.leader &&
                      p.leader !== "null" && <span>인솔: {p.leader}</span>}
                    <span>마감: {deadlineCardText(p.deadline)}</span>
                    {p.timeNote && <span>{p.timeNote}</span>}
                  </p>
                  {p.type === "regular" && p.timetable && (
                    <div className="card-timetable">
                      {p.timetable
                        .split("\n")
                        .filter(Boolean)
                        .map((item) => (
                          <span key={item}>{item}</span>
                        ))}
                    </div>
                  )}
                  {p.note && <p className="note">{p.note}</p>}
                  <button
                    className="people"
                    onClick={() => setParticipantPracticeId(p.id)}
                    aria-label={`${p.title} 참여인원 보기`}
                  >
                    <div className="faces">
                      {p.applicants.slice(0, 4).map((n, i) => (
                        <span key={n} style={{ zIndex: 5 - i }}>
                          {n[0]}
                        </span>
                      ))}
                    </div>
                    <b>{p.applicants.length}명</b>
                    <small>
                      {p.capacity > 0 ? ` / ${p.capacity}명` : " · 제한 없음"}
                    </small>
                    <span className="people-arrow">›</span>
                  </button>
                  <div className="card-actions">
                    <button
                      className="copy"
                      onClick={() => copy(announcement(p, copyFormats))}
                    >
                      공지 복사
                    </button>
                    <button
                      className={joined ? "joined" : "join"}
                      disabled={past || participationPendingId === p.id}
                      onClick={() => void toggleJoin(p.id)}
                    >
                      {past ? "종료됨" : participationPendingId === p.id ? "처리 중…" : joined ? "신청 취소" : "참가 신청"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          <button
            className="copy-all"
            onClick={() =>
              copy(
                visible
                  .map((practice) => announcement(practice, copyFormats))
                  .join("\n\n──────────\n\n"),
                "표시된 습사를 모두 복사했어요",
              )
            }
          >
            ▣ 현재 목록 전체 복사
          </button>
        </section>
      )}
      {view === "members" && (
        <Members members={clubMembers} currentTerm={currentTerm} onOpenProfile={() => setProfileOpen(true)} />
      )}
      {view === "hall" && (
        <HallOfFameView
          hall={hallOfFame}
          members={clubMembers}
          onChange={persistHallOfFame}
        />
      )}
      {view === "heartFive" && (
        <HeartFive places={practicePlaces} />
      )}
      {view === "equipment" && (
        <EquipmentManagement
          equipment={equipment}
          rentals={equipmentRentals}
          session={session}
          onAddEquipment={addEquipment}
          onToggleAvailability={toggleEquipmentAvailability}
          onMarkCondition={markEquipmentCondition}
          onUpdateEquipmentNote={updateEquipmentNote}
          onCreateRental={createEquipmentRental}
          onAddRentalNotes={addEquipmentRentalNotes}
          onReturnRental={returnEquipmentRental}
          onRestoreItem={restoreEquipmentItem}
          onDeleteEquipment={deleteEquipment}
          onMarkConditionMany={markEquipmentConditionMany}
          onDeleteEquipmentMany={deleteEquipmentMany}
          onDeleteRental={deleteEquipmentRental}
        />
      )}
      {participantPracticeId !== null && practices.find((practice) => practice.id === participantPracticeId) && (
        <Participants
          practice={practices.find((practice) => practice.id === participantPracticeId)!}
          members={clubMembers}
          session={session}
          attendanceOverrides={attendanceOverrides}
          onToggleAttendance={(memberId) => void toggleAttendance(participantPracticeId, memberId)}
          onClose={() => setParticipantPracticeId(null)}
        />
      )}
      {cancelTarget !== null && (
        <div
          className="modal-back cancel-confirm"
          role="dialog"
          aria-modal="true"
        >
          <section className="modal confirm-card">
            <p>정말 취소하시겠어요? 😢</p>
            <div className="modal-actions">
              <button onClick={() => setCancelTarget(null)}>아니오</button>
              <button className="primary" disabled={participationPendingId === cancelTarget} onClick={() => void confirmCancellation()}>
                {participationPendingId === cancelTarget ? "처리 중…" : "네"}
              </button>
            </div>
          </section>
        </div>
      )}
      {profileOpen && (
        <ProfilePanel
          member={session}
          currentTerm={currentTerm}
          googleLinked={googleLinked}
          onLinkGoogle={linkGoogleAccount}
          onClose={() => setProfileOpen(false)}
          onSave={saveOwnProfile}
          onWithdraw={() => { setProfileOpen(false); openDeletion(session); }}
        />
      )}
      {(showForm || editing) && (
        <PracticeForm
          key={editing ? `edit-${editing.id}` : "new-practice"}
          initial={editing || undefined}
          nextRegularRound={nextRegularRound}
          places={practicePlaces}
          canManagePlaces={session.grade === "신사" || session.grade === "구사"}
          onPlaces={(places) => {
            void setDoc(doc(db, "clubs", "simgunghoe"), { practicePlaces: places }, { merge: true }).catch(() => notify("장소를 저장하지 못했어요."));
          }}
          onClose={() => {
            setShowForm(false);
            setEditing(null);
          }}
          onSave={(p) => {
            const editingId = editing?.id;
            const newPractice: Practice | null = editingId ? null : {
              ...p,
              id: Date.now(),
              applicants: [],
              applicantIds: [],
              attendeeIds: [],
              attendanceTracking: true,
              createdBy: session.id,
            };
            void runTransaction(db, async (transaction) => {
              const clubRef = doc(db, "clubs", "simgunghoe");
              const snapshot = await transaction.get(clubRef);
              if (!snapshot.exists()) throw new Error("습사 정보를 불러오지 못했어요.");
              const current = Array.isArray(snapshot.data().practices) ? snapshot.data().practices as Practice[] : [];
              if (editingId && !current.some((item) => item.id === editingId)) throw new Error("이미 정리된 습사예요.");
              const nextPractices = editingId
                ? current.map((item) => item.id === editingId ? { ...item, ...p, updated: ["습사 정보가 수정되었습니다"] } : item)
                : [...current, newPractice as Practice];
              transaction.set(clubRef, { practices: nextPractices }, { merge: true });
              return nextPractices;
            }).then((nextPractices) => {
              setPractices(nextPractices);
              setShowForm(false);
              setEditing(null);
              notify(editingId ? "습사 내용을 수정했어요" : "새 습사를 등록했어요");
            }).catch((error) => {
              notify(error instanceof Error ? error.message : "습사 일정을 저장하지 못했어요. 다시 시도해주세요");
            });
          }}
        />
      )}
      {deletionTarget && <dialog open className="member-delete-backdrop"><div className="member-delete-dialog" role="document"><h3>{deletionTarget.name} 계정 처리</h3><p>계정 삭제는 탈퇴 통계에 남기지 않아요. 심궁회 탈퇴는 선택한 학기에 탈퇴 기록을 남깁니다.</p><label>탈퇴 학기<select value={deletionTerm} onChange={(event) => setDeletionTerm(event.target.value)}>{Array.from({ length: Math.max(1, termOrder(currentTerm) - termOrder(deletionTarget.joinTerm) + 1) }, (_, index) => { let term = deletionTarget.joinTerm; for (let step = 0; step < index; step += 1) term = nextTerm(term); return term; }).map((term) => <option key={term} value={term}>{term}</option>)}</select></label><div><button disabled={deletionBusy} onClick={() => void confirmDeletion("delete")}>계정 삭제</button><button disabled={deletionBusy} onClick={() => void confirmDeletion("withdraw")}>심궁회 탈퇴</button><button disabled={deletionBusy} onClick={() => setDeletionTarget(null)}>취소</button></div></div></dialog>}
      {toast && <div className="toast">✓ {toast}</div>}
    </main>
  );
}

function ProfilePanel({ member, currentTerm, googleLinked, onLinkGoogle, onClose, onSave, onWithdraw }: {
  member: Member;
  currentTerm: string;
  googleLinked: boolean;
  onLinkGoogle: () => Promise<void>;
  onClose: () => void;
  onSave: (member: Member) => Promise<void>;
  onWithdraw: () => void;
}) {
  const [draft, setDraft] = useState(member);
  const [saving, setSaving] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState("");
  return (
    <dialog open className="modal-back">
      <form className="modal profile-sheet" onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        try { await onSave(draft); } finally { setSaving(false); }
      }}>
        <div className="modal-head">
          <div><p className="eyebrow">내 프로필</p><h2>{member.name}</h2></div>
          <button type="button" onClick={onClose}>×</button>
        </div>
        <div className="profile-body">
          <label>이름<input value={draft.name} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>입부 학기<input value={draft.joinTerm} pattern="[0-9]{2}-[12]" required onChange={(event) => setDraft({ ...draft, joinTerm: event.target.value })} /></label>
          <div className="grade-preview"><span>자동 지정 등급</span><b>{gradeFor(draft.joinTerm, currentTerm)}</b></div>
          <button className="sheet-close" disabled={saving}>{saving ? "저장 중…" : "정보 저장"}</button>
        </div>
        {!googleLinked && <button type="button" className="sheet-close" disabled={linking} onClick={async () => {
          setLinking(true);
          setLinkError("");
          try { await onLinkGoogle(); }
          catch (error) { setLinkError(error instanceof Error ? error.message : "계정 연결에 실패했어요."); }
          finally { setLinking(false); }
        }}>{linking ? "연결 중…" : "Google 계정 연결"}</button>}
        {linkError && <p className="login-error" role="alert">{linkError}</p>}
        <button type="button" className="relinquish withdraw" onClick={onWithdraw}>계정 탈퇴</button>
      </form>
    </dialog>
  );
}

function Participants({
  practice,
  members,
  session,
  attendanceOverrides,
  onToggleAttendance,
  onClose,
}: {
  practice: Practice;
  members: Member[];
  session: Member;
  attendanceOverrides: Record<string, boolean>;
  onToggleAttendance: (memberId: string) => void;
  onClose: () => void;
}) {
  const canCheck = session.grade === "신사" || session.grade === "구사";
  const [openedAt] = useState(Date.now);
  const started = openedAt >= new Date(`${practice.date}T${practice.start}`).getTime();
  const attendeeIds = new Set(practice.attendeeIds || []);
  const rows = practice.applicants.map((name, index) => {
    const member = members.find((item) => item.name === name);
    const overrideKey = member ? `${practice.id}:${member.id}` : "";
    const pending = Boolean(member && Object.prototype.hasOwnProperty.call(attendanceOverrides, overrideKey));
    const attended = member ? (pending ? attendanceOverrides[overrideKey] : attendeeIds.has(member.id)) : false;
    return { name, index, member, attended, pending };
  }).sort((a, b) => Number(a.attended) - Number(b.attended) || a.index - b.index);
  return (
    <dialog open className="modal-back">
      <section className="modal participant-sheet">
        <div className="modal-head">
          <div>
            <p className="eyebrow">{practice.title}</p>
            <h2>참여인원 {practice.applicants.length}명</h2>
          </div>
          <button onClick={onClose}>×</button>
        </div>
        <p className="attendance-guide">{started ? canCheck ? "체크된 회원은 목록 아래로 이동해요." : "신사·구사가 출석을 확인할 수 있어요." : `${practice.start}부터 출석체크가 열려요.`}</p>
        <div className="participant-list">
          {practice.applicants.length ? (
            rows.map(({ name, index, member, attended, pending }) => {
              return (
                <div key={`${name}-${index}`} className={attended ? "attended" : ""}>
                  <span className="avatar">{name[0]}</span>
                  <div>
                    <b>{name}</b>
                    <small>
                      {member ? memberDisplayLabel(member) : "회원"}
                    </small>
                  </div>
                  {started && member ? <label className={`attendance-check ${pending ? "saving" : ""}`}><input type="checkbox" checked={attended} disabled={!canCheck || pending} onChange={() => onToggleAttendance(member.id)} /><span>{pending ? "저장 중" : attended ? "출석" : "확인"}</span></label> : <span>{index + 1}</span>}
                </div>
              );
            })
          ) : (
            <p className="empty-list">아직 신청한 인원이 없어요.</p>
          )}
        </div>
        <button className="sheet-close" onClick={onClose}>
          확인
        </button>
      </section>
    </dialog>
  );
}

function HallOfFameView({ hall, members, onChange }: { hall: HallOfFame; members: Member[]; onChange: (rank: HallRank, name: string, action: "add" | "remove") => Promise<boolean> }) {
  const icons = ["🎉", "👑", "🥉", "🥈", "🥇", "🏆"];
  const captureRef = useRef<HTMLDivElement>(null);
  const [draftNames, setDraftNames] = useState<Partial<Record<HallRank, string>>>({});
  const displayName = (value: string) => members.find((member) => member.id === value)?.name || value;
  const saveImage = async () => {
    if (!captureRef.current) return;
    const { toPng } = await import("html-to-image");
    const dataUrl = await toPng(captureRef.current, { cacheBust: true, pixelRatio: 2, filter: (node) => !(node instanceof HTMLElement && node.classList.contains("hall-admin-control")) });
    const link = document.createElement("a");
    link.download = `심궁회-명예의전당-${new Date().toISOString().slice(0, 10)}.png`;
    link.href = dataUrl;
    link.click();
  };
  const addName = async (rank: HallRank) => {
    const name = (draftNames[rank] || "").trim();
    if (!name) return;
    if (await onChange(rank, name, "add")) setDraftNames((current) => ({ ...current, [rank]: "" }));
  };
  return <section className="content hall-page"><div className="hall-paper" ref={captureRef}><header><h2>명예의 전당</h2></header><div className="hall-records">{hallRanks.map((rank, index) => <article key={rank}><i>{icons[index]}</i><div><b>{rank}</b><p>{hall[rank].length ? hall[rank].map((value, entryIndex) => <span key={`${value}-${entryIndex}`}>{displayName(value)}{<button className="hall-admin-control" aria-label={`${displayName(value)} 삭제`} onClick={() => { if (window.confirm(`${displayName(value)} 항목을 삭제할까요?`)) void onChange(rank, value, "remove"); }}>×</button>}</span>) : <small>아직 기록된 이름이 없어요</small>}</p></div>{<form className="hall-name-add hall-admin-control" onSubmit={(event) => { event.preventDefault(); void addName(rank); }}><input value={draftNames[rank] || ""} onChange={(event) => setDraftNames((current) => ({ ...current, [rank]: event.target.value }))} placeholder="이름 입력" aria-label={`${rank} 이름 입력`} /><button type="submit">추가</button></form>}</article>)}</div><img src="/simkoong-heart.png" alt="" /></div><button className="hall-save-image" onClick={() => void saveImage()}>이미지 저장</button></section>;
}

function Members({ members, currentTerm, onOpenProfile }: {
  members: Member[];
  currentTerm: string;
  onOpenProfile: () => void;
}) {
  return (
    <section className="content">
      <div className="section-head">
        <h2>회원 <span className="member-count">{members.length}명</span></h2>
        <button className="primary compact" onClick={onOpenProfile}>내 정보 수정</button>
      </div>
      <div className="term-setting"><b>현재 학기</b><strong>{currentTerm}</strong></div>
      <div className="member-list">
        {members.map((member) => (
          <div key={member.id}>
            <span className="avatar">{member.name[0]}</span>
            <div><b>{member.name}</b><small>{member.joinTerm} 입부</small></div>
            <span className="grade member-grade">{member.grade}</span>
          </div>
        ))}
      </div>
    </section>
  );
}


const halfHourTimes = Array.from(
  { length: 48 },
  (_, index) =>
    `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`,
);
function TimeSelect({
  name,
  value,
  onChange,
}: {
  name?: string;
  value: string;
  onChange?: (value: string) => void;
}) {
  return onChange ? (
    <select name={name} id={name} value={value} onChange={(e) => onChange(e.target.value)}>
      {halfHourTimes.map((time) => (
        <option key={time}>{time}</option>
      ))}
    </select>
  ) : (
    <select name={name} id={name} defaultValue={value}>
      {halfHourTimes.map((time) => (
        <option key={time}>{time}</option>
      ))}
    </select>
  );
}
const timetableItems = (timetable?: string) => {
  const parsed = (timetable || "")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\d{1,2}:\d{2})\s*(.*)$/);
      return {
        time: match?.[1]?.padStart(5, "0") || "09:00",
        content: match?.[2] || line,
      };
    });
  return parsed.length ? parsed : [{ time: "09:00", content: "" }];
};
function PracticeForm({
  initial,
  nextRegularRound,
  places,
  canManagePlaces,
  onPlaces,
  onClose,
  onSave,
}: {
  initial?: Practice;
  nextRegularRound: number;
  places: string[];
  canManagePlaces: boolean;
  onPlaces: (places: string[]) => void;
  onClose: () => void;
  onSave: (p: Omit<Practice, "id" | "applicants">) => void;
}) {
  const [type, setType] = useState<"regular" | "general" | "competition">(
    initial?.type || "general",
  );
  const [unlimited, setUnlimited] = useState(initial?.capacity === 0);
  const [mandatory, setMandatory] = useState(initial?.mandatory || false);
  const [scheduleItems, setScheduleItems] = useState(() =>
    timetableItems(initial?.timetable),
  );
  const availablePlaces = Array.from(new Set([...places, ...(initial?.place ? [initial.place] : [])]));
  const [selectedPlace, setSelectedPlace] = useState(initial?.place || availablePlaces[0] || "");
  const [showPlaceManager, setShowPlaceManager] = useState(false);
  const [newPlace, setNewPlace] = useState("");
  const localToday = new Date();
  const todayDate = `${localToday.getFullYear()}-${String(localToday.getMonth() + 1).padStart(2, "0")}-${String(localToday.getDate()).padStart(2, "0")}`;
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const base = {
      type,
      title:
        type === "regular"
          ? `정규습사 ${String(f.get("round") || nextRegularRound)}회차`
          : type === "competition"
            ? "대회"
            : "자유 습사",
      date: String(f.get("date")),
      start: String(f.get("start")),
      end: String(f.get("end")),
      place: String(f.get("place")),
      deadline: `${String(f.get("deadlineDate"))}T${String(f.get("deadlineTime"))}`,
      capacity: unlimited ? 0 : Number(f.get("capacity")),
      mandatory,
      note: String(f.get("note")),
      timetable:
        type === "regular"
          ? scheduleItems
              .filter((item) => item.content.trim())
              .map((item) => `${item.time} ${item.content.trim()}`)
              .join("\n")
          : "",
    };
    onSave(
      type === "regular"
        ? {
            ...base,
            round: Number(f.get("round")),
            leader: String(f.get("leader") || "").trim(),
          }
        : base,
    );
  };
  return (
    <dialog open className="modal-back">
      <form className="modal practice-form" onSubmit={submit}>
        <div className="modal-head">
          <div>
            <p className="eyebrow">{initial ? "일정 관리" : "새 일정"}</p>
            <h2>{initial ? "습사 수정" : "습사 등록"}</h2>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <fieldset className="segmented-field">
          <legend>습사 종류</legend>
          <div className="type-select">
            <button
              type="button"
              className={type === "regular" ? "active" : ""}
              onClick={() => setType("regular")}
            >
              정규습사
            </button>
            <button
              type="button"
              className={type === "general" ? "active" : ""}
              onClick={() => setType("general")}
            >
              자유습사
            </button>
            <button
              type="button"
              className={type === "competition" ? "active" : ""}
              onClick={() => setType("competition")}
            >
              대회
            </button>
          </div>
        </fieldset>
        <fieldset className="segmented-field">
          <legend>참여 구분</legend>
          <div className="attendance-select">
            <button
              type="button"
              className={mandatory ? "active required" : ""}
              onClick={() => setMandatory(true)}
            >
              필수 참여
            </button>
            <button
              type="button"
              className={!mandatory ? "active" : ""}
              onClick={() => setMandatory(false)}
            >
              자유 참여
            </button>
          </div>
        </fieldset>
        {type === "regular" && (
          <div className="form-row">
            <label>
              회차
              <input
                name="round"
                type="number"
                min="1"
                defaultValue={initial?.round || nextRegularRound}
              />
            </label>
          </div>
        )}
        <div className="form-row three">
          <label>
            날짜
            <input
              name="date"
              type="date"
              required
              defaultValue={initial?.date || todayDate}
            />
          </label>
          <label htmlFor="start">
            시작
            <TimeSelect name="start" value={initial?.start || "14:00"} />
          </label>
          <label htmlFor="end">
            종료
            <TimeSelect name="end" value={initial?.end || "16:00"} />
          </label>
        </div>
        <div className="form-row">
          <div className="place-field">
            <label>장소<select name="place" required value={selectedPlace} onChange={(event) => setSelectedPlace(event.target.value)}><option value="" disabled>장소를 선택해주세요</option>{availablePlaces.map((place) => <option key={place}>{place}</option>)}</select></label>
            {canManagePlaces && <button type="button" className="place-manage-button" onClick={() => setShowPlaceManager((current) => !current)}>장소 추가</button>}
          </div>
          {type === "regular" && (
            <label>
              인솔자
              <input name="leader" defaultValue={initial?.leader || ""} />
            </label>
          )}
        </div>
        {showPlaceManager && canManagePlaces && <section className="place-manager"><div><input value={newPlace} onChange={(event) => setNewPlace(event.target.value)} placeholder="새 장소 이름" /><button type="button" onClick={() => { const value = newPlace.trim(); if (!value || places.includes(value)) return; onPlaces([...places, value].sort((a, b) => a.localeCompare(b, "ko"))); setSelectedPlace(value); setNewPlace(""); }}>추가</button></div><div className="place-manager-list">{places.map((place) => <span key={place}><b>{place}</b><button type="button" aria-label={`${place} 삭제`} onClick={() => { if (!window.confirm(`${place}을(를) 장소 선택지에서 삭제할까요? 기존 습사 기록은 유지됩니다.`)) return; const next = places.filter((item) => item !== place); onPlaces(next); if (selectedPlace === place) setSelectedPlace(next[0] || ""); }}>×</button></span>)}</div></section>}
        {type === "regular" && (
          <div className="timetable-editor">
            <b>시간별 일정</b>
            {scheduleItems.map((item, index) => (
              <div className="timetable-item" key={index}>
                <TimeSelect
                  value={item.time}
                  onChange={(time) =>
                    setScheduleItems((all) =>
                      all.map((current, i) =>
                        i === index ? { ...current, time } : current,
                      ),
                    )
                  }
                />
                <input
                  value={item.content}
                  onChange={(e) =>
                    setScheduleItems((all) =>
                      all.map((current, i) =>
                        i === index
                          ? { ...current, content: e.target.value }
                          : current,
                      ),
                    )
                  }
                  placeholder="내용 입력"
                />
                {scheduleItems.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setScheduleItems((all) =>
                        all.filter((_, i) => i !== index),
                      )
                    }
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="timetable-add"
              onClick={() =>
                setScheduleItems((all) => [
                  ...all,
                  { time: all.at(-1)?.time || "09:00", content: "" },
                ])
              }
            >
              ＋
            </button>
          </div>
        )}
        <div className="form-row">
          <label>
            신청 마감
            <div className="deadline-inputs">
              <input
                name="deadlineDate"
                type="date"
                required
                defaultValue={initial?.deadline?.slice(0, 10) || todayDate}
              />
              <TimeSelect
                name="deadlineTime"
                value={initial?.deadline?.slice(11, 16) || "23:30"}
              />
            </div>
          </label>
          <label>
            정원
            <input
              name="capacity"
              type="number"
              min="1"
              required={!unlimited}
              disabled={unlimited}
              defaultValue={initial?.capacity || ""}
            />
            <span className="unlimited-check">
              <input
                type="checkbox"
                checked={unlimited}
                onChange={(e) => setUnlimited(e.target.checked)}
              />{" "}
              제한 없음
            </span>
          </label>
        </div>
        <label>
          추가 안내
          <textarea name="note" rows={3} defaultValue={initial?.note || ""} />
        </label>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button className="primary">
            {initial ? "수정 완료" : "등록하기"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
