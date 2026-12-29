// メモリ内データストア（デモモード用）。
// Supabase の環境変数が未設定のときに使われ、起動のたびにデモデータが再生成される。
// 本番では supabase-store.ts が使われるため、このファイルは動作確認専用。

import { randomBytes, randomUUID } from "crypto";
import { hashPassword } from "@/lib/auth/password";
import { addDays, addMonths, jstDayBoundsUtc, monthRange, thisMonthJst, todayJst, weekStartOf } from "@/lib/date";
import { generateAssignments } from "@/lib/shift/assign";
import { currentTargetMonth } from "@/lib/shift/period";
import { buildMonthSchedule, workingDatesOf } from "@/lib/shift/month";
import { DEFAULT_ORG_UNITS } from "@/lib/eni/org";
import { committeesFromTemplates } from "@/lib/eni/committees";
import { ALL_ROOM_KEY, ALL_ROOM_NAME } from "@/lib/chat";
import { summarizeThreads } from "@/lib/ai-shimon/threads";
import type {
  AbsenceReport,
  AiShimonMessage,
  AiShimonThread,
  AppSetting,
  PushSubscriptionRow,
  PushPreference,
  AppointmentPatch,
  AssignmentStatus,
  Attendance,
  AttendanceInput,
  Broadcast,
  CashReport,
  CashReportInput,
  ChatMember,
  ChatMessage,
  ChatMessageInput,
  ChatReaction,
  ChatAcknowledgement,
  ChatRoom,
  Committee,
  CounselingInvite,
  CounselingResponse,
  CounselingStatus,
  Customer,
  DailyPlan,
  DailyPlanFields,
  DailyReport,
  DailyReportInput,
  DataStore,
  DayoffInput,
  DayoffRequest,
  EniReport,
  EniReportComment,
  CompanyEvent,
  ExecNoticeCheck,
  IdealSchedule,
  ManagerRoutine,
  ManagerRoutineCheck,
  Meeting,
  MeetingTask,
  NewShiftAssignment,
  NextAppointment,
  OrderRequest,
  OrderStatus,
  AssistantSetting,
  OrgMember,
  OrgUnit,
  PracticePair,
  PracticeRecord,
  RoutineCycle,
  ScheduleOverride,
  SchedulePreset,
  ShiftAssignment,
  ShiftPreference,
  ShiftRequest,
  ShiftRequestMonth,
  ShiftRules,
  Staff,
  StaffInput,
  StaffTask,
  StaffWithSecret,
  Store,
  StoreCalendarDay,
  TaskCompletion,
  TaskKind,
  TaskType,
  ThanksComment,
  ThanksLike,
  ThanksPost,
  WorkPatternDay,
  ViewLog,
  DailyWord,
  DailyWordShown,
  DailyReportComment,
  AppNotification,
  AppointmentNoticeKind,
  AppointmentNoticeLog,
  DailyBrief,
  ChatMessageMeta,
} from "@/lib/data/types";

interface MockDb {
  stores: Store[];
  staff: (StaffWithSecret & { passwordHash: string })[];
  /** 生年月日（スタッフID → "YYYY-MM-DD"）。Staff には入れない（一覧を渡す画面から見えないように） */
  staffBirthDates: Record<string, string>;
  customers: Customer[];
  counseling: CounselingResponse[];
  counselingInvites: CounselingInvite[];
  reports: DailyReport[];
  cashReports: CashReport[];
  attendances: Attendance[];
  appointments: NextAppointment[];
  broadcasts: Broadcast[];
  shiftRules: ShiftRules;
  shiftRequestMonths: ShiftRequestMonth[];
  shiftRequests: ShiftRequest[];
  shiftAvailableStores: { staffId: string; targetMonth: string; storeId: string }[];
  shiftAssignments: ShiftAssignment[];
  workPatterns: WorkPatternDay[];
  dayoffRequests: DayoffRequest[];
  scheduleOverrides: ScheduleOverride[];
  storeCalendarDays: StoreCalendarDay[];
  eniReports: (EniReport & { kind: "stylist" | "weekly" })[];
  practiceRecords: PracticeRecord[];
  practicePairs: PracticePair[];
  meetings: Meeting[];
  meetingTasks: MeetingTask[];
  orgUnits: OrgUnit[];
  orgMembers: OrgMember[];
  assistantSettings: AssistantSetting[];
  absenceReports: AbsenceReport[];
  orderRequests: OrderRequest[];
  dailyPlans: DailyPlan[];
  idealSchedules: IdealSchedule[];
  schedulePresets: SchedulePreset[];
  staffTasks: StaffTask[];
  taskCompletions: TaskCompletion[];
  execNoticeChecks: ExecNoticeCheck[];
  chatRooms: (ChatRoom & { dmKey: string })[];
  chatMembers: ChatMember[];
  chatMessages: ChatMessage[];
  chatReactions: ChatReaction[];
  chatAcknowledgements: ChatAcknowledgement[];
  aiShimonMessages: AiShimonMessage[];
  committees: Committee[];
  managerRoutines: ManagerRoutine[];
  managerRoutineChecks: ManagerRoutineCheck[];
  appSettings: AppSetting[];
  pushSubscriptions: PushSubscriptionRow[];
  pushPreferences: PushPreference[];
  thanksPosts: ThanksPost[];
  thanksLikes: ThanksLike[];
  thanksComments: ThanksComment[];
  eniReportComments: EniReportComment[];
  companyEvents: CompanyEvent[];
  viewLogs: ViewLog[];
  dailyWords: DailyWord[];
  dailyWordShown: DailyWordShown[];
  dailyReportComments: DailyReportComment[];
  appNotifications: AppNotification[];
  appointmentNoticeLogs: AppointmentNoticeLog[];
  dailyBriefs: DailyBrief[];
}

/**
 * 毎日の業務の初期値（本番は supabase/schema.sql の初期データと同じ内容）。
 *  ・幹部（店長・副店長）…… デイリーの6項目は運用で必ず回すもの（口コミ返信・カルテ記入は2026-11に追加）。
 *    ウィークリー・マンスリーは例として入れておき、実際の運用に合わせて幹部メニューから追加・編集してもらう。
 *  ・スタイリスト ………… 一人ひとりの毎日の業務（2026-11に追加）
 */
const DEFAULT_MANAGER_ROUTINES: Omit<ManagerRoutine, "id">[] = [
  { title: "公式LINEチェック", cycle: "daily", note: "返信もれ・予約の問い合わせが残っていないか", sortOrder: 10, isActive: true, audience: "exec" },
  { title: "労務管理（早退・遅刻・欠勤など）", cycle: "daily", note: "当日の勤怠のズレを把握し、必要なら申し送りする", sortOrder: 20, isActive: true, audience: "exec" },
  { title: "レジ締め・エクセルの入力の確認", cycle: "daily", note: "現金残高とエクセルの数字が合っているか", sortOrder: 30, isActive: true, audience: "exec" },
  { title: "日報・週報の入力・確認", cycle: "daily", note: "全員の提出状況を見て、未提出には声をかける", sortOrder: 40, isActive: true, audience: "exec" },
  { title: "口コミ返信チェック", cycle: "daily", note: "新しい口コミに返信もれがないか", sortOrder: 50, isActive: true, audience: "exec" },
  { title: "カルテ記入チェック", cycle: "daily", note: "その日のお客様のカルテが全員ぶん記入されているか", sortOrder: 60, isActive: true, audience: "exec" },
  { title: "シフトの提出状況の確認", cycle: "weekly", note: "翌月分の希望休・シフト希望がそろっているか", sortOrder: 10, isActive: true, audience: "exec" },
  { title: "材料の在庫チェック・発注", cycle: "weekly", note: "切らしそうな商材がないか", sortOrder: 20, isActive: true, audience: "exec" },
  { title: "月次の数字のまとめ・共有", cycle: "monthly", note: "売上・客数・次回予約率を幹部会議で共有する", sortOrder: 10, isActive: true, audience: "exec" },
  { title: "スタッフ全員との1on1の実施確認", cycle: "monthly", note: "今月まだ話せていない人がいないか", sortOrder: 20, isActive: true, audience: "exec" },
  { title: "カルテ記入チェック", cycle: "daily", note: "担当したお客様のカルテを記入したか", sortOrder: 10, isActive: true, audience: "stylist" },
  { title: "営業フィードバック", cycle: "daily", note: "営業後のフィードバック（良かったこと・次に活かすこと）をしたか", sortOrder: 20, isActive: true, audience: "stylist" },
];

/** JSTの日時（時・分）をUTCのDateにする（デモデータ生成用） */
function jstAt(dateStr: string, hour: number, minute = 0): Date {
  const { start } = jstDayBoundsUtc(dateStr);
  return new Date(start.getTime() + (hour * 60 + minute) * 60 * 1000);
}

/** シフト表の1マス（時間・メモの省略を空文字で埋める） */
function toMockAssignment(
  input: NewShiftAssignment & { targetMonth: string; status: AssignmentStatus }
): ShiftAssignment {
  return {
    id: randomUUID(),
    targetMonth: input.targetMonth,
    date: input.date,
    staffId: input.staffId,
    storeId: input.storeId,
    shiftType: input.shiftType,
    status: input.status,
    startTime: input.startTime ?? "",
    endTime: input.endTime ?? "",
    note: input.note ?? "",
  };
}

function seed(): MockDb {
  const today = todayJst();
  const month = thisMonthJst();
  const prevMonth = addMonths(month, -1);

  // TODO: 店舗情報は仮値（店名・住所・緯度経度とも）。正式な値に差し替える
  const stores: Store[] = [
    {
      id: "store-1",
      name: "EREYS 渋谷本店",
      address: "東京都渋谷区道玄坂1-2-3（仮）",
      lat: 35.658034,
      lng: 139.701636,
      gpsRadiusM: 100,
      attendanceEnabled: true,
      closedWeekdays: [],
      monthlyDaysOff: 0,
    },
    {
      id: "store-2",
      name: "EREYS 表参道店",
      address: "東京都港区北青山3-4-5（仮）",
      lat: 35.665498,
      lng: 139.712135,
      gpsRadiusM: 100,
      attendanceEnabled: true,
      closedWeekdays: [],
      monthlyDaysOff: 0,
    },
    {
      id: "store-3",
      name: "EREYS 恵比寿店",
      address: "東京都渋谷区恵比寿1-6-7（仮）",
      lat: 35.646691,
      lng: 139.710106,
      gpsRadiusM: 100,
      attendanceEnabled: true,
      closedWeekdays: [],
      monthlyDaysOff: 0,
    },
    // ENi（ヘアサロン）の店舗。ENiのスタッフはここに所属（シフトの店舗の絞り込みの確認用）
    {
      id: "store-4",
      name: "ENi 自由が丘店",
      address: "東京都目黒区自由が丘1-14-14（仮）",
      lat: 35.608614,
      lng: 139.670152,
      gpsRadiusM: 100,
      attendanceEnabled: true,
      // 月曜定休・定休日を含めて1人8休（シフトのカレンダーと「休みの数で作る」の確認用）
      closedWeekdays: [1],
      monthlyDaysOff: 8,
    },
  ];
  const store = stores[0]; // 本店（勤怠・リマインドの既定店舗）

  const staff: StaffWithSecret[] = [
    {
      id: "staff-admin",
      storeId: store.id,
      name: "相川 恵",
      loginId: "admin",
      role: "admin",
      jobType: "",
      rank: "",
      isExecutive: true,
      // デモでは管理者を代表にして、AIしもんの「みんなの相談」を確認できるようにする
      isOwner: true,
      mission: "",
      tiers: 1,
      themeColor: "",
      fixedOvertimeHours: 20,
      isActive: true,
      managedStoreIds: [],
      nickname: "",
      passwordHash: hashPassword("admin1234"),
    },
    {
      id: "staff-1",
      storeId: store.id,
      name: "佐藤 美咲",
      loginId: "misaki",
      role: "staff",
      jobType: "",
      rank: "",
      isExecutive: false,
      isOwner: false,
      mission: "",
      tiers: 1,
      themeColor: "",
      // デモで残業超過アラートの動作が見えるよう、あえて少なめに設定している
      fixedOvertimeHours: 10,
      isActive: true,
      managedStoreIds: [],
      nickname: "",
      passwordHash: hashPassword("staff1234"),
    },
    {
      id: "staff-2",
      storeId: store.id,
      name: "田中 凛",
      loginId: "rin",
      role: "staff",
      jobType: "",
      rank: "",
      isExecutive: false,
      isOwner: false,
      mission: "",
      tiers: 1,
      themeColor: "",
      fixedOvertimeHours: 20,
      isActive: true,
      managedStoreIds: [],
      nickname: "",
      passwordHash: hashPassword("staff1234"),
    },
    // 店舗の管理者（イーリスを見る管理者のデモ）。判定は名前ではなく、ロール（manager）と担当店舗で行う
    {
      id: "staff-manager",
      storeId: store.id,
      name: "森 さくら",
      loginId: "manager",
      role: "manager",
      jobType: "",
      rank: "",
      isExecutive: false,
      isOwner: false,
      mission: "",
      tiers: 1,
      themeColor: "",
      fixedOvertimeHours: 20,
      isActive: true,
      managedStoreIds: stores.filter((st) => st.name.includes("EREYS")).map((st) => st.id),
      nickname: "",
      passwordHash: hashPassword("staff1234"),
    },
    // ENi（ヘアサロン）デモ用スタッフ：スタイリスト2名（1名は幹部）＋アシスタント2名
    ...(
      [
        [
          "staff-3",
          "山本 大輝",
          "daiki",
          "stylist",
          "",
          true,
          "理念の体現者。ENiの想いを伝え続け、幹部候補を育成する。全ての目標の進捗と実行に責任を持つ執行責任者。",
          2,
        ],
        [
          "staff-4",
          "中島 結菜",
          "yuina",
          "stylist",
          "",
          false,
          "現場の要であるアシスタントを統括。率先垂範モデルとして、サロンワーク・接客・技術・価値観の教育と底上げを行う。",
          2,
        ],
        ["staff-5", "小林 蒼", "aoi", "assistant", "first", false, "", 1],
        ["staff-6", "藤田 ひかり", "hikari", "assistant", "middle", false, "", 1],
      ] as [
        string,
        string,
        string,
        "stylist" | "assistant",
        "" | "first" | "middle" | "final",
        boolean,
        string,
        number,
      ][]
    ).map(
      ([id, name, loginId, jobType, rank, isExecutive, mission, tiers]): StaffWithSecret => ({
        id,
        storeId: "store-4",
        name,
        loginId,
        role: "staff",
        jobType,
        rank,
        isExecutive,
        isOwner: false,
        mission,
        tiers,
        themeColor: "",
        fixedOvertimeHours: 20,
        isActive: true,
        managedStoreIds: [],
        // 呼び名（シフトのカレンダーに出る名前）。本番は管理者がマスタ設定で入れる
        nickname: ({ "staff-3": "だいき", "staff-4": "ゆいな", "staff-5": "あおい", "staff-6": "ひかり" } as Record<string, string>)[id] ?? "",
        passwordHash: hashPassword("staff1234"),
      })
    ),
  ];

  const customers: Customer[] = [
    { id: "cust-1", lineUserId: "mock-user-1", fullName: "高橋 ゆい", phone: "09011112222", createdAt: jstAt(addDays(today, -20), 12) },
    { id: "cust-2", lineUserId: "mock-user-2", fullName: "鈴木 あや", phone: "08033334444", createdAt: jstAt(addDays(today, -10), 15) },
    { id: "cust-3", lineUserId: "mock-user-3", fullName: "伊藤 まな", phone: "", createdAt: jstAt(addDays(today, -1), 18) },
    // 店舗が先に入れた「LINE未連携」のお客様（ホットペッパーの予約）。同じ電話番号の cust-2 と「つなぐ候補」になる
    { id: "cust-4", lineUserId: null, fullName: "鈴木 あや", phone: "08033334444", createdAt: jstAt(addDays(today, -2), 11) },
  ];

  const counseling: CounselingResponse[] = [
    {
      id: "cr-1",
      customerId: "cust-1",
      answers: {
        menu: ["まつげエクステ"],
        full_name: "高橋 ゆい",
        furigana: "タカハシ ユイ",
        birthday: "1995-04-12",
        gender: "女性",
        phone: "090-1111-2222",
        know_source: ["ホットペッパービューティー"],
        allergy: "なし",
        pregnant: "いいえ",
        contact_lens: "ソフト",
        eye_sensitivity: "普通",
        lash_ext_experience: "はい（3回目以上）",
        lash_perm_experience: "いいえ",
        eye_surgery: ["ない"],
        patch_test: "いいえ",
        bridal: "いいえ",
        lash_image_ext: ["ナチュラル", "たれ目"],
        remarks: "",
        consent_agreed: true,
      },
      status: "confirmed",
      submittedAt: jstAt(addDays(today, -20), 12, 30),
      confirmedBy: "staff-1",
      confirmedAt: jstAt(addDays(today, -20), 13),
    },
    {
      id: "cr-2",
      customerId: "cust-3",
      answers: {
        menu: ["眉（アイブロウ）"],
        full_name: "伊藤 まな",
        furigana: "イトウ マナ",
        birthday: "2000-09-01",
        gender: "女性",
        phone: "080-3333-4444",
        know_source: ["Instagram"],
        allergy: "あり",
        allergy_detail: ["金属"],
        pregnant: "いいえ",
        skin_type: "敏感",
        skin_trouble: "なし",
        wax_experience: "なし",
        brow_self_care: ["毛抜き", "カット"],
        brow_image: "平行眉にしたい。左右差が気になる。",
        remarks: "金属アレルギーがあります",
        consent_agreed: true,
      },
      status: "pending",
      submittedAt: jstAt(today, 9, 30),
      confirmedBy: null,
      confirmedAt: null,
    },
  ];

  // 日報のデモデータ：前月1ヶ月分＋当月今日まで（2スタッフ分）
  const reports: DailyReport[] = [];
  const pushReports = (staffId: string, dateStr: string, i: number) => {
    const newClients = (i * 7 + (staffId === "staff-1" ? 3 : 5)) % 4; // 0〜3人
    const repeatClients = ((i * 5 + 2) % 4) + 1; // 1〜4人
    const total = newClients + repeatClients;
    const nextBookings = Math.min(total, (i + (staffId === "staff-1" ? 1 : 2)) % (total + 1));
    reports.push({
      id: randomUUID(),
      staffId,
      reportDate: dateStr,
      newClients,
      repeatClients,
      nextBookings,
      serviceSales: total * 6500 + (i % 3) * 1000,
      optionSales: (i % 4) * 1100,
      retailSales: i % 5 === 0 ? 3300 : 0,
      memo: i % 9 === 0 ? "リピーター様からご紹介の予約あり" : "",
      goodPoint: i % 6 === 0 ? "目元の仕上がりをとても喜んでいただけました" : "",
      improvement: i % 8 === 0 ? "次回は施術前の説明をもう少し丁寧に" : "",
      message: i % 10 === 0 ? "今日もありがとうございました" : "",
    });
  };
  for (const s of ["staff-1", "staff-2"]) {
    // 前月：1日〜月末（火曜定休の想定で週1日休み）
    for (let d = `${prevMonth}-01`, i = 0; d.slice(0, 7) === prevMonth; d = addDays(d, 1), i++) {
      if (i % 7 === 2) continue; // 定休日
      pushReports(s, d, i);
    }
    // 当月：1日〜昨日まで
    for (let d = `${month}-01`, i = 0; d < today; d = addDays(d, 1), i++) {
      if (i % 7 === 2) continue;
      pushReports(s, d, i + 3);
    }
  }

  // レジ締め（現金管理）のデモデータ：本店の直近1週間分
  const cashReports: CashReport[] = [];
  for (let i = 7; i >= 1; i--) {
    const d = addDays(today, -i);
    if (d.slice(0, 7) !== month && d.slice(0, 7) !== prevMonth) continue;
    const cashSales = 18000 + (i % 3) * 4500;
    const changeFund = 30000; // おつり準備金は3万円で固定運用の想定
    cashReports.push({
      id: randomUUID(),
      storeId: "store-1",
      reportDate: d,
      cashSales,
      registerBalance: changeFund + cashSales,
      movedToSafe: cashSales,
      changeFund,
      safeBalance: 50000 + cashSales * (8 - i),
      bankDeposit: i === 3 ? 120000 : 0, // 週1回まとめて銀行へ預入の想定
      memo: i === 3 ? "銀行預入（週次）" : "",
      createdBy: "staff-admin",
      updatedAt: jstAt(d, 20, 30),
    });
  }

  // 勤怠のデモデータ：当月の営業日（今日まで）に出退勤
  const attendances: Attendance[] = [];
  for (const s of ["staff-1", "staff-2"]) {
    for (let d = `${month}-01`, i = 0; d <= today; d = addDays(d, 1), i++) {
      if (i % 7 === 2) continue;
      const inAt = jstAt(d, 9, s === "staff-1" ? 52 : 55);
      // staff-1 は残業多めにして超過アラートの動作確認ができるようにする
      const outAt = jstAt(d, s === "staff-1" ? 19 : 18, s === "staff-1" ? 45 : 5);
      attendances.push({
        id: randomUUID(),
        staffId: s,
        storeId: store.id,
        punchType: "in",
        punchedAt: inAt,
        lat: 35.6581,
        lng: 139.7017,
        distanceM: 12,
        isValid: true,
      });
      if (d !== today) {
        attendances.push({
          id: randomUUID(),
          staffId: s,
          storeId: store.id,
          punchType: "out",
          punchedAt: outAt,
          lat: 35.65805,
          lng: 139.70165,
          distanceM: 8,
          isValid: true,
        });
      }
    }
  }

  // 次回予約：明日（リマインド対象）と来週（1週間前案内の対象）
  const appointments: NextAppointment[] = [
    {
      id: "appt-1",
      customerId: "cust-1",
      scheduledAt: jstAt(addDays(today, 1), 14),
      staffId: "staff-1",
      status: "scheduled",
      requestedNewAt: null,
      changeNote: "",
      reminderSentAt: null,
      preReminderSentAt: jstAt(addDays(today, -6), 10),
      createdAt: jstAt(addDays(today, -7), 13),
    },
    {
      id: "appt-2",
      customerId: "cust-2",
      scheduledAt: jstAt(addDays(today, 7), 11),
      staffId: null,
      status: "scheduled",
      requestedNewAt: null,
      changeNote: "",
      reminderSentAt: null,
      preReminderSentAt: null,
      createdAt: jstAt(addDays(today, -3), 16),
    },
    {
      id: "appt-3",
      customerId: "cust-4",
      scheduledAt: jstAt(addDays(today, 3), 15),
      staffId: "staff-2",
      status: "scheduled",
      requestedNewAt: null,
      changeNote: "",
      reminderSentAt: null,
      preReminderSentAt: null,
      createdAt: jstAt(addDays(today, -2), 11),
    },
  ];

  // ---- 出勤予定のもと（基本パターン＋希望休）のデモデータ ----
  // EREYS：staff-1=火〜日 10:00-19:00（月曜定休）、staff-2=火〜金 10:00-16:30（金曜は12:00-16:30）
  // ENi  ：スタイリスト＝火〜日 10:00-20:00、アシスタント＝火〜日 9:30-19:30（月曜定休）
  // 管理者（相川）はパターンなし＝シフトの自動作成の対象外（表には出るが、作成には入らない）
  const workPatterns: WorkPatternDay[] = [];
  const addPattern = (staffId: string, working: (wd: number) => [string, string] | null) => {
    for (let wd = 0; wd <= 6; wd++) {
      const t = working(wd);
      workPatterns.push({ staffId, weekday: wd, isWorking: t !== null, startTime: t?.[0] ?? "", endTime: t?.[1] ?? "" });
    }
  };
  addPattern("staff-1", (wd) => (wd !== 1 ? ["10:00", "19:00"] : null));
  addPattern("staff-2", (wd) => (wd >= 2 && wd <= 5 ? [wd === 5 ? "12:00" : "10:00", "16:30"] : null));
  for (const id of ["staff-3", "staff-4"]) addPattern(id, (wd) => (wd !== 1 ? ["10:00", "20:00"] : null));
  for (const id of ["staff-5", "staff-6"]) addPattern(id, (wd) => (wd !== 1 ? ["09:30", "19:30"] : null));

  // シフトのルール（3ヶ月先の分を、その3ヶ月前の5日までに出す＝9月5日までに12月分）
  const shiftRules: ShiftRules = {
    maxConsecutiveDays: 5,
    minStaffPerStoreDay: 2,
    requestDeadlineDay: 5,
    requestLeadMonths: 3,
  };
  // 募集中の月（スタッフが今出す月）と、締切を過ぎて今つくる月
  const openMonth = currentTargetMonth(shiftRules, today);
  const buildMonth = addMonths(openMonth, -1);
  const dayIn = (m: string, day: number) => {
    const last = Number(monthRange(m).to.slice(8));
    return `${m}-${String(Math.min(day, last)).padStart(2, "0")}`;
  };
  /** その月の第n◯曜日（weekday: 0=日〜6=土）。いつも出勤する曜日に希望休を入れるため */
  const nthWeekday = (m: string, weekday: number, n: number) => {
    const first = new Date(`${m}-01T00:00:00Z`).getUTCDay();
    return dayIn(m, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
  };

  // 希望休：今月（公開済みのシフトにも印が出る）・つくる月（4人が提出）・募集中の月（2人が提出）
  const dayoffRequests: DayoffRequest[] = [];
  const addDayoff = (staffId: string, date: string, reason = "", paidLeave = false) =>
    dayoffRequests.push({ id: randomUUID(), staffId, date, reason, paidLeave, createdAt: jstAt(today, 9) });
  // 曜日は、それぞれのいつもの出勤日に合わせる（田中さんは火〜金、ほかの人は火〜日）
  addDayoff("staff-2", nthWeekday(month, 3, 2), "通院", false);
  addDayoff("staff-4", nthWeekday(month, 5, 3), "家族の予定", true);
  addDayoff("staff-1", nthWeekday(buildMonth, 6, 1), "友人の結婚式", true);
  addDayoff("staff-1", nthWeekday(buildMonth, 0, 1));
  addDayoff("staff-2", nthWeekday(buildMonth, 3, 2), "通院");
  // 同じ日にスタイリスト2人の希望休が重なる例（理由を見て決める）
  addDayoff("staff-3", nthWeekday(buildMonth, 2, 2), "セミナー参加");
  addDayoff("staff-4", nthWeekday(buildMonth, 2, 2), "子どもの行事", true);
  addDayoff("staff-5", nthWeekday(buildMonth, 3, 3));
  addDayoff("staff-2", nthWeekday(openMonth, 4, 1), "家族旅行", true);
  addDayoff("staff-2", nthWeekday(openMonth, 5, 1), "家族旅行", true);

  // ---- ENi（ヘアサロン）のデモデータ ----
  const eniReports: (EniReport & { kind: "stylist" | "weekly" })[] = [
    {
      id: "eni-report-1",
      kind: "stylist",
      staffId: "staff-3",
      periodKey: addDays(today, -1),
      answers: {
        client_count: 8,
        service_minutes: 360,
        utilization: 75, // 360分 ÷ 480分（8時間）
        new_clients: 2,
        service_sales: 68000,
        retail_sales: 8800,
        next_bookings: 6,
        rebook_rate: 75,
        good_point: "ハイライトの提案がお客様にとても好評だった",
        self_issue: "施術の合間の声かけをもう少し増やしたい",
        improve_idea: "似合わせのカウンセリングをもっと言語化したい",
        onsite_notice: "受付の動線が混雑時に詰まりやすい",
        staff_share: "新人には仕上げのブロー時にお客様の要望をもう一度確認するよう共有した",
      },
      comment: "",
      commentedBy: null,
      updatedAt: jstAt(addDays(today, -1), 20),
    },
    // アシスタントの週報（今週ぶん。週報の閲覧状況の確認用）
    {
      id: "eni-weekly-1",
      kind: "weekly",
      staffId: "staff-5",
      periodKey: weekStartOf(today),
      answers: {
        _rank: "first",
        practice_hours: 6,
        sns_hours: 2,
        other_hours: 1,
        watched_by: "山本さん2回",
        done_well: "ワインディングを時間内に巻き切れた",
        struggle: "ブローの面がまだ揃わない",
        next_goal: "ブロー練習を3回、モデル1名",
      },
      comment: "",
      commentedBy: null,
      updatedAt: jstAt(today, 9),
    },
    {
      id: "eni-weekly-2",
      kind: "weekly",
      staffId: "staff-6",
      periodKey: weekStartOf(today),
      answers: {
        _rank: "middle",
        practice_hours: 4,
        sns_hours: 3,
        other_hours: 1,
        model_count: 1,
        sns_posts: 3,
        done_well: "モデルさんに次回も来たいと言ってもらえた",
        next_goal: "SNS投稿を週4本",
      },
      comment: "",
      commentedBy: null,
      updatedAt: jstAt(today, 10),
    },
  ];
  const practicePairs: PracticePair[] = [
    { id: randomUUID(), targetMonth: month, memberStaffId: "staff-5", partnerStaffId: "staff-3" },
    { id: randomUUID(), targetMonth: month, memberStaffId: "staff-6", partnerStaffId: "staff-4" },
  ];
  const practiceRecords: PracticeRecord[] = [
    {
      id: randomUUID(),
      staffId: "staff-5",
      practiceDate: addDays(today, -2),
      minutes: 60,
      partnerStaffId: "staff-3",
      partnerName: "",
      content: "ワインディング",
      createdAt: jstAt(addDays(today, -2), 21),
    },
    {
      id: randomUUID(),
      staffId: "staff-5",
      practiceDate: addDays(today, -1),
      minutes: 90,
      partnerStaffId: "staff-3",
      partnerName: "",
      content: "ブロー",
      createdAt: jstAt(addDays(today, -1), 21),
    },
    {
      id: randomUUID(),
      staffId: "staff-6",
      practiceDate: addDays(today, -1),
      minutes: 30,
      partnerStaffId: null,
      partnerName: "モデル 花田さん",
      content: "カラー塗布",
      createdAt: jstAt(addDays(today, -1), 21),
    },
  ];
  const meetings: Meeting[] = [
    {
      id: randomUUID(),
      meetingType: "1on1",
      committee: "",
      title: "",
      agenda: "",
      meetingDate: addDays(today, -3),
      startTime: "13:00",
      hostStaffId: "staff-3",
      guestStaffId: "staff-5",
      participants: [],
      minutesText: "",
      minutesPhoto: "",
      minutesFile: "",
      minutesFileName: "",
      minutesAi: false,
      minutesDone: false, // 議事録が未提出のデモ（一覧で赤く出る）
      createdBy: "staff-3",
      createdAt: jstAt(addDays(today, -5), 10),
    },
    {
      id: randomUUID(),
      meetingType: "all",
      committee: "all",
      title: "月初 全体ミーティング",
      agenda: "・幹部mtgの共有事項\n・理念の再浸透\n・各チームが話したいこと",
      meetingDate: addDays(today, 4),
      startTime: "09:30",
      hostStaffId: "staff-3",
      guestStaffId: null,
      participants: ["staff-3", "staff-4", "staff-5", "staff-6"],
      minutesText: "",
      minutesPhoto: "",
      minutesFile: "",
      minutesFileName: "",
      minutesAi: false,
      minutesDone: false,
      createdBy: "staff-4",
      createdAt: jstAt(addDays(today, -2), 12),
    },
  ];
  // 議事録から整理したタスク（デモ：全体MTGの宿題を1件だけ入れておく）
  const meetingTasks: MeetingTask[] = [
    {
      id: randomUUID(),
      meetingId: meetings[1].id,
      title: "秋のキャンペーンPOPのラフを作る",
      assigneeStaffId: "staff-4",
      assigneeName: "中島 結菜",
      dueDate: addDays(today, 7),
      done: false,
      sortOrder: 0,
      createdAt: jstAt(addDays(today, -2), 12),
    },
  ];
  // 組織図（シナジーマップ）のチーム所属。キーは lib/eni/org.ts の ORG_TEAMS と対応
  const orgMembers: OrgMember[] = (
    [
      ["exec", "staff-3", "リーダー"],
      ["exec", "staff-4", ""],
      ["education", "staff-3", "リーダー"],
      ["education", "staff-4", ""],
      ["pr_sns", "staff-4", "リーダー"],
      ["pr_sns", "staff-6", ""],
      ["pr_recruit", "staff-3", "リーダー"],
      ["materials", "staff-4", "リーダー"],
      ["materials", "staff-5", ""],
      ["assistant", "staff-5", "リーダー"],
      ["assistant", "staff-6", ""],
    ] as [string, string, string][]
  ).map(([teamKey, staffId, roleLabel], i) => ({
    id: randomUUID(),
    teamKey,
    staffId,
    roleLabel,
    sortOrder: i,
  }));
  const absenceReports: AbsenceReport[] = [
    {
      id: randomUUID(),
      staffId: "staff-6",
      absenceDate: addDays(today, -4),
      kind: "early_leave",
      hours: 2,
      reason: "体調不良（発熱）のため早退",
      reportedBy: "staff-4",
      createdAt: jstAt(addDays(today, -4), 15),
    },
  ];
  const orderRequests: OrderRequest[] = [
    {
      id: randomUUID(),
      staffId: "staff-5",
      category: "wig",
      itemName: "カットウィッグ（レディース）",
      quantity: 2,
      note: "国家試験の練習用",
      supplierUrl: "https://www.beauty-garage.co.jp/",
      status: "requested",
      createdAt: jstAt(addDays(today, -1), 9),
      updatedAt: jstAt(addDays(today, -1), 9),
    },
  ];

  // ---- タスク管理のデモデータ ----
  const staffTasks: StaffTask[] = [
    {
      id: "task-1",
      taskType: "routine",
      kind: "routine",
      title: "インスタのストーリーを1本投稿",
      note: "サロンワークの様子・ビフォーアフターなど",
      assigneeStaffId: "staff-3",
      createdBy: "staff-3",
      dueDate: "",
      repeat: "daily",
      repeatDays: [],
      status: "open",
      doneAt: null,
      createdAt: jstAt(addDays(today, -14), 9),
      updatedAt: jstAt(addDays(today, -14), 9),
    },
    {
      id: "task-2",
      taskType: "task",
      kind: "request",
      title: "来月のポップ（春キャンペーン）を作成",
      note: "A4サイズ・レジ横用。先月のデータはドライブにあります",
      assigneeStaffId: "staff-5",
      createdBy: "staff-3",
      dueDate: addDays(today, 3),
      repeat: "",
      repeatDays: [],
      status: "open",
      doneAt: null,
      createdAt: jstAt(addDays(today, -2), 13),
      updatedAt: jstAt(addDays(today, -2), 13),
    },
    {
      id: "task-3",
      taskType: "task",
      kind: "exec",
      title: "採用媒体の原稿を更新する",
      note: "新しい店内写真に差し替え。文言は幹部会議で決めた案で",
      assigneeStaffId: "staff-4",
      createdBy: "staff-3",
      dueDate: addDays(today, -1),
      repeat: "",
      repeatDays: [],
      status: "in_progress",
      doneAt: null,
      createdAt: jstAt(addDays(today, -7), 10),
      updatedAt: jstAt(addDays(today, -3), 10),
    },
    {
      id: "task-4",
      taskType: "routine",
      kind: "exec",
      title: "月次の数字まとめを共有",
      note: "売上・新規・次回予約率をスプレッドシートに",
      assigneeStaffId: "staff-3",
      createdBy: "staff-3",
      dueDate: "",
      repeat: "monthly",
      repeatDays: [1],
      status: "open",
      doneAt: null,
      createdAt: jstAt(addDays(today, -30), 9),
      updatedAt: jstAt(addDays(today, -30), 9),
    },
  ];

  // ---- 毎日の業務（幹部のルーティン業務／スタイリストの毎日の業務）のデモデータ ----
  // ENi 自由が丘店の今日の分を一部だけ済ませておく（店舗ごと・人ごとの見え方の確認用）
  const managerRoutines: ManagerRoutine[] = DEFAULT_MANAGER_ROUTINES.map((r) => ({ id: randomUUID(), ...r }));
  const routineByTitle = (title: string, audience: ManagerRoutine["audience"]) =>
    managerRoutines.find((r) => r.title === title && r.audience === audience)!;
  const managerRoutineChecks: ManagerRoutineCheck[] = [
    {
      id: randomUUID(),
      routineId: routineByTitle("公式LINEチェック", "exec").id,
      periodKey: today,
      staffId: "staff-3",
      subjectKey: "store-4",
      storeId: "store-4",
      checkedAt: jstAt(today, 10, 5),
    },
    {
      id: randomUUID(),
      routineId: routineByTitle("カルテ記入チェック", "stylist").id,
      periodKey: today,
      staffId: "staff-4",
      subjectKey: "staff-4",
      storeId: "store-4",
      checkedAt: jstAt(today, 19, 30),
    },
  ];

  // ---- トークルームのデモデータ ----
  const chatRooms: (ChatRoom & { dmKey: string })[] = [
    {
      id: "room-all",
      name: ALL_ROOM_NAME,
      isGroup: true,
      dmKey: "",
      roomKey: ALL_ROOM_KEY,
      createdBy: "staff-3",
      createdAt: jstAt(addDays(today, -30), 9),
    },
    {
      id: "room-dm-1",
      name: "",
      isGroup: false,
      dmKey: "dm:staff-3:staff-4",
      roomKey: "",
      createdBy: "staff-3",
      createdAt: jstAt(addDays(today, -10), 9),
    },
  ];
  const chatMembers: ChatMember[] = [
    // 全体共有は在籍者を全員入れる（強制参加）
    ...staff.map((s) => ({
      roomId: "room-all",
      staffId: s.id,
      lastReadAt: jstAt(addDays(today, -1), 20),
    })),
    { roomId: "room-dm-1", staffId: "staff-3", lastReadAt: jstAt(today, 8) },
    { roomId: "room-dm-1", staffId: "staff-4", lastReadAt: jstAt(addDays(today, -1), 22) },
  ];
  /** デモ用のメッセージを作る（新しく足した項目の既定値をここで埋める） */
  const message = (
    m: Pick<ChatMessage, "roomId" | "senderId" | "body" | "createdAt"> & Partial<ChatMessage>
  ): ChatMessage => ({
    id: randomUUID(),
    image: "",
    file: "",
    fileName: "",
    replyToId: "",
    mentions: [],
    pinned: false,
    announcedAt: null,
    announcedBy: null,
    deleted: false,
    ...m,
  });

  // AIしもんへの相談の記録（デモ：代表の「みんなの相談」画面で見られるように数件）
  const aiThread1 = randomUUID();
  const aiThread2 = randomUUID();
  const aiShimonMessages: AiShimonMessage[] = [
    {
      id: randomUUID(),
      staffId: "staff-5",
      threadId: aiThread1,
      role: "user",
      content: "テストなかなか受からない、悔しい。どうすれば次受かれるかな。",
      createdAt: jstAt(addDays(today, -2), 21, 5),
    },
    {
      id: randomUUID(),
      staffId: "staff-5",
      threadId: aiThread1,
      role: "assistant",
      content: "悔しいって思えてるの、めっちゃいいじゃん。で、前回のテストで自分でも「ここだな」って思うところってどこ？",
      createdAt: jstAt(addDays(today, -2), 21, 5),
    },
    {
      id: randomUUID(),
      staffId: "staff-5",
      threadId: aiThread1,
      role: "user",
      content: "ワインディングの時間が足りなくなって、最後が雑になった。",
      createdAt: jstAt(addDays(today, -2), 21, 8),
    },
    {
      id: randomUUID(),
      staffId: "staff-5",
      threadId: aiThread1,
      role: "assistant",
      content: "なるほどね。じゃあ1週間以内に何をやる？ 時間を計って巻く練習、何本やれそう？",
      createdAt: jstAt(addDays(today, -2), 21, 8),
    },
    {
      id: randomUUID(),
      staffId: "staff-6",
      threadId: aiThread2,
      role: "user",
      content: "商品やメニューの提案がなかなかうまくできない",
      createdAt: jstAt(addDays(today, -1), 22, 30),
    },
    {
      id: randomUUID(),
      staffId: "staff-6",
      threadId: aiThread2,
      role: "assistant",
      content: "そっか。提案するとき、お客様のどんな言葉を聞いてから切り出してる？",
      createdAt: jstAt(addDays(today, -1), 22, 30),
    },
  ];

  const chatMessages: ChatMessage[] = [
    message({
      roomId: "room-all",
      senderId: "staff-3",
      body: "【今週の全体連絡】しもん塾は金曜19時からです。全員参加でお願いします！",
      createdAt: jstAt(addDays(today, -1), 18, 10),
      pinned: true,
      announcedAt: jstAt(addDays(today, -1), 18, 12),
      announcedBy: "staff-3",
    }),
    message({
      roomId: "room-all",
      senderId: "staff-3",
      body: "おはようございます！今日もよろしくお願いします。本日の朝礼は9:30からです",
      createdAt: jstAt(today, 7, 50),
    }),
    message({
      roomId: "room-all",
      senderId: "staff-5",
      body: "よろしくお願いします！",
      createdAt: jstAt(today, 7, 55),
    }),
    message({
      roomId: "room-dm-1",
      senderId: "staff-4",
      body: "明日のモデル撮影、17時からで大丈夫ですか？",
      createdAt: jstAt(addDays(today, -1), 21, 30),
    }),
  ];

  // ---- サンクスカードのデモデータ ----
  const thanksPosts: ThanksPost[] = [
    {
      id: "thanks-1",
      fromStaffId: "staff-4",
      toStaffId: "staff-5",
      body: "今日の忙しい時間帯、先回りしてシャンプーとお片付けを回してくれて本当に助かりました！おかげでお客様をお待たせせずに済みました。ありがとう！",
      cardColor: "gold",
      createdAt: jstAt(addDays(today, -1), 21),
    },
    {
      id: "thanks-2",
      fromStaffId: "staff-5",
      toStaffId: "staff-6",
      body: "閉店後のワインディング練習に付き合ってくれてありがとう！次は私が手伝います。",
      cardColor: "rose",
      createdAt: jstAt(addDays(today, -2), 22),
    },
  ];
  const thanksLikes: ThanksLike[] = [
    { postId: "thanks-1", staffId: "staff-3" },
    { postId: "thanks-1", staffId: "staff-6" },
  ];
  const thanksComments: ThanksComment[] = [
    {
      id: randomUUID(),
      postId: "thanks-1",
      staffId: "staff-3",
      body: "ナイスチームワーク！",
      createdAt: jstAt(addDays(today, -1), 22),
    },
  ];
  const dailyPlans: DailyPlan[] = [
    {
      id: randomUUID(),
      staffId: "staff-5",
      planDate: today,
      content: "",
      fields: {
        goal: "ワインディングを時間内に巻き切る",
        horenso: "モデルさんの来店時間を先輩に共有",
        todo: "レイヤーのシャンプー入客、閉店後に練習1h",
        timetable: "",
        timetableBlocks: [
          { d: 0, s: "09:30", e: "10:00", a: "朝礼" },
          { d: 0, s: "10:00", e: "14:00", a: "入客アシスト" },
          { d: 0, s: "14:00", e: "15:00", a: "休憩" },
          { d: 0, s: "15:00", e: "18:30", a: "施術（モデル・カラー）" },
          { d: 0, s: "19:00", e: "20:00", a: "練習" },
        ],
      },
      photo: "",
      seenBy: null,
      seenAt: null,
    },
  ];
  const idealSchedules: IdealSchedule[] = [
    {
      id: randomUUID(),
      staffId: "staff-5",
      scope: "month_goal",
      content: "デビューに向けてワインディングとカラー塗布を安定させる。モデルを月4名。",
      image: "",
      updatedAt: jstAt(addDays(today, -7), 22),
    },
  ];
  const schedulePresets: SchedulePreset[] = [
    ["朝礼", 10],
    ["入客アシスト", 20],
    ["施術", 30],
    ["練習", 40],
    ["MTG", 50],
    ["休憩", 60],
    ["事務", 70],
    ["撮影", 80],
    ["掃除", 90],
    ["退勤", 100],
  ].map(([label, sortOrder]) => ({ id: randomUUID(), label: label as string, sortOrder: sortOrder as number }));

  // ---- シフト表のデモデータ ----
  // 今月〜つくる月の前月までは「公開中」。つくる月は未作成（締切済み・希望休がそろっている）、
  // 募集中の月は受付中。自動作成は本番と同じロジック（基本パターン・希望休・連勤上限）で組む。
  const shiftStaff = staff.filter((s) => workPatterns.some((p) => p.staffId === s.id && p.isWorking));
  const patternMap = new Map<string, Map<number, { isWorking: boolean; startTime: string; endTime: string }>>();
  for (const p of workPatterns) {
    if (!patternMap.has(p.staffId)) patternMap.set(p.staffId, new Map());
    patternMap.get(p.staffId)!.set(p.weekday, { isWorking: p.isWorking, startTime: p.startTime, endTime: p.endTime });
  }
  const shiftAssignments: ShiftAssignment[] = [];
  // 先月はシフト表が無い（基本パターンどおり）として、月またぎの連勤を数える（本番の自動作成と同じ）
  const prevSchedule = buildMonthSchedule({
    month: prevMonth,
    staff,
    patterns: workPatterns,
    dayoffs: [],
    overrides: [],
    assignments: [],
    showDraft: true,
  });
  let prevDates = new Map(shiftStaff.map((s) => [s.id, workingDatesOf(prevSchedule, s.id)]));
  for (let m = month; m < buildMonth; m = addMonths(m, 1)) {
    const prefs = new Map<string, Map<string, ShiftPreference>>();
    for (const d of dayoffRequests.filter((r) => r.date.startsWith(`${m}-`))) {
      if (!prefs.has(d.staffId)) prefs.set(d.staffId, new Map());
      prefs.get(d.staffId)!.set(d.date, "off");
    }
    const generated = generateAssignments({
      targetMonth: m,
      storeIds: stores.map((s) => s.id),
      staffIds: shiftStaff.map((s) => s.id),
      prefs,
      availableStores: new Map(shiftStaff.map((s) => [s.id, new Set([s.storeId])])),
      rules: shiftRules,
      prevMonthAssignedDates: prevDates,
      jobTypes: new Map(staff.map((s) => [s.id, s.jobType])),
      tiers: new Map(staff.map((s) => [s.id, s.tiers])),
      ranks: new Map(staff.map((s) => [s.id, s.rank])),
      homeStores: new Map(staff.map((s) => [s.id, s.storeId])),
      patterns: patternMap,
    });
    for (const a of generated.assignments) {
      shiftAssignments.push(toMockAssignment({ ...a, targetMonth: m, status: "confirmed" }));
    }
    prevDates = new Map(
      shiftStaff.map((s) => [s.id, new Set(generated.assignments.filter((a) => a.staffId === s.id).map((a) => a.date))])
    );
  }

  // 希望休の提出記録（休み0日での提出も「提出済み」）。つくる月は5人が提出し、藤田さんは未提出
  // （基本パターンどおりで作られる例）。相川さんは基本パターンが無いので自動作成の対象外
  const shiftRequestMonths: ShiftRequestMonth[] = [];
  const addRecord = (staffId: string, targetMonth: string, note = "") =>
    shiftRequestMonths.push({
      id: randomUUID(),
      staffId,
      targetMonth,
      note,
      submittedAt: jstAt(addDays(today, -3), 21),
      updatedAt: jstAt(addDays(today, -3), 21),
    });
  for (let m = month; m < buildMonth; m = addMonths(m, 1)) {
    for (const s of shiftStaff) addRecord(s.id, m);
  }
  addRecord("staff-1", buildMonth, "4日は前日の式のあとなので休みたいです");
  addRecord("staff-2", buildMonth);
  addRecord("staff-3", buildMonth);
  addRecord("staff-4", buildMonth, "12日は午後だけなら出られます");
  addRecord("staff-5", buildMonth);
  addRecord("staff-2", openMonth);
  addRecord("staff-3", openMonth); // 休みなしで提出

  // 勤務できる店舗：佐藤さんが受付中の月に2店舗を選んでいる（他の人・他の月は所属店舗）
  const shiftAvailableStores: { staffId: string; targetMonth: string; storeId: string }[] = [
    { staffId: "staff-1", targetMonth: openMonth, storeId: "store-1" },
    { staffId: "staff-1", targetMonth: openMonth, storeId: "store-2" },
  ];
  addRecord("staff-1", openMonth, "表参道店の応援にも入れます");
  // 旧「シフト希望」（早番・遅番）はいまの画面からは作られないのでデモにも入れない
  const shiftRequests: ShiftRequest[] = [];

  return {
    stores,
    staff,
    // デモ：5日後が誕生日の人・今日が誕生日の人・まだ入れていない人（田中さん）が分かるようにする
    staffBirthDates: {
      "staff-admin": "1990-07-20",
      "staff-1": `1996-${addDays(today, 40).slice(5)}`,
      "staff-manager": "1993-04-11",
      "staff-3": "1996-09-03",
      "staff-4": `2000-${addDays(today, 5).slice(5)}`,
      "staff-5": `2004-${today.slice(5)}`,
      "staff-6": "2004-06-30",
    },
    customers,
    counseling,
    counselingInvites: [],
    reports,
    cashReports,
    attendances,
    appointments,
    broadcasts: [],
    shiftRules,
    shiftRequestMonths,
    shiftRequests,
    shiftAvailableStores,
    shiftAssignments,
    workPatterns,
    dayoffRequests,
    scheduleOverrides: [],
    storeCalendarDays: [],
    eniReports,
    practiceRecords,
    practicePairs,
    meetings,
    meetingTasks,
    orgUnits: DEFAULT_ORG_UNITS.map((u) => ({ id: randomUUID(), ...u })),
    orgMembers,
    assistantSettings: [],
    absenceReports,
    orderRequests,
    dailyPlans,
    idealSchedules,
    schedulePresets,
    staffTasks,
    taskCompletions: [],
    execNoticeChecks: [],
    chatRooms,
    chatMembers,
    chatMessages,
    chatReactions: [],
    chatAcknowledgements: [],
    aiShimonMessages,
    committees: committeesFromTemplates().map((c) => ({ id: randomUUID(), ...c })),
    managerRoutines,
    managerRoutineChecks,
    appSettings: [],
    pushSubscriptions: [],
    pushPreferences: [],
    thanksPosts,
    thanksLikes,
    thanksComments,
    eniReportComments: [],
    companyEvents: [],
    viewLogs: [],
    // しもんさんの言葉は、本番では代表から届いたものを管理者が登録する。デモは見本だけ入れておく
    dailyWords: [
      { id: randomUUID(), body: "【見本】ここに、しもんさんの言葉が1日1つ出ます。管理者画面の「ホームの設定」で登録・並べ替え・停止できます。", sortOrder: 10, isActive: true, createdAt: jstAt(addDays(today, -3), 9) },
      { id: randomUUID(), body: "【見本】登録した順に、毎日ひとつずつ全員に同じ言葉が出ます。全部出たら最初に戻ります。", sortOrder: 20, isActive: true, createdAt: jstAt(addDays(today, -3), 9) },
    ],
    dailyWordShown: [],
    dailyBriefs: [],
    // イーリスの日報へのコメント（デモ：店舗の管理者が佐藤さんの最新の日報にコメント済み）
    dailyReportComments: (() => {
      const latest = reports
        .filter((r) => r.staffId === "staff-1" && r.reportDate < today)
        .sort((a, b) => b.reportDate.localeCompare(a.reportDate))[0];
      return latest
        ? [
            {
              id: "drc-1",
              reportId: latest.id,
              staffId: "staff-manager",
              body: "次回予約、しっかり取れていて素晴らしいです！ご案内のしかたを朝礼でみんなにも共有してもらえますか？",
              createdAt: jstAt(today, 9),
            },
          ]
        : [];
    })(),
    appNotifications: (() => {
      const latest = reports
        .filter((r) => r.staffId === "staff-1" && r.reportDate < today)
        .sort((a, b) => b.reportDate.localeCompare(a.reportDate))[0];
      return latest
        ? [
            {
              id: "ntf-1",
              staffId: "staff-1",
              kind: "report_comment",
              title: "日報にコメントが届きました",
              body: "森さん：次回予約、しっかり取れていて素晴らしいです！",
              href: `/staff/daily-reports/${latest.id}`,
              refId: latest.id,
              createdAt: jstAt(today, 9),
              readAt: null,
            },
          ]
        : [];
    })(),
    appointmentNoticeLogs: [],
  };
}

class MockStore implements DataStore {
  private db: MockDb;

  constructor() {
    this.db = seed();
    console.log("[data] デモモードで起動しました（Supabase未設定のためメモリ内データを使用）");
  }

  async getStore(): Promise<Store> {
    return { ...this.db.stores[0] };
  }

  async listStores(): Promise<Store[]> {
    return this.db.stores.map((s) => ({ ...s }));
  }

  async createStore(input: { name: string; address: string }): Promise<Store> {
    const base = this.db.stores[0];
    const created: Store = {
      id: randomUUID(),
      name: input.name,
      address: input.address,
      // TODO: 新店舗の緯度経度は本店の値を仮置き。マスタ設定から正しい座標に変更する
      lat: base?.lat ?? 35.681236,
      lng: base?.lng ?? 139.767125,
      gpsRadiusM: 100,
      attendanceEnabled: true,
      closedWeekdays: [],
      monthlyDaysOff: 0,
    };
    this.db.stores.push(created);
    return { ...created };
  }

  async updateStoreById(id: string, patch: Partial<Omit<Store, "id">>): Promise<Store> {
    const found = this.db.stores.find((s) => s.id === id);
    if (!found) throw new Error("店舗が見つかりません");
    Object.assign(found, patch);
    return { ...found };
  }

  async deleteStore(id: string): Promise<void> {
    if (!this.db.stores.some((s) => s.id === id)) throw new Error("店舗が見つかりません");
    if (this.db.stores.length <= 1) throw new Error("最後の店舗は削除できません");
    const referenced =
      this.db.staff.some((s) => s.storeId === id) ||
      this.db.cashReports.some((c) => c.storeId === id) ||
      this.db.attendances.some((a) => a.storeId === id) ||
      this.db.shiftAssignments.some((a) => a.storeId === id) ||
      this.db.shiftAvailableStores.some((a) => a.storeId === id);
    if (referenced) {
      throw new Error("この店舗に紐づくデータ（スタッフ・打刻・現金・シフト等）があるため削除できません");
    }
    this.db.stores = this.db.stores.filter((s) => s.id !== id);
  }

  async listStaff(): Promise<Staff[]> {
    return this.db.staff.map(({ passwordHash: _ph, ...s }) => s);
  }

  async getStaff(id: string): Promise<Staff | null> {
    const found = this.db.staff.find((s) => s.id === id);
    if (!found) return null;
    const { passwordHash: _ph, ...s } = found;
    return s;
  }

  async getStaffByLoginId(loginId: string): Promise<StaffWithSecret | null> {
    const found = this.db.staff.find((s) => s.loginId === loginId);
    return found ? { ...found } : null;
  }

  async createStaff(input: StaffInput): Promise<Staff> {
    if (this.db.staff.some((s) => s.loginId === input.loginId)) {
      throw new Error("このログインIDは既に使われています");
    }
    const created: StaffWithSecret = {
      id: randomUUID(),
      storeId: input.storeId,
      name: input.name,
      loginId: input.loginId,
      role: input.role,
      jobType: input.jobType ?? "",
      rank: input.rank ?? "",
      isExecutive: input.isExecutive ?? false,
      // 代表はアプリから付けられない（DBで設定する）
      isOwner: false,
      mission: input.mission ?? "",
      tiers: input.tiers ?? 1,
      themeColor: "",
      fixedOvertimeHours: input.fixedOvertimeHours,
      isActive: true,
      managedStoreIds: input.managedStoreIds ?? [],
      nickname: input.nickname ?? "",
      passwordHash: input.passwordHash,
    };
    this.db.staff.push(created);
    this.db.staffBirthDates[created.id] = input.birthDate;
    const { passwordHash: _ph, ...s } = created;
    return s;
  }

  async updateStaff(
    id: string,
    patch: Partial<
      Pick<
        Staff,
        | "name"
        | "storeId"
        | "role"
        | "jobType"
        | "rank"
        | "isExecutive"
        | "mission"
        | "tiers"
        | "themeColor"
        | "fixedOvertimeHours"
        | "isActive"
        | "managedStoreIds"
        | "nickname"
      >
    > & {
      passwordHash?: string;
      birthDate?: string;
    }
  ): Promise<Staff> {
    const found = this.db.staff.find((s) => s.id === id);
    if (!found) throw new Error("スタッフが見つかりません");
    const { birthDate, ...staffPatch } = patch;
    if (birthDate) this.db.staffBirthDates[id] = birthDate;
    else if (birthDate !== undefined) delete this.db.staffBirthDates[id];
    Object.assign(found, staffPatch);
    const { passwordHash: _ph, ...s } = found;
    return s;
  }

  async listStaffBirthDates(): Promise<Map<string, string>> {
    return new Map(Object.entries(this.db.staffBirthDates));
  }

  async deleteStaff(id: string, options?: { force?: boolean; reassignTo?: string }): Promise<void> {
    if (!this.db.staff.some((s) => s.id === id)) throw new Error("スタッフが見つかりません");

    if (options?.force) {
      const to = options.reassignTo ?? null;
      const d = this.db;
      // 本人の記録は消す
      d.reports = d.reports.filter((r) => r.staffId !== id);
      d.attendances = d.attendances.filter((a) => a.staffId !== id);
      d.counselingInvites = d.counselingInvites.filter((i) => i.createdBy !== id);
      d.shiftRequestMonths = d.shiftRequestMonths.filter((m) => m.staffId !== id);
      d.shiftRequests = d.shiftRequests.filter((r) => r.staffId !== id);
      d.shiftAvailableStores = d.shiftAvailableStores.filter((a) => a.staffId !== id);
      d.shiftAssignments = d.shiftAssignments.filter((a) => a.staffId !== id);
      d.absenceReports = d.absenceReports.filter((r) => r.staffId !== id);
      d.orderRequests = d.orderRequests.filter((r) => r.staffId !== id);
      d.taskCompletions = d.taskCompletions.filter((c) => c.doneBy !== id);
      d.execNoticeChecks = d.execNoticeChecks.filter((c) => c.checkedBy !== id);
      d.chatMessages = d.chatMessages.filter((m) => m.senderId !== id);
      d.eniReportComments = d.eniReportComments.filter((c) => c.staffId !== id);
      d.dailyReportComments = d.dailyReportComments.filter((c) => c.staffId !== id);
      d.appNotifications = d.appNotifications.filter((n) => n.staffId !== id);
      // 本人が関わっただけの欄は空にする（記録そのものは残す）
      for (const c of d.counseling) if (c.confirmedBy === id) c.confirmedBy = null;
      for (const a of d.appointments) if (a.staffId === id) a.staffId = null;
      for (const r of d.eniReports) if (r.commentedBy === id) r.commentedBy = null;
      for (const r of d.practiceRecords) if (r.partnerStaffId === id) r.partnerStaffId = null;
      for (const m of d.meetings) if (m.guestStaffId === id) m.guestStaffId = null;
      for (const m of d.chatMessages) if (m.announcedBy === id) m.announcedBy = null;
      for (const pl of d.dailyPlans) if (pl.seenBy === id) pl.seenBy = null;
      // チームの共有物は消さず、削除した管理者へ引き継ぐ
      if (to) {
        for (const b of d.broadcasts) if (b.sentBy === id) b.sentBy = to;
        for (const c of d.cashReports) if (c.createdBy === id) c.createdBy = to;
        for (const m of d.meetings) {
          if (m.hostStaffId === id) m.hostStaffId = to;
          if (m.createdBy === id) m.createdBy = to;
        }
        for (const t of d.staffTasks) if (t.createdBy === id) t.createdBy = to;
        for (const r of d.chatRooms) if (r.createdBy === id) r.createdBy = to;
        for (const e of d.companyEvents) if (e.createdBy === id) e.createdBy = to;
        for (const r of d.absenceReports) if (r.reportedBy === id) r.reportedBy = to;
      }
      // 本人にひもづくだけのもの（DBでは cascade 相当）
      d.workPatterns = d.workPatterns.filter((w) => w.staffId !== id);
      d.dayoffRequests = d.dayoffRequests.filter((r) => r.staffId !== id);
      d.scheduleOverrides = d.scheduleOverrides.filter((r) => r.staffId !== id);
      d.eniReports = d.eniReports.filter((r) => r.staffId !== id);
      d.practiceRecords = d.practiceRecords.filter((r) => r.staffId !== id);
      d.practicePairs = d.practicePairs.filter((p) => p.memberStaffId !== id && p.partnerStaffId !== id);
      d.orgMembers = d.orgMembers.filter((m) => m.staffId !== id);
      d.assistantSettings = d.assistantSettings.filter((a) => a.staffId !== id);
      d.staffTasks = d.staffTasks.filter((t) => t.assigneeStaffId !== id);
      d.chatMembers = d.chatMembers.filter((m) => m.staffId !== id);
      d.aiShimonMessages = d.aiShimonMessages.filter((m) => m.staffId !== id);
      d.chatReactions = d.chatReactions.filter((r) => r.staffId !== id);
      d.chatAcknowledgements = d.chatAcknowledgements.filter((a) => a.staffId !== id);
      d.thanksPosts = d.thanksPosts.filter((t) => t.fromStaffId !== id && t.toStaffId !== id);
      d.thanksLikes = d.thanksLikes.filter((l) => l.staffId !== id);
      d.thanksComments = d.thanksComments.filter((c) => c.staffId !== id);
      d.dailyPlans = d.dailyPlans.filter((pl) => pl.staffId !== id);
      d.idealSchedules = d.idealSchedules.filter((i) => i.staffId !== id);
      d.managerRoutineChecks = d.managerRoutineChecks.filter((c) => c.staffId !== id);
      d.pushSubscriptions = d.pushSubscriptions.filter((ps) => ps.staffId !== id);
      d.pushPreferences = d.pushPreferences.filter((pp) => pp.staffId !== id);
      d.viewLogs = d.viewLogs.filter((v) => v.viewerStaffId !== id && v.ownerStaffId !== id);
      d.dailyBriefs = d.dailyBriefs.filter((b) => b.staffId !== id);
      d.staff = d.staff.filter((st) => st.id !== id);
      delete d.staffBirthDates[id];
      return;
    }

    const referenced =
      this.db.reports.some((r) => r.staffId === id) ||
      this.db.attendances.some((a) => a.staffId === id) ||
      this.db.counseling.some((c) => c.confirmedBy === id) ||
      this.db.appointments.some((a) => a.staffId === id) ||
      this.db.broadcasts.some((b) => b.sentBy === id) ||
      this.db.cashReports.some((c) => c.createdBy === id) ||
      this.db.shiftAssignments.some((a) => a.staffId === id) ||
      this.db.shiftRequestMonths.some((m) => m.staffId === id) ||
      this.db.shiftRequests.some((r) => r.staffId === id) ||
      this.db.shiftAvailableStores.some((a) => a.staffId === id) ||
      this.db.eniReports.some((r) => r.staffId === id) ||
      this.db.practiceRecords.some((r) => r.staffId === id || r.partnerStaffId === id) ||
      this.db.meetings.some((m) => m.hostStaffId === id || m.guestStaffId === id) ||
      this.db.absenceReports.some((r) => r.staffId === id || r.reportedBy === id) ||
      this.db.orderRequests.some((r) => r.staffId === id);
    if (referenced) {
      throw new Error(
        "このスタッフには日報・打刻・シフト等の記録があるため削除できません。代わりに「無効」にしてください（記録は残ります）"
      );
    }
    this.db.staff = this.db.staff.filter((s) => s.id !== id);
    delete this.db.staffBirthDates[id];
  }

  async listCustomers(search?: string): Promise<Customer[]> {
    let list = [...this.db.customers];
    if (search) {
      const q = search.trim();
      list = list.filter((c) => c.fullName.includes(q));
    }
    return list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getCustomer(id: string): Promise<Customer | null> {
    return this.db.customers.find((c) => c.id === id) ?? null;
  }

  async getCustomerByLineUserId(lineUserId: string): Promise<Customer | null> {
    return this.db.customers.find((c) => c.lineUserId === lineUserId) ?? null;
  }

  async createCustomer(input: { lineUserId: string | null; fullName: string; phone?: string }): Promise<Customer> {
    const created: Customer = {
      id: randomUUID(),
      lineUserId: input.lineUserId,
      fullName: input.fullName,
      phone: input.phone ?? "",
      createdAt: new Date(),
    };
    this.db.customers.push(created);
    return created;
  }

  async updateCustomer(id: string, patch: { fullName?: string; phone?: string }): Promise<Customer> {
    const found = this.db.customers.find((c) => c.id === id);
    if (!found) throw new Error("顧客が見つかりません");
    if (patch.fullName !== undefined) found.fullName = patch.fullName;
    if (patch.phone !== undefined) found.phone = patch.phone;
    return { ...found };
  }

  async mergeCustomers(keepId: string, removeId: string): Promise<void> {
    if (keepId === removeId) return;
    if (!this.db.customers.some((c) => c.id === keepId)) throw new Error("まとめ先のお客様が見つかりません");
    for (const a of this.db.appointments) if (a.customerId === removeId) a.customerId = keepId;
    for (const c of this.db.counseling) if (c.customerId === removeId) c.customerId = keepId;
    for (const l of this.db.appointmentNoticeLogs) if (l.customerId === removeId) l.customerId = keepId;
    this.db.customers = this.db.customers.filter((c) => c.id !== removeId);
  }

  async createCounselingResponse(input: {
    customerId: string;
    answers: Record<string, unknown>;
  }): Promise<CounselingResponse> {
    const created: CounselingResponse = {
      id: randomUUID(),
      customerId: input.customerId,
      answers: input.answers,
      status: "pending",
      submittedAt: new Date(),
      confirmedBy: null,
      confirmedAt: null,
    };
    this.db.counseling.push(created);
    return created;
  }

  async listCounselingResponses(filter?: {
    status?: CounselingStatus;
    customerId?: string;
  }): Promise<CounselingResponse[]> {
    let list = [...this.db.counseling];
    if (filter?.status) list = list.filter((c) => c.status === filter.status);
    if (filter?.customerId) list = list.filter((c) => c.customerId === filter.customerId);
    return list.sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime());
  }

  async getCounselingResponse(id: string): Promise<CounselingResponse | null> {
    return this.db.counseling.find((c) => c.id === id) ?? null;
  }

  async confirmCounselingResponse(id: string, staffId: string): Promise<CounselingResponse> {
    const found = this.db.counseling.find((c) => c.id === id);
    if (!found) throw new Error("カウンセリングが見つかりません");
    found.status = "confirmed";
    found.confirmedBy = staffId;
    found.confirmedAt = new Date();
    return { ...found };
  }

  async upsertDailyReport(input: DailyReportInput): Promise<DailyReport> {
    const existing = this.db.reports.find(
      (r) => r.staffId === input.staffId && r.reportDate === input.reportDate
    );
    if (existing) {
      Object.assign(existing, input);
      return { ...existing };
    }
    const created: DailyReport = { id: randomUUID(), ...input };
    this.db.reports.push(created);
    return created;
  }

  async getDailyReport(staffId: string, reportDate: string): Promise<DailyReport | null> {
    return (
      this.db.reports.find((r) => r.staffId === staffId && r.reportDate === reportDate) ?? null
    );
  }

  async getDailyReportById(id: string): Promise<DailyReport | null> {
    return this.db.reports.find((r) => r.id === id) ?? null;
  }

  async listDailyReportComments(reportIds: string[]): Promise<DailyReportComment[]> {
    const ids = new Set(reportIds);
    return this.db.dailyReportComments
      .filter((c) => ids.has(c.reportId))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((c) => ({ ...c }));
  }

  async addDailyReportComment(reportId: string, staffId: string, body: string): Promise<DailyReportComment> {
    const created: DailyReportComment = { id: randomUUID(), reportId, staffId, body, createdAt: new Date() };
    this.db.dailyReportComments.push(created);
    return { ...created };
  }

  async deleteDailyReportComment(id: string, staffId: string): Promise<void> {
    this.db.dailyReportComments = this.db.dailyReportComments.filter((c) => !(c.id === id && c.staffId === staffId));
  }

  async createAppNotifications(rows: Omit<AppNotification, "id" | "createdAt" | "readAt">[]): Promise<void> {
    for (const r of rows) this.db.appNotifications.push({ ...r, id: randomUUID(), createdAt: new Date(), readAt: null });
  }

  async listAppNotifications(staffId: string, limit: number): Promise<AppNotification[]> {
    return this.db.appNotifications
      .filter((n) => n.staffId === staffId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((n) => ({ ...n }));
  }

  async countUnreadAppNotifications(staffId: string): Promise<number> {
    return this.db.appNotifications.filter((n) => n.staffId === staffId && n.readAt === null).length;
  }

  async markAppNotificationsRead(staffId: string, refId?: string): Promise<void> {
    const now = new Date();
    for (const n of this.db.appNotifications) {
      if (n.staffId === staffId && n.readAt === null && (refId === undefined || n.refId === refId)) n.readAt = now;
    }
  }

  async deleteDailyReport(id: string): Promise<void> {
    this.db.reports = this.db.reports.filter((r) => r.id !== id);
    this.db.dailyReportComments = this.db.dailyReportComments.filter((c) => c.reportId !== id);
  }

  async listDailyReports(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<DailyReport[]> {
    return this.db.reports
      .filter(
        (r) =>
          r.reportDate >= filter.from &&
          r.reportDate <= filter.to &&
          (!filter.staffId || r.staffId === filter.staffId)
      )
      .sort((a, b) => a.reportDate.localeCompare(b.reportDate));
  }

  async upsertCashReport(input: CashReportInput): Promise<CashReport> {
    const existing = this.db.cashReports.find(
      (r) => r.storeId === input.storeId && r.reportDate === input.reportDate
    );
    if (existing) {
      Object.assign(existing, input, { updatedAt: new Date() });
      return { ...existing };
    }
    const created: CashReport = { id: randomUUID(), ...input, updatedAt: new Date() };
    this.db.cashReports.push(created);
    return created;
  }

  async getCashReport(storeId: string, reportDate: string): Promise<CashReport | null> {
    return (
      this.db.cashReports.find(
        (r) => r.storeId === storeId && r.reportDate === reportDate
      ) ?? null
    );
  }

  async listCashReports(filter: {
    storeId?: string;
    from: string;
    to: string;
  }): Promise<CashReport[]> {
    return this.db.cashReports
      .filter(
        (r) =>
          r.reportDate >= filter.from &&
          r.reportDate <= filter.to &&
          (!filter.storeId || r.storeId === filter.storeId)
      )
      .sort((a, b) => a.reportDate.localeCompare(b.reportDate));
  }

  async createAttendance(input: AttendanceInput): Promise<Attendance> {
    const created: Attendance = { id: randomUUID(), ...input };
    this.db.attendances.push(created);
    return created;
  }

  async listAttendances(filter: {
    staffId?: string;
    from: Date;
    to: Date;
  }): Promise<Attendance[]> {
    return this.db.attendances
      .filter(
        (a) =>
          a.punchedAt >= filter.from &&
          a.punchedAt < filter.to &&
          (!filter.staffId || a.staffId === filter.staffId)
      )
      .sort((a, b) => a.punchedAt.getTime() - b.punchedAt.getTime());
  }

  async createNextAppointment(input: {
    customerId: string;
    scheduledAt: Date;
    staffId: string | null;
  }): Promise<NextAppointment> {
    const created: NextAppointment = {
      id: randomUUID(),
      customerId: input.customerId,
      scheduledAt: input.scheduledAt,
      staffId: input.staffId,
      status: "scheduled",
      requestedNewAt: null,
      changeNote: "",
      reminderSentAt: null,
      preReminderSentAt: null,
      createdAt: new Date(),
    };
    this.db.appointments.push(created);
    return created;
  }

  async getNextAppointment(id: string): Promise<NextAppointment | null> {
    return this.db.appointments.find((a) => a.id === id) ?? null;
  }

  async updateNextAppointment(id: string, patch: AppointmentPatch): Promise<NextAppointment> {
    const found = this.db.appointments.find((a) => a.id === id);
    if (!found) throw new Error("予約が見つかりません");
    if (patch.scheduledAt !== undefined) found.scheduledAt = patch.scheduledAt;
    if (patch.status !== undefined) found.status = patch.status;
    if (patch.requestedNewAt !== undefined) found.requestedNewAt = patch.requestedNewAt;
    if (patch.changeNote !== undefined) found.changeNote = patch.changeNote;
    if (patch.reminderSentAt !== undefined) found.reminderSentAt = patch.reminderSentAt;
    if (patch.preReminderSentAt !== undefined) found.preReminderSentAt = patch.preReminderSentAt;
    return found;
  }

  async listNextAppointments(filter?: {
    customerId?: string;
    from?: Date;
    to?: Date;
  }): Promise<NextAppointment[]> {
    return this.db.appointments
      .filter(
        (a) =>
          (!filter?.customerId || a.customerId === filter.customerId) &&
          (!filter?.from || a.scheduledAt >= filter.from) &&
          (!filter?.to || a.scheduledAt < filter.to)
      )
      .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
  }

  async deleteNextAppointment(id: string): Promise<void> {
    this.db.appointments = this.db.appointments.filter((a) => a.id !== id);
    this.db.appointmentNoticeLogs = this.db.appointmentNoticeLogs.filter((l) => l.appointmentId !== id);
  }

  async listAppointmentsNeedingReminder(from: Date, to: Date): Promise<NextAppointment[]> {
    return this.db.appointments.filter(
      (a) =>
        a.reminderSentAt === null &&
        a.status !== "cancelled" &&
        a.scheduledAt >= from &&
        a.scheduledAt < to
    );
  }

  async markReminderSent(id: string, sentAt: Date): Promise<void> {
    const found = this.db.appointments.find((a) => a.id === id);
    if (found) found.reminderSentAt = sentAt;
  }

  async listAppointmentsNeedingPreReminder(from: Date, to: Date): Promise<NextAppointment[]> {
    return this.db.appointments.filter(
      (a) =>
        a.preReminderSentAt === null &&
        a.status !== "cancelled" &&
        a.scheduledAt >= from &&
        a.scheduledAt < to
    );
  }

  async markPreReminderSent(id: string, sentAt: Date): Promise<void> {
    const found = this.db.appointments.find((a) => a.id === id);
    if (found) found.preReminderSentAt = sentAt;
  }

  async claimAppointmentNotice(input: {
    appointmentId: string;
    customerId: string;
    kind: AppointmentNoticeKind;
    scheduledFor: Date;
  }): Promise<AppointmentNoticeLog | null> {
    const taken = this.db.appointmentNoticeLogs.some(
      (l) =>
        l.appointmentId === input.appointmentId &&
        l.kind === input.kind &&
        l.scheduledFor.getTime() === input.scheduledFor.getTime() &&
        (l.status === "sending" || l.status === "sent")
    );
    if (taken) return null;
    const row: AppointmentNoticeLog = {
      id: randomUUID(),
      ...input,
      status: "sending",
      mode: "",
      body: "",
      error: "",
      createdAt: new Date(),
    };
    this.db.appointmentNoticeLogs.push(row);
    return { ...row };
  }

  async finishAppointmentNotice(
    id: string,
    result: { status: "sent" | "failed" | "skipped"; mode: "live" | "mock" | ""; body: string; error: string }
  ): Promise<void> {
    const found = this.db.appointmentNoticeLogs.find((l) => l.id === id);
    if (found) Object.assign(found, result);
  }

  async logSkippedAppointmentNotice(input: {
    appointmentId: string;
    customerId: string;
    kind: AppointmentNoticeKind;
    scheduledFor: Date;
    error: string;
  }): Promise<void> {
    const already = this.db.appointmentNoticeLogs.some(
      (l) =>
        l.appointmentId === input.appointmentId &&
        l.kind === input.kind &&
        l.scheduledFor.getTime() === input.scheduledFor.getTime() &&
        l.status === "skipped"
    );
    if (already) return;
    this.db.appointmentNoticeLogs.push({
      id: randomUUID(),
      appointmentId: input.appointmentId,
      customerId: input.customerId,
      kind: input.kind,
      scheduledFor: input.scheduledFor,
      status: "skipped",
      mode: "",
      body: "",
      error: input.error,
      createdAt: new Date(),
    });
  }

  async countAppointmentNoticesSent(from: Date, to: Date, kinds: AppointmentNoticeKind[]): Promise<number> {
    return this.db.appointmentNoticeLogs.filter(
      (l) => l.status === "sent" && kinds.includes(l.kind) && l.createdAt >= from && l.createdAt < to
    ).length;
  }

  async listAppointmentNoticeLogs(filter: { appointmentIds?: string[]; limit?: number }): Promise<AppointmentNoticeLog[]> {
    const ids = filter.appointmentIds ? new Set(filter.appointmentIds) : null;
    return this.db.appointmentNoticeLogs
      .filter((l) => !ids || ids.has(l.appointmentId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter.limit ?? 200)
      .map((l) => ({ ...l }));
  }

  async countRemindersSent(from: Date, to: Date): Promise<number> {
    return this.db.appointments.filter(
      (a) => a.reminderSentAt !== null && a.reminderSentAt >= from && a.reminderSentAt < to
    ).length;
  }

  async countPreRemindersSent(from: Date, to: Date): Promise<number> {
    return this.db.appointments.filter(
      (a) => a.preReminderSentAt !== null && a.preReminderSentAt >= from && a.preReminderSentAt < to
    ).length;
  }

  async createBroadcast(input: {
    sentBy: string;
    body: string;
    recipientCount: number;
  }): Promise<Broadcast> {
    const created: Broadcast = {
      id: randomUUID(),
      sentBy: input.sentBy,
      body: input.body,
      sentAt: new Date(),
      recipientCount: input.recipientCount,
    };
    this.db.broadcasts.push(created);
    return created;
  }

  async listBroadcasts(): Promise<Broadcast[]> {
    return [...this.db.broadcasts].sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
  }

  async countBroadcastMessages(from: Date, to: Date): Promise<number> {
    return this.db.broadcasts
      .filter((b) => b.sentAt >= from && b.sentAt < to)
      .reduce((sum, b) => sum + b.recipientCount, 0);
  }

  // ---- シフト管理 ----

  async getShiftRules(): Promise<ShiftRules> {
    return { ...this.db.shiftRules };
  }

  async updateShiftRules(patch: Partial<ShiftRules>): Promise<ShiftRules> {
    this.db.shiftRules = { ...this.db.shiftRules, ...patch };
    return { ...this.db.shiftRules };
  }

  async submitDayoffRequest(input: {
    staffId: string;
    targetMonth: string;
    note: string;
    days: DayoffInput[];
    storeIds: string[];
  }): Promise<void> {
    const now = new Date();
    const existing = this.db.shiftRequestMonths.find(
      (m) => m.staffId === input.staffId && m.targetMonth === input.targetMonth
    );
    if (existing) {
      existing.note = input.note;
      existing.updatedAt = now;
    } else {
      this.db.shiftRequestMonths.push({
        id: randomUUID(),
        staffId: input.staffId,
        targetMonth: input.targetMonth,
        note: input.note,
        submittedAt: now,
        updatedAt: now,
      });
    }
    // 希望休・勤務可能店舗は総入れ替え。旧「シフト希望」の日別希望はこの月の分を消す（希望休へ一本化）
    this.db.dayoffRequests = this.db.dayoffRequests.filter(
      (r) => !(r.staffId === input.staffId && r.date.startsWith(`${input.targetMonth}-`))
    );
    for (const d of input.days) {
      this.db.dayoffRequests.push({
        id: randomUUID(),
        staffId: input.staffId,
        date: d.date,
        reason: d.reason,
        paidLeave: d.paidLeave,
        createdAt: now,
      });
    }
    this.db.shiftRequests = this.db.shiftRequests.filter(
      (r) => !(r.staffId === input.staffId && r.targetMonth === input.targetMonth)
    );
    this.db.shiftAvailableStores = this.db.shiftAvailableStores.filter(
      (a) => !(a.staffId === input.staffId && a.targetMonth === input.targetMonth)
    );
    for (const storeId of input.storeIds) {
      this.db.shiftAvailableStores.push({
        staffId: input.staffId,
        targetMonth: input.targetMonth,
        storeId,
      });
    }
  }

  async getShiftRequestMonth(
    staffId: string,
    targetMonth: string
  ): Promise<ShiftRequestMonth | null> {
    return (
      this.db.shiftRequestMonths.find(
        (m) => m.staffId === staffId && m.targetMonth === targetMonth
      ) ?? null
    );
  }

  async listShiftRequestMonths(targetMonth: string): Promise<ShiftRequestMonth[]> {
    return this.db.shiftRequestMonths.filter((m) => m.targetMonth === targetMonth);
  }

  async listShiftRequests(targetMonth: string, staffId?: string): Promise<ShiftRequest[]> {
    return this.db.shiftRequests.filter(
      (r) => r.targetMonth === targetMonth && (!staffId || r.staffId === staffId)
    );
  }

  async listAvailableStores(
    targetMonth: string,
    staffId?: string
  ): Promise<{ staffId: string; storeId: string }[]> {
    return this.db.shiftAvailableStores
      .filter((a) => a.targetMonth === targetMonth && (!staffId || a.staffId === staffId))
      .map(({ staffId: s, storeId }) => ({ staffId: s, storeId }));
  }

  async listShiftAssignments(targetMonth: string, staffId?: string): Promise<ShiftAssignment[]> {
    return this.db.shiftAssignments
      .filter((a) => a.targetMonth === targetMonth && (!staffId || a.staffId === staffId))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async replaceMonthAssignments(
    targetMonth: string,
    rows: NewShiftAssignment[],
    opts: { staffIds?: string[]; status?: AssignmentStatus } = {}
  ): Promise<void> {
    const only = opts.staffIds ? new Set(opts.staffIds) : null;
    this.db.shiftAssignments = this.db.shiftAssignments.filter(
      (a) => !(a.targetMonth === targetMonth && (!only || only.has(a.staffId)))
    );
    for (const row of rows) {
      this.db.shiftAssignments.push(toMockAssignment({ ...row, targetMonth, status: opts.status ?? "draft" }));
    }
  }

  async upsertShiftAssignment(
    input: NewShiftAssignment & { targetMonth: string; status: AssignmentStatus }
  ): Promise<void> {
    this.db.shiftAssignments = this.db.shiftAssignments.filter(
      (a) => !(a.staffId === input.staffId && a.date === input.date)
    );
    this.db.shiftAssignments.push(toMockAssignment(input));
  }

  async deleteShiftAssignmentAt(staffId: string, date: string): Promise<void> {
    this.db.shiftAssignments = this.db.shiftAssignments.filter(
      (a) => !(a.staffId === staffId && a.date === date)
    );
  }

  async setMonthAssignmentStatus(targetMonth: string, status: AssignmentStatus, staffIds?: string[]): Promise<number> {
    const only = staffIds ? new Set(staffIds) : null;
    let count = 0;
    for (const a of this.db.shiftAssignments) {
      if (a.targetMonth === targetMonth && (!only || only.has(a.staffId))) {
        a.status = status;
        count++;
      }
    }
    return count;
  }

  // ---- 出勤予定のもと（基本パターン＋希望休＋個別調整） ----

  async listWorkPatterns(staffId?: string): Promise<WorkPatternDay[]> {
    return this.db.workPatterns
      .filter((p) => !staffId || p.staffId === staffId)
      .sort((a, b) => a.weekday - b.weekday);
  }

  async saveWorkPattern(staffId: string, days: Omit<WorkPatternDay, "staffId">[]): Promise<void> {
    this.db.workPatterns = this.db.workPatterns.filter((p) => p.staffId !== staffId);
    for (const d of days) {
      this.db.workPatterns.push({ staffId, ...d });
    }
  }

  async listDayoffRequests(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<DayoffRequest[]> {
    return this.db.dayoffRequests
      .filter(
        (r) =>
          r.date >= filter.from &&
          r.date <= filter.to &&
          (!filter.staffId || r.staffId === filter.staffId)
      )
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async listScheduleOverrides(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<ScheduleOverride[]> {
    return this.db.scheduleOverrides
      .filter(
        (o) =>
          o.date >= filter.from &&
          o.date <= filter.to &&
          (!filter.staffId || o.staffId === filter.staffId)
      )
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async upsertScheduleOverride(input: Omit<ScheduleOverride, "id">): Promise<void> {
    const found = this.db.scheduleOverrides.find(
      (o) => o.staffId === input.staffId && o.date === input.date
    );
    if (found) {
      Object.assign(found, input);
    } else {
      this.db.scheduleOverrides.push({ id: randomUUID(), ...input });
    }
  }

  async listStoreCalendarDays(filter: { from: string; to: string; storeId?: string }): Promise<StoreCalendarDay[]> {
    return this.db.storeCalendarDays
      .filter((d) => d.date >= filter.from && d.date <= filter.to && (!filter.storeId || d.storeId === filter.storeId))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ ...d }));
  }

  async saveStoreCalendarDay(day: StoreCalendarDay): Promise<void> {
    this.db.storeCalendarDays = this.db.storeCalendarDays.filter(
      (d) => !(d.storeId === day.storeId && d.date === day.date)
    );
    // いつもどおり・メモなしなら行を残さない
    if (day.dayStatus === "" && day.note.trim() === "") return;
    this.db.storeCalendarDays.push({ ...day });
  }

  async deleteScheduleOverride(staffId: string, date: string): Promise<void> {
    this.db.scheduleOverrides = this.db.scheduleOverrides.filter(
      (o) => !(o.staffId === staffId && o.date === date)
    );
  }

  // ---- ENi（ヘアサロン）向け機能 ----

  async upsertEniReport(input: {
    kind: "stylist" | "weekly";
    staffId: string;
    periodKey: string;
    answers: Record<string, unknown>;
  }): Promise<EniReport> {
    const found = this.db.eniReports.find(
      (r) => r.kind === input.kind && r.staffId === input.staffId && r.periodKey === input.periodKey
    );
    if (found) {
      found.answers = input.answers;
      found.updatedAt = new Date();
      return found;
    }
    const created = {
      id: randomUUID(),
      kind: input.kind,
      staffId: input.staffId,
      periodKey: input.periodKey,
      answers: input.answers,
      comment: "",
      commentedBy: null,
      updatedAt: new Date(),
    };
    this.db.eniReports.push(created);
    return created;
  }

  async getEniReport(
    kind: "stylist" | "weekly",
    staffId: string,
    periodKey: string
  ): Promise<EniReport | null> {
    return (
      this.db.eniReports.find(
        (r) => r.kind === kind && r.staffId === staffId && r.periodKey === periodKey
      ) ?? null
    );
  }

  async getEniReportById(id: string): Promise<EniReport | null> {
    return this.db.eniReports.find((r) => r.id === id) ?? null;
  }

  async commentEniReport(id: string, comment: string, commentedBy: string): Promise<void> {
    const found = this.db.eniReports.find((r) => r.id === id);
    if (found) {
      found.comment = comment;
      found.commentedBy = commentedBy;
    }
  }

  async listCompanyEvents(filter: { from: string; to: string }): Promise<CompanyEvent[]> {
    // 期間が少しでも重なるものを拾う（複数日にまたがるイベントも月をまたいで出す）
    return this.db.companyEvents
      .filter((e) => e.startDate <= filter.to && e.endDate >= filter.from)
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.startTime.localeCompare(b.startTime))
      .map((e) => ({ ...e }));
  }

  async getCompanyEvent(id: string): Promise<CompanyEvent | null> {
    const found = this.db.companyEvents.find((e) => e.id === id);
    return found ? { ...found } : null;
  }

  async upsertCompanyEvent(
    input: Omit<CompanyEvent, "id" | "createdAt"> & { id?: string }
  ): Promise<CompanyEvent> {
    if (input.id) {
      const found = this.db.companyEvents.find((e) => e.id === input.id);
      if (found) {
        Object.assign(found, {
          startDate: input.startDate,
          endDate: input.endDate,
          startTime: input.startTime,
          title: input.title,
          body: input.body,
          required: input.required,
        });
        return { ...found };
      }
    }
    const created: CompanyEvent = {
      id: randomUUID(),
      startDate: input.startDate,
      endDate: input.endDate,
      startTime: input.startTime,
      title: input.title,
      body: input.body,
      required: input.required,
      createdBy: input.createdBy,
      createdAt: new Date(),
    };
    this.db.companyEvents.push(created);
    return { ...created };
  }

  async deleteCompanyEvent(id: string): Promise<void> {
    this.db.companyEvents = this.db.companyEvents.filter((e) => e.id !== id);
  }

  async recordView(input: Omit<ViewLog, "id" | "viewedAt">, opts?: { dedupeMinutes?: number }): Promise<boolean> {
    const since = Date.now() - (opts?.dedupeMinutes ?? 0) * 60_000;
    const recent = this.db.viewLogs.some(
      (v) =>
        v.targetType === input.targetType &&
        v.targetId === input.targetId &&
        v.viewerStaffId === input.viewerStaffId &&
        v.viewedAt.getTime() >= since
    );
    if (opts?.dedupeMinutes && recent) return false;
    this.db.viewLogs.push({ ...input, id: randomUUID(), viewedAt: new Date() });
    return true;
  }

  async listViewLogs(filter: {
    targetType: string;
    periodKeys?: string[];
    targetIds?: string[];
    viewerStaffId?: string;
  }): Promise<ViewLog[]> {
    return this.db.viewLogs
      .filter(
        (v) =>
          v.targetType === filter.targetType &&
          (!filter.periodKeys || filter.periodKeys.includes(v.periodKey)) &&
          (!filter.targetIds || filter.targetIds.includes(v.targetId)) &&
          (!filter.viewerStaffId || v.viewerStaffId === filter.viewerStaffId)
      )
      .sort((a, b) => b.viewedAt.getTime() - a.viewedAt.getTime())
      .map((v) => ({ ...v }));
  }

  async listEniReportComments(reportIds: string[]): Promise<EniReportComment[]> {
    const ids = new Set(reportIds);
    return this.db.eniReportComments
      .filter((c) => ids.has(c.reportId))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((c) => ({ ...c }));
  }

  async addEniReportComment(reportId: string, staffId: string, body: string): Promise<EniReportComment> {
    const created: EniReportComment = {
      id: randomUUID(),
      reportId,
      staffId,
      body,
      createdAt: new Date(),
    };
    this.db.eniReportComments.push(created);
    return { ...created };
  }

  async deleteEniReportComment(id: string, staffId: string): Promise<void> {
    this.db.eniReportComments = this.db.eniReportComments.filter(
      (c) => !(c.id === id && c.staffId === staffId)
    );
  }

  async listEniReports(
    kind: "stylist" | "weekly",
    filter: { staffId?: string; from: string; to: string }
  ): Promise<EniReport[]> {
    return this.db.eniReports
      .filter(
        (r) =>
          r.kind === kind &&
          r.periodKey >= filter.from &&
          r.periodKey <= filter.to &&
          (!filter.staffId || r.staffId === filter.staffId)
      )
      .sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  }

  async createPracticeRecord(
    input: Omit<PracticeRecord, "id" | "createdAt">
  ): Promise<PracticeRecord> {
    const created: PracticeRecord = { id: randomUUID(), createdAt: new Date(), ...input };
    this.db.practiceRecords.push(created);
    return created;
  }

  async listPracticeRecords(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<PracticeRecord[]> {
    return this.db.practiceRecords
      .filter(
        (r) =>
          r.practiceDate >= filter.from &&
          r.practiceDate <= filter.to &&
          (!filter.staffId || r.staffId === filter.staffId)
      )
      .sort((a, b) => a.practiceDate.localeCompare(b.practiceDate));
  }

  async getPracticeRecord(id: string): Promise<PracticeRecord | null> {
    return this.db.practiceRecords.find((r) => r.id === id) ?? null;
  }

  async deletePracticeRecord(id: string): Promise<void> {
    this.db.practiceRecords = this.db.practiceRecords.filter((r) => r.id !== id);
  }

  async listPracticePairs(targetMonth: string): Promise<PracticePair[]> {
    return this.db.practicePairs.filter((p) => p.targetMonth === targetMonth);
  }

  async setPracticePair(
    targetMonth: string,
    memberStaffId: string,
    partnerStaffId: string
  ): Promise<void> {
    this.db.practicePairs = this.db.practicePairs.filter(
      (p) => !(p.targetMonth === targetMonth && p.memberStaffId === memberStaffId)
    );
    if (partnerStaffId) {
      this.db.practicePairs.push({ id: randomUUID(), targetMonth, memberStaffId, partnerStaffId });
    }
  }

  async createMeeting(
    input: Omit<
      Meeting,
      "id" | "createdAt" | "minutesText" | "minutesPhoto" | "minutesFile" | "minutesFileName" | "minutesAi" | "minutesDone"
    >
  ): Promise<Meeting> {
    const created: Meeting = {
      id: randomUUID(),
      createdAt: new Date(),
      minutesText: "",
      minutesPhoto: "",
      minutesFile: "",
      minutesFileName: "",
      minutesAi: false,
      minutesDone: false,
      ...input,
    };
    this.db.meetings.push(created);
    return created;
  }

  async getMeeting(id: string): Promise<Meeting | null> {
    return this.db.meetings.find((m) => m.id === id) ?? null;
  }

  async listMeetings(filter: { from: string; to: string }): Promise<Meeting[]> {
    return this.db.meetings
      .filter((m) => m.meetingDate >= filter.from && m.meetingDate <= filter.to)
      .sort(
        (a, b) =>
          a.meetingDate.localeCompare(b.meetingDate) || a.startTime.localeCompare(b.startTime)
      );
  }

  async listMeetingsMissingMinutes(until: string): Promise<Meeting[]> {
    return this.db.meetings
      .filter((m) => !m.minutesDone && m.meetingDate <= until)
      .sort((a, b) => a.meetingDate.localeCompare(b.meetingDate));
  }

  async updateMeetingMinutes(
    id: string,
    patch: {
      minutesText: string;
      minutesPhoto: string;
      minutesFile: string;
      minutesFileName: string;
      minutesAi: boolean;
      minutesDone: boolean;
    }
  ): Promise<Meeting> {
    const found = this.db.meetings.find((m) => m.id === id);
    if (!found) throw new Error("ミーティングが見つかりません");
    found.minutesText = patch.minutesText;
    found.minutesPhoto = patch.minutesPhoto;
    found.minutesFile = patch.minutesFile;
    found.minutesFileName = patch.minutesFileName;
    found.minutesAi = patch.minutesAi;
    found.minutesDone = patch.minutesDone;
    return found;
  }

  async deleteMeeting(id: string): Promise<void> {
    this.db.meetings = this.db.meetings.filter((m) => m.id !== id);
    this.db.meetingTasks = this.db.meetingTasks.filter((t) => t.meetingId !== id);
  }

  async replaceMeetingTasks(
    meetingId: string,
    tasks: {
      title: string;
      assigneeStaffId: string | null;
      assigneeName: string;
      dueDate: string;
      done: boolean;
    }[]
  ): Promise<void> {
    const before = this.db.meetingTasks.filter((t) => t.meetingId === meetingId);
    this.db.meetingTasks = this.db.meetingTasks.filter((t) => t.meetingId !== meetingId);
    tasks.forEach((t, i) => {
      // 同じ内容のタスクが残っている場合は完了状態を引き継ぐ
      const prev = before.find((p) => p.title === t.title);
      this.db.meetingTasks.push({
        id: randomUUID(),
        meetingId,
        title: t.title,
        assigneeStaffId: t.assigneeStaffId,
        assigneeName: t.assigneeName,
        dueDate: t.dueDate,
        done: t.done || (prev?.done ?? false),
        sortOrder: i,
        createdAt: prev?.createdAt ?? new Date(),
      });
    });
  }

  async listMeetingTasks(meetingIds: string[]): Promise<MeetingTask[]> {
    const ids = new Set(meetingIds);
    return this.db.meetingTasks
      .filter((t) => ids.has(t.meetingId))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async listOpenMeetingTasks(): Promise<MeetingTask[]> {
    return this.db.meetingTasks
      .filter((t) => !t.done)
      .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
  }

  async setMeetingTaskDone(id: string, done: boolean): Promise<void> {
    const found = this.db.meetingTasks.find((t) => t.id === id);
    if (found) found.done = done;
  }

  async listOrgUnits(): Promise<OrgUnit[]> {
    return [...this.db.orgUnits].sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async upsertOrgUnit(input: Omit<OrgUnit, "id">): Promise<void> {
    const found = this.db.orgUnits.find((u) => u.unitKey === input.unitKey);
    if (found) {
      Object.assign(found, input);
    } else {
      this.db.orgUnits.push({ id: randomUUID(), ...input });
    }
  }

  async deleteOrgUnit(unitKey: string): Promise<void> {
    // 子は最上位へ繰り上げて残す
    for (const u of this.db.orgUnits) {
      if (u.parentKey === unitKey) u.parentKey = "";
    }
    this.db.orgUnits = this.db.orgUnits.filter((u) => u.unitKey !== unitKey);
    this.db.orgMembers = this.db.orgMembers.filter((m) => m.teamKey !== unitKey);
  }

  async listOrgMembers(): Promise<OrgMember[]> {
    return [...this.db.orgMembers].sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async listAssistantSettings(staffId: string): Promise<AssistantSetting[]> {
    return this.db.assistantSettings.filter((s) => s.staffId === staffId);
  }

  async upsertAssistantSetting(staffId: string, settingKey: string, content: string): Promise<void> {
    const found = this.db.assistantSettings.find(
      (s) => s.staffId === staffId && s.settingKey === settingKey
    );
    if (found) {
      found.content = content;
      found.updatedAt = new Date();
    } else {
      this.db.assistantSettings.push({
        id: randomUUID(),
        staffId,
        settingKey,
        content,
        updatedAt: new Date(),
      });
    }
  }

  async setOrgTeamMembers(
    teamKey: string,
    members: { staffId: string; roleLabel: string }[]
  ): Promise<void> {
    this.db.orgMembers = this.db.orgMembers.filter((m) => m.teamKey !== teamKey);
    members.forEach((m, i) => {
      this.db.orgMembers.push({
        id: randomUUID(),
        teamKey,
        staffId: m.staffId,
        roleLabel: m.roleLabel,
        sortOrder: i,
      });
    });
  }

  async createAbsenceReport(input: Omit<AbsenceReport, "id" | "createdAt">): Promise<AbsenceReport> {
    const created: AbsenceReport = { id: randomUUID(), createdAt: new Date(), ...input };
    this.db.absenceReports.push(created);
    return created;
  }

  async listAbsenceReports(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<AbsenceReport[]> {
    return this.db.absenceReports
      .filter(
        (r) =>
          r.absenceDate >= filter.from &&
          r.absenceDate <= filter.to &&
          (!filter.staffId || r.staffId === filter.staffId)
      )
      .sort((a, b) => a.absenceDate.localeCompare(b.absenceDate));
  }

  async getAbsenceReport(id: string): Promise<AbsenceReport | null> {
    return this.db.absenceReports.find((r) => r.id === id) ?? null;
  }

  async deleteAbsenceReport(id: string): Promise<void> {
    this.db.absenceReports = this.db.absenceReports.filter((r) => r.id !== id);
  }

  async createOrderRequest(
    input: Omit<OrderRequest, "id" | "status" | "createdAt" | "updatedAt">
  ): Promise<OrderRequest> {
    const created: OrderRequest = {
      id: randomUUID(),
      status: "requested",
      createdAt: new Date(),
      updatedAt: new Date(),
      ...input,
    };
    this.db.orderRequests.push(created);
    return created;
  }

  async listOrderRequests(filter: {
    staffId?: string;
    from: Date;
    to: Date;
  }): Promise<OrderRequest[]> {
    return this.db.orderRequests
      .filter(
        (r) =>
          r.createdAt >= filter.from &&
          r.createdAt < filter.to &&
          (!filter.staffId || r.staffId === filter.staffId)
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async updateOrderStatus(id: string, status: OrderStatus): Promise<void> {
    const found = this.db.orderRequests.find((r) => r.id === id);
    if (found) {
      found.status = status;
      found.updatedAt = new Date();
    }
  }

  async upsertDailyPlan(input: {
    staffId: string;
    planDate: string;
    fields: DailyPlanFields;
    photo: string;
  }): Promise<void> {
    const found = this.db.dailyPlans.find(
      (p) => p.staffId === input.staffId && p.planDate === input.planDate
    );
    if (found) {
      found.fields = input.fields;
      found.photo = input.photo;
      found.seenBy = null; // 編集したら「見ました」はリセット
      found.seenAt = null;
    } else {
      this.db.dailyPlans.push({
        id: randomUUID(),
        staffId: input.staffId,
        planDate: input.planDate,
        content: "",
        fields: input.fields,
        photo: input.photo,
        seenBy: null,
        seenAt: null,
      });
    }
  }

  async markDailyPlanSeen(staffId: string, planDate: string, seenBy: string): Promise<void> {
    const found = this.db.dailyPlans.find((p) => p.staffId === staffId && p.planDate === planDate);
    if (found) {
      found.seenBy = seenBy;
      found.seenAt = new Date();
    }
  }

  async listDailyPlans(planDate: string): Promise<DailyPlan[]> {
    return this.db.dailyPlans.filter((p) => p.planDate === planDate);
  }

  async listIdealSchedules(staffId: string): Promise<IdealSchedule[]> {
    return this.db.idealSchedules.filter((s) => s.staffId === staffId);
  }

  async upsertIdealSchedule(input: {
    staffId: string;
    scope: string;
    content: string;
    image: string;
  }): Promise<void> {
    const found = this.db.idealSchedules.find(
      (s) => s.staffId === input.staffId && s.scope === input.scope
    );
    if (found) {
      found.content = input.content;
      found.image = input.image;
      found.updatedAt = new Date();
    } else {
      this.db.idealSchedules.push({
        id: randomUUID(),
        staffId: input.staffId,
        scope: input.scope,
        content: input.content,
        image: input.image,
        updatedAt: new Date(),
      });
    }
  }

  async listSchedulePresets(): Promise<SchedulePreset[]> {
    return [...this.db.schedulePresets].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label)
    );
  }

  async addSchedulePreset(label: string): Promise<void> {
    if (!this.db.schedulePresets.some((p) => p.label === label)) {
      this.db.schedulePresets.push({ id: randomUUID(), label, sortOrder: 500 });
    }
  }

  async deleteSchedulePreset(id: string): Promise<void> {
    this.db.schedulePresets = this.db.schedulePresets.filter((p) => p.id !== id);
  }

  // ---- 来店前カウンセリングの案内（SMSでURL送付） ----

  async createCounselingInvite(input: {
    customerName: string;
    phone: string;
    createdBy: string;
  }): Promise<CounselingInvite> {
    const created: CounselingInvite = {
      id: randomUUID(),
      token: randomBytes(18).toString("base64url"),
      customerName: input.customerName,
      phone: input.phone,
      customerId: null,
      responseId: null,
      createdBy: input.createdBy,
      createdAt: new Date(),
      answeredAt: null,
    };
    this.db.counselingInvites.push(created);
    return { ...created };
  }

  async getCounselingInviteByToken(token: string): Promise<CounselingInvite | null> {
    const found = this.db.counselingInvites.find((i) => i.token === token);
    return found ? { ...found } : null;
  }

  async listCounselingInvites(limit = 30): Promise<CounselingInvite[]> {
    return [...this.db.counselingInvites]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((i) => ({ ...i }));
  }

  async markCounselingInviteAnswered(
    id: string,
    customerId: string,
    responseId: string
  ): Promise<void> {
    const found = this.db.counselingInvites.find((i) => i.id === id);
    if (found) {
      found.customerId = customerId;
      found.responseId = responseId;
      found.answeredAt = new Date();
    }
  }

  async deleteCounselingInvite(id: string): Promise<void> {
    this.db.counselingInvites = this.db.counselingInvites.filter((i) => i.id !== id);
  }

  // ---- タスク管理（ルーティン／依頼／幹部タスク） ----

  async createStaffTask(
    input: Omit<StaffTask, "id" | "doneAt" | "createdAt" | "updatedAt">
  ): Promise<StaffTask> {
    const created: StaffTask = {
      ...input,
      id: randomUUID(),
      doneAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.db.staffTasks.push(created);
    return { ...created };
  }

  async getStaffTask(id: string): Promise<StaffTask | null> {
    const found = this.db.staffTasks.find((t) => t.id === id);
    return found ? { ...found } : null;
  }

  async listStaffTasks(filter?: {
    kind?: TaskKind;
    taskType?: TaskType;
    assigneeStaffId?: string;
    createdBy?: string;
    includeDone?: boolean;
  }): Promise<StaffTask[]> {
    return this.db.staffTasks
      .filter(
        (t) =>
          (!filter?.kind || t.kind === filter.kind) &&
          (!filter?.taskType || t.taskType === filter.taskType) &&
          (!filter?.assigneeStaffId || t.assigneeStaffId === filter.assigneeStaffId) &&
          (!filter?.createdBy || t.createdBy === filter.createdBy) &&
          (filter?.includeDone || t.status !== "done")
      )
      .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || a.createdAt.getTime() - b.createdAt.getTime())
      .map((t) => ({ ...t }));
  }

  async updateStaffTask(
    id: string,
    patch: Partial<
      Pick<StaffTask, "title" | "note" | "assigneeStaffId" | "dueDate" | "repeat" | "repeatDays" | "status">
    >
  ): Promise<void> {
    const found = this.db.staffTasks.find((t) => t.id === id);
    if (!found) return;
    Object.assign(found, patch);
    if (patch.status !== undefined) {
      found.doneAt = patch.status === "done" ? new Date() : null;
    }
    found.updatedAt = new Date();
  }

  async deleteStaffTask(id: string): Promise<void> {
    this.db.staffTasks = this.db.staffTasks.filter((t) => t.id !== id);
    this.db.taskCompletions = this.db.taskCompletions.filter((c) => c.taskId !== id);
  }

  async setTaskCompletion(taskId: string, date: string, staffId: string, done: boolean): Promise<void> {
    this.db.taskCompletions = this.db.taskCompletions.filter(
      (c) => !(c.taskId === taskId && c.date === date)
    );
    if (done) {
      this.db.taskCompletions.push({
        id: randomUUID(),
        taskId,
        date,
        doneBy: staffId,
        doneAt: new Date(),
      });
    }
  }

  async listTaskCompletions(filter: {
    from: string;
    to: string;
    taskIds?: string[];
  }): Promise<TaskCompletion[]> {
    return this.db.taskCompletions
      .filter(
        (c) =>
          c.date >= filter.from &&
          c.date <= filter.to &&
          (!filter.taskIds || filter.taskIds.includes(c.taskId))
      )
      .map((c) => ({ ...c }));
  }

  // ---- 幹部：日報の気づき確認 ----

  async listExecNoticeChecks(reportIds: string[]): Promise<ExecNoticeCheck[]> {
    return this.db.execNoticeChecks
      .filter((c) => reportIds.includes(c.reportId))
      .map((c) => ({ ...c }));
  }

  async setExecNoticeChecked(reportId: string, staffId: string, checked: boolean): Promise<void> {
    this.db.execNoticeChecks = this.db.execNoticeChecks.filter((c) => c.reportId !== reportId);
    if (checked) {
      this.db.execNoticeChecks.push({
        id: randomUUID(),
        reportId,
        checkedBy: staffId,
        checkedAt: new Date(),
      });
    }
  }

  // ---- 社内トークルーム ----

  async listChatRooms(staffId: string): Promise<ChatRoom[]> {
    const myRoomIds = new Set(
      this.db.chatMembers.filter((m) => m.staffId === staffId).map((m) => m.roomId)
    );
    return this.db.chatRooms
      .filter((r) => myRoomIds.has(r.id))
      .map(({ dmKey: _dk, ...r }) => ({ ...r }));
  }

  async getChatRoom(roomId: string): Promise<ChatRoom | null> {
    const found = this.db.chatRooms.find((r) => r.id === roomId);
    if (!found) return null;
    const { dmKey: _dk, ...r } = found;
    return { ...r };
  }

  async listChatMembers(roomIds: string[]): Promise<ChatMember[]> {
    return this.db.chatMembers.filter((m) => roomIds.includes(m.roomId)).map((m) => ({ ...m }));
  }

  async getOrCreateDmRoom(staffA: string, staffB: string): Promise<ChatRoom> {
    const dmKey = `dm:${[staffA, staffB].sort().join(":")}`;
    const found = this.db.chatRooms.find((r) => r.dmKey === dmKey);
    if (found) {
      const { dmKey: _dk, ...r } = found;
      return { ...r };
    }
    const created = {
      id: randomUUID(),
      name: "",
      isGroup: false,
      dmKey,
      roomKey: "",
      createdBy: staffA,
      createdAt: new Date(),
    };
    this.db.chatRooms.push(created);
    // 作成直後に相手側が「全部未読」にならないよう、既読は作成時刻から始める
    this.db.chatMembers.push(
      { roomId: created.id, staffId: staffA, lastReadAt: new Date() },
      { roomId: created.id, staffId: staffB, lastReadAt: new Date() }
    );
    const { dmKey: _dk, ...r } = created;
    return { ...r };
  }

  async createGroupRoom(name: string, createdBy: string, memberIds: string[]): Promise<ChatRoom> {
    const created = {
      id: randomUUID(),
      name,
      isGroup: true,
      dmKey: "",
      roomKey: "",
      createdBy,
      createdAt: new Date(),
    };
    this.db.chatRooms.push(created);
    // 自分が入らないグループも作れる（memberIds がそのまま参加者になる）
    for (const staffId of [...new Set(memberIds)]) {
      this.db.chatMembers.push({ roomId: created.id, staffId, lastReadAt: new Date() });
    }
    const { dmKey: _dk, ...r } = created;
    return { ...r };
  }

  async updateGroupRoom(
    roomId: string,
    patch: { name?: string; memberIds?: string[] }
  ): Promise<void> {
    const room = this.db.chatRooms.find((r) => r.id === roomId);
    if (!room || !room.isGroup) return;
    if (patch.name !== undefined) room.name = patch.name;
    if (patch.memberIds) {
      const next = new Set(patch.memberIds);
      const current = this.db.chatMembers.filter((m) => m.roomId === roomId);
      // 外れた人を消し、増えた人を足す（既読の位置は残す）
      for (const m of current) {
        if (!next.has(m.staffId)) {
          this.db.chatMembers.splice(this.db.chatMembers.indexOf(m), 1);
        }
      }
      const existing = new Set(
        this.db.chatMembers.filter((m) => m.roomId === roomId).map((m) => m.staffId)
      );
      for (const staffId of next) {
        if (!existing.has(staffId)) {
          this.db.chatMembers.push({ roomId, staffId, lastReadAt: new Date() });
        }
      }
    }
  }

  async ensureAllRoom(staffIds: string[]): Promise<ChatRoom> {
    let room = this.db.chatRooms.find((r) => r.roomKey === ALL_ROOM_KEY);
    if (!room) {
      room = {
        id: randomUUID(),
        name: ALL_ROOM_NAME,
        isGroup: true,
        dmKey: "",
        roomKey: ALL_ROOM_KEY,
        createdBy: staffIds[0] ?? "",
        createdAt: new Date(),
      };
      this.db.chatRooms.push(room);
    }
    // 在籍者は全員参加（あとから入った人も自動で入る）
    const joined = new Set(
      this.db.chatMembers.filter((m) => m.roomId === room!.id).map((m) => m.staffId)
    );
    for (const staffId of staffIds) {
      if (!joined.has(staffId)) {
        this.db.chatMembers.push({ roomId: room.id, staffId, lastReadAt: new Date(0) });
      }
    }
    const { dmKey: _dk, ...r } = room;
    return { ...r };
  }

  async listChatMessages(roomId: string, limit = 100): Promise<ChatMessage[]> {
    return this.db.chatMessages
      .filter((m) => m.roomId === roomId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(-limit)
      .map((m) => ({ ...m }));
  }

  async listChatMessagesForRooms(roomIds: string[], limit = 300): Promise<ChatMessage[]> {
    return this.db.chatMessages
      .filter((m) => roomIds.includes(m.roomId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((m) => ({ ...m }));
  }

  async listChatMessagesByIds(ids: string[]): Promise<ChatMessage[]> {
    return this.db.chatMessages.filter((m) => ids.includes(m.id)).map((m) => ({ ...m }));
  }

  async listPinnedChatMessages(roomId: string): Promise<ChatMessage[]> {
    return this.db.chatMessages
      .filter((m) => m.roomId === roomId && m.pinned && !m.deleted)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((m) => ({ ...m }));
  }

  async listAnnouncedChatMessages(limit = 5): Promise<ChatMessage[]> {
    return this.db.chatMessages
      .filter((m) => m.announcedAt && !m.deleted)
      .sort((a, b) => b.announcedAt!.getTime() - a.announcedAt!.getTime())
      .slice(0, limit)
      .map((m) => ({ ...m }));
  }

  async createChatMessage(input: ChatMessageInput): Promise<ChatMessage> {
    const created: ChatMessage = {
      id: randomUUID(),
      roomId: input.roomId,
      senderId: input.senderId,
      body: input.body,
      image: input.image,
      file: input.file ?? "",
      fileName: input.fileName ?? "",
      replyToId: input.replyToId ?? "",
      mentions: input.mentions ?? [],
      pinned: false,
      announcedAt: null,
      announcedBy: null,
      deleted: false,
      createdAt: new Date(),
    };
    this.db.chatMessages.push(created);
    // 自分の送信は既読扱いにする
    const me = this.db.chatMembers.find(
      (m) => m.roomId === input.roomId && m.staffId === input.senderId
    );
    if (me) me.lastReadAt = new Date();
    return { ...created };
  }

  async deleteChatMessage(id: string, staffId: string): Promise<void> {
    const found = this.db.chatMessages.find((m) => m.id === id && m.senderId === staffId);
    if (found) {
      found.deleted = true;
      found.body = "";
      found.image = "";
      found.file = "";
      found.fileName = "";
      found.pinned = false;
      found.announcedAt = null;
    }
  }

  async setChatMessagePinned(id: string, pinned: boolean): Promise<void> {
    const found = this.db.chatMessages.find((m) => m.id === id);
    if (found && !found.deleted) found.pinned = pinned;
  }

  async setChatMessageAnnounced(id: string, staffId: string, announced: boolean): Promise<void> {
    const found = this.db.chatMessages.find((m) => m.id === id);
    if (!found || found.deleted) return;
    found.announcedAt = announced ? new Date() : null;
    found.announcedBy = announced ? staffId : null;
  }

  async markChatRead(roomId: string, staffId: string): Promise<void> {
    const found = this.db.chatMembers.find((m) => m.roomId === roomId && m.staffId === staffId);
    if (found) found.lastReadAt = new Date();
  }

  async toggleChatReaction(messageId: string, staffId: string, emoji: string): Promise<void> {
    const idx = this.db.chatReactions.findIndex(
      (r) => r.messageId === messageId && r.staffId === staffId && r.emoji === emoji
    );
    if (idx >= 0) this.db.chatReactions.splice(idx, 1);
    else this.db.chatReactions.push({ messageId, staffId, emoji });
  }

  async listChatReactions(messageIds: string[]): Promise<ChatReaction[]> {
    return this.db.chatReactions
      .filter((r) => messageIds.includes(r.messageId))
      .map((r) => ({ ...r }));
  }

  async listChatMembersByStaff(staffIds: string[]): Promise<ChatMember[]> {
    const ids = new Set(staffIds);
    return this.db.chatMembers.filter((m) => ids.has(m.staffId)).map((m) => ({ ...m }));
  }

  async listChatMessageMeta(roomIds: string[], from: Date, to: Date): Promise<ChatMessageMeta[]> {
    const rooms = new Set(roomIds);
    return this.db.chatMessages
      .filter((m) => rooms.has(m.roomId) && m.createdAt >= from && m.createdAt <= to)
      .map((m) => ({ id: m.id, roomId: m.roomId, senderId: m.senderId, createdAt: m.createdAt, deleted: m.deleted }));
  }

  async acknowledgeChatMessage(messageId: string, staffId: string): Promise<void> {
    const exists = this.db.chatAcknowledgements.some((a) => a.messageId === messageId && a.staffId === staffId);
    if (!exists) this.db.chatAcknowledgements.push({ messageId, staffId, acknowledgedAt: new Date() });
  }

  async listChatAcknowledgements(messageIds: string[]): Promise<ChatAcknowledgement[]> {
    const ids = new Set(messageIds);
    return this.db.chatAcknowledgements.filter((a) => ids.has(a.messageId)).map((a) => ({ ...a }));
  }

  // ---- AIしもん（相談の記録） ----

  async addAiShimonMessages(rows: Omit<AiShimonMessage, "id">[]): Promise<void> {
    for (const row of rows) this.db.aiShimonMessages.push({ ...row, id: randomUUID() });
  }

  async listAiShimonThreads(filter?: { staffId?: string; limit?: number }): Promise<AiShimonThread[]> {
    const users = this.db.aiShimonMessages.filter(
      (m) => m.role === "user" && (!filter?.staffId || m.staffId === filter.staffId)
    );
    return summarizeThreads(users, filter?.limit ?? 100);
  }

  async listAiShimonMessages(staffId: string, threadId: string): Promise<AiShimonMessage[]> {
    return this.db.aiShimonMessages
      .filter((m) => m.staffId === staffId && m.threadId === threadId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((m) => ({ ...m }));
  }

  // ---- 会議体マスタ ----

  async listCommittees(): Promise<Committee[]> {
    return this.db.committees
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({ ...c, orgTeams: [...c.orgTeams], memberStaffIds: [...c.memberStaffIds], prechecks: [...c.prechecks] }));
  }

  async upsertCommittee(input: Omit<Committee, "id">): Promise<void> {
    const found = this.db.committees.find((c) => c.committeeKey === input.committeeKey);
    if (found) Object.assign(found, input);
    else this.db.committees.push({ id: randomUUID(), ...input });
  }

  async deleteCommittee(committeeKey: string): Promise<void> {
    const idx = this.db.committees.findIndex((c) => c.committeeKey === committeeKey);
    if (idx >= 0) this.db.committees.splice(idx, 1);
  }

  // ---- 店長・副店長のルーティン業務 ----

  async listManagerRoutines(): Promise<ManagerRoutine[]> {
    const order: Record<RoutineCycle, number> = { daily: 0, weekly: 1, monthly: 2 };
    return this.db.managerRoutines
      .slice()
      .sort((a, b) => order[a.cycle] - order[b.cycle] || a.sortOrder - b.sortOrder)
      .map((r) => ({ ...r }));
  }

  async createManagerRoutine(input: Omit<ManagerRoutine, "id">): Promise<ManagerRoutine> {
    const created: ManagerRoutine = { id: randomUUID(), ...input };
    this.db.managerRoutines.push(created);
    return { ...created };
  }

  async updateManagerRoutine(
    id: string,
    patch: Partial<Omit<ManagerRoutine, "id">>
  ): Promise<void> {
    const found = this.db.managerRoutines.find((r) => r.id === id);
    if (found) Object.assign(found, patch);
  }

  async deleteManagerRoutine(id: string): Promise<void> {
    const idx = this.db.managerRoutines.findIndex((r) => r.id === id);
    if (idx >= 0) this.db.managerRoutines.splice(idx, 1);
    this.db.managerRoutineChecks = this.db.managerRoutineChecks.filter((c) => c.routineId !== id);
  }

  async setManagerRoutineChecked(input: {
    routineId: string;
    periodKey: string;
    subjectKey: string;
    storeId: string | null;
    staffId: string;
    checked: boolean;
  }): Promise<void> {
    const idx = this.db.managerRoutineChecks.findIndex(
      (c) =>
        c.routineId === input.routineId &&
        c.periodKey === input.periodKey &&
        c.subjectKey === input.subjectKey
    );
    if (input.checked) {
      if (idx >= 0) return;
      this.db.managerRoutineChecks.push({
        id: randomUUID(),
        routineId: input.routineId,
        periodKey: input.periodKey,
        staffId: input.staffId,
        subjectKey: input.subjectKey,
        storeId: input.storeId,
        checkedAt: new Date(),
      });
    } else if (idx >= 0) {
      this.db.managerRoutineChecks.splice(idx, 1);
    }
  }

  async listManagerRoutineChecks(periodKeys: string[]): Promise<ManagerRoutineCheck[]> {
    return this.db.managerRoutineChecks
      .filter((c) => periodKeys.includes(c.periodKey))
      .map((c) => ({ ...c }));
  }

  // ---- アプリ設定 ----

  async listAppSettings(): Promise<AppSetting[]> {
    return this.db.appSettings.map((a) => ({ ...a }));
  }

  async listPushSubscriptions(staffIds: string[]): Promise<PushSubscriptionRow[]> {
    const ids = new Set(staffIds);
    return this.db.pushSubscriptions.filter((p) => ids.has(p.staffId)).map((p) => ({ ...p }));
  }

  async upsertPushSubscription(input: {
    staffId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent: string;
  }): Promise<void> {
    const found = this.db.pushSubscriptions.find((p) => p.endpoint === input.endpoint);
    if (found) {
      Object.assign(found, input);
    } else {
      this.db.pushSubscriptions.push({ id: randomUUID(), ...input, createdAt: new Date() });
    }
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    this.db.pushSubscriptions = this.db.pushSubscriptions.filter((p) => p.endpoint !== endpoint);
  }

  // ---- ホームの朝の画面 ----

  async listDailyWords(): Promise<DailyWord[]> {
    return this.db.dailyWords
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.getTime() - b.createdAt.getTime())
      .map((w) => ({ ...w }));
  }

  async createDailyWord(body: string): Promise<DailyWord> {
    const maxOrder = Math.max(0, ...this.db.dailyWords.map((w) => w.sortOrder));
    const created: DailyWord = { id: randomUUID(), body, sortOrder: maxOrder + 10, isActive: true, createdAt: new Date() };
    this.db.dailyWords.push(created);
    return { ...created };
  }

  async updateDailyWord(id: string, patch: Partial<Pick<DailyWord, "body" | "sortOrder" | "isActive">>): Promise<void> {
    const found = this.db.dailyWords.find((w) => w.id === id);
    if (found) Object.assign(found, patch);
  }

  async deleteDailyWord(id: string): Promise<void> {
    this.db.dailyWords = this.db.dailyWords.filter((w) => w.id !== id);
    for (const row of this.db.dailyWordShown) if (row.wordId === id) row.wordId = null;
  }

  async listDailyWordShown(limit: number): Promise<DailyWordShown[]> {
    return this.db.dailyWordShown
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async recordDailyWordShown(date: string, wordId: string): Promise<void> {
    if (!this.db.dailyWordShown.some((r) => r.date === date)) this.db.dailyWordShown.push({ date, wordId });
  }

  async getDailyBrief(staffId: string, date: string): Promise<DailyBrief | null> {
    const found = this.db.dailyBriefs.find((b) => b.staffId === staffId && b.date === date);
    return found ? { ...found, items: found.items.map((i) => ({ ...i })) } : null;
  }

  async saveDailyBrief(input: Omit<DailyBrief, "createdAt">): Promise<void> {
    if (this.db.dailyBriefs.some((b) => b.staffId === input.staffId && b.date === input.date)) return;
    this.db.dailyBriefs.push({ ...input, createdAt: new Date() });
  }

  async listPushPreferences(staffIds: string[]): Promise<PushPreference[]> {
    const ids = new Set(staffIds);
    return this.db.pushPreferences
      .filter((p) => ids.has(p.staffId))
      .map((p) => ({ ...p, disabledKinds: [...p.disabledKinds] }));
  }

  async setPushPreference(staffId: string, disabledKinds: string[]): Promise<void> {
    const found = this.db.pushPreferences.find((p) => p.staffId === staffId);
    const kinds = [...new Set(disabledKinds)];
    if (found) {
      found.disabledKinds = kinds;
      found.updatedAt = new Date();
    } else {
      this.db.pushPreferences.push({ staffId, disabledKinds: kinds, updatedAt: new Date() });
    }
  }

  async setAppSetting(key: string, value: string): Promise<void> {
    const found = this.db.appSettings.find((a) => a.key === key);
    if (found) found.value = value;
    else this.db.appSettings.push({ key, value });
  }

  // ---- 社内SNS（サンクスカード） ----

  async createThanksPost(input: Omit<ThanksPost, "id" | "createdAt">): Promise<ThanksPost> {
    const created: ThanksPost = { ...input, id: randomUUID(), createdAt: new Date() };
    this.db.thanksPosts.push(created);
    return { ...created };
  }

  async listThanksPosts(filter?: {
    from?: Date;
    to?: Date;
    limit?: number;
  }): Promise<ThanksPost[]> {
    return this.db.thanksPosts
      .filter(
        (p) =>
          (!filter?.from || p.createdAt >= filter.from) &&
          (!filter?.to || p.createdAt < filter.to)
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, filter?.limit ?? 100)
      .map((p) => ({ ...p }));
  }

  async toggleThanksLike(postId: string, staffId: string): Promise<void> {
    const idx = this.db.thanksLikes.findIndex(
      (l) => l.postId === postId && l.staffId === staffId
    );
    if (idx >= 0) this.db.thanksLikes.splice(idx, 1);
    else this.db.thanksLikes.push({ postId, staffId });
  }

  async listThanksLikes(postIds: string[]): Promise<ThanksLike[]> {
    return this.db.thanksLikes.filter((l) => postIds.includes(l.postId)).map((l) => ({ ...l }));
  }

  async createThanksComment(input: Omit<ThanksComment, "id" | "createdAt">): Promise<ThanksComment> {
    const created: ThanksComment = { ...input, id: randomUUID(), createdAt: new Date() };
    this.db.thanksComments.push(created);
    return { ...created };
  }

  async listThanksComments(postIds: string[]): Promise<ThanksComment[]> {
    return this.db.thanksComments
      .filter((c) => postIds.includes(c.postId))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((c) => ({ ...c }));
  }
}

// 開発時のホットリロードでもデータが消えないよう globalThis に保持する
const globalForMock = globalThis as unknown as { __eryesMockStore?: MockStore };

export function getMockStore(): MockStore {
  if (!globalForMock.__eryesMockStore) {
    globalForMock.__eryesMockStore = new MockStore();
  }
  return globalForMock.__eryesMockStore;
}
