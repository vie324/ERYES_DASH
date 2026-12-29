// Supabase（PostgreSQL）実装。SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 設定時に使われる。
// すべてサーバー側からサービスロールで接続する（認証は自前のセッションCookieで行うため、
// RLSは全テーブル「拒否」のままでよい。詳細は supabase/schema.sql を参照）。

import { randomBytes } from "crypto";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { monthRange } from "@/lib/date";
import { DEFAULT_ORG_UNITS } from "@/lib/eni/org";
import { committeesFromTemplates } from "@/lib/eni/committees";
import { ALL_ROOM_KEY, ALL_ROOM_NAME } from "@/lib/chat";
import { summarizeThreads } from "@/lib/ai-shimon/threads";
import { normalizeTaskType } from "@/lib/tasks";
import { normalizeAudience } from "@/lib/eni/routines";
import { BIRTH_DATE_NOT_READY } from "@/lib/birthday";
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

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

const mapStore = (r: Row): Store => ({
  id: r.id,
  name: r.name,
  address: r.address,
  lat: Number(r.lat),
  lng: Number(r.lng),
  gpsRadiusM: r.gps_radius_m,
  attendanceEnabled: r.attendance_enabled,
  // 列が無い（schema.sql を流し直す前の）DBでは、定休日なし・月の休みの数は決めない
  closedWeekdays: Array.isArray(r.closed_weekdays)
    ? r.closed_weekdays.map(Number).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6)
    : [],
  monthlyDaysOff: Number(r.monthly_days_off ?? 0) || 0,
});

const mapStoreCalendarDay = (r: Row): StoreCalendarDay => ({
  storeId: r.store_id,
  date: r.date,
  dayStatus: r.day_status === "closed" || r.day_status === "open" ? r.day_status : "",
  closedLabel: r.closed_label ?? "",
  countsAsDayOff: r.counts_as_day_off === true,
  note: r.note ?? "",
});

const mapStaff = (r: Row): Staff => ({
  id: r.id,
  storeId: r.store_id,
  name: r.name,
  loginId: r.login_id,
  role: r.role,
  jobType: r.job_type ?? "",
  rank: r.rank ?? "",
  isExecutive: r.is_executive ?? false,
  // 列が無い（schema.sql を流し直す前の）DBでは誰も代表にならない＝相談の記録はアプリから読めない
  isOwner: r.is_owner === true,
  mission: r.mission ?? "",
  tiers: Number(r.tiers ?? 1) || 1,
  themeColor: r.theme_color ?? "",
  fixedOvertimeHours: r.fixed_overtime_hours,
  isActive: r.is_active,
  // 列が無い（schema.sql を流し直す前の）DBでは担当店舗なし
  managedStoreIds: Array.isArray(r.managed_store_ids) ? r.managed_store_ids.map(String) : [],
  // 列が無いDBでは呼び名なし（名前を出す）
  nickname: r.nickname ?? "",
});

const mapCustomer = (r: Row): Customer => ({
  id: r.id,
  lineUserId: r.line_user_id,
  fullName: r.full_name,
  phone: r.phone ?? "",
  createdAt: new Date(r.created_at),
});

const mapDailyReportComment = (r: Row): DailyReportComment => ({
  id: r.id,
  reportId: r.report_id,
  staffId: r.staff_id,
  body: r.body ?? "",
  createdAt: new Date(r.created_at),
});

const mapAppNotification = (r: Row): AppNotification => ({
  id: r.id,
  staffId: r.staff_id,
  kind: r.kind ?? "",
  title: r.title ?? "",
  body: r.body ?? "",
  href: r.href ?? "",
  refId: r.ref_id ?? "",
  createdAt: new Date(r.created_at),
  readAt: r.read_at ? new Date(r.read_at) : null,
});

const mapNoticeLog = (r: Row): AppointmentNoticeLog => ({
  id: r.id,
  appointmentId: r.appointment_id,
  customerId: r.customer_id,
  kind: r.kind,
  scheduledFor: new Date(r.scheduled_for),
  status: r.status,
  mode: r.mode ?? "",
  body: r.body ?? "",
  error: r.error ?? "",
  createdAt: new Date(r.created_at),
});

const mapCounseling = (r: Row): CounselingResponse => ({
  id: r.id,
  customerId: r.customer_id,
  answers: r.answers ?? {},
  status: r.status,
  submittedAt: new Date(r.submitted_at),
  confirmedBy: r.confirmed_by,
  confirmedAt: r.confirmed_at ? new Date(r.confirmed_at) : null,
});

const mapCounselingInvite = (r: Row): CounselingInvite => ({
  id: r.id,
  token: r.token,
  customerName: r.customer_name ?? "",
  phone: r.phone ?? "",
  customerId: r.customer_id ?? null,
  responseId: r.response_id ?? null,
  createdBy: r.created_by,
  createdAt: new Date(r.created_at),
  answeredAt: r.answered_at ? new Date(r.answered_at) : null,
});

const mapReport = (r: Row): DailyReport => ({
  id: r.id,
  staffId: r.staff_id,
  reportDate: r.report_date,
  newClients: r.new_clients,
  repeatClients: r.repeat_clients,
  nextBookings: r.next_bookings,
  serviceSales: r.service_sales,
  optionSales: r.option_sales,
  retailSales: r.retail_sales,
  memo: r.memo ?? "",
  goodPoint: r.good_point ?? "",
  improvement: r.improvement ?? "",
  message: r.message ?? "",
});

const mapCashReport = (r: Row): CashReport => ({
  id: r.id,
  storeId: r.store_id,
  reportDate: r.report_date,
  cashSales: r.cash_sales,
  registerBalance: r.register_balance,
  movedToSafe: r.moved_to_safe,
  changeFund: r.change_fund,
  safeBalance: r.safe_balance,
  bankDeposit: r.bank_deposit,
  memo: r.memo ?? "",
  createdBy: r.created_by,
  updatedAt: new Date(r.updated_at),
});

const mapAttendance = (r: Row): Attendance => ({
  id: r.id,
  staffId: r.staff_id,
  storeId: r.store_id,
  punchType: r.punch_type,
  punchedAt: new Date(r.punched_at),
  lat: Number(r.lat),
  lng: Number(r.lng),
  distanceM: Number(r.distance_m),
  isValid: r.is_valid,
});

const mapAppointment = (r: Row): NextAppointment => ({
  id: r.id,
  customerId: r.customer_id,
  scheduledAt: new Date(r.scheduled_at),
  staffId: r.staff_id,
  status: r.status ?? "scheduled",
  requestedNewAt: r.requested_new_at ? new Date(r.requested_new_at) : null,
  changeNote: r.change_note ?? "",
  reminderSentAt: r.reminder_sent_at ? new Date(r.reminder_sent_at) : null,
  preReminderSentAt: r.pre_reminder_sent_at ? new Date(r.pre_reminder_sent_at) : null,
  createdAt: new Date(r.created_at),
});

const mapWorkPattern = (r: Row): WorkPatternDay => ({
  staffId: r.staff_id,
  weekday: r.weekday,
  isWorking: r.is_working,
  startTime: r.start_time ?? "",
  endTime: r.end_time ?? "",
});

const mapDayoffRequest = (r: Row): DayoffRequest => ({
  id: r.id,
  staffId: r.staff_id,
  date: r.date,
  reason: r.reason ?? "",
  paidLeave: r.paid_leave ?? false,
  createdAt: new Date(r.created_at),
});

const mapScheduleOverride = (r: Row): ScheduleOverride => ({
  id: r.id,
  staffId: r.staff_id,
  date: r.date,
  isWorking: r.is_working,
  startTime: r.start_time ?? "",
  endTime: r.end_time ?? "",
  note: r.note ?? "",
});

const mapEniReport = (r: Row): EniReport => ({
  id: r.id,
  staffId: r.staff_id,
  periodKey: r.period_key,
  answers: r.answers ?? {},
  comment: r.comment ?? "",
  commentedBy: r.commented_by ?? null,
  updatedAt: new Date(r.updated_at),
});

const mapPracticeRecord = (r: Row): PracticeRecord => ({
  id: r.id,
  staffId: r.staff_id,
  practiceDate: r.practice_date,
  minutes: r.minutes,
  partnerStaffId: r.partner_staff_id,
  partnerName: r.partner_name ?? "",
  content: r.content ?? "",
  createdAt: new Date(r.created_at),
});

const mapPracticePair = (r: Row): PracticePair => ({
  id: r.id,
  targetMonth: r.target_month,
  memberStaffId: r.member_staff_id,
  partnerStaffId: r.partner_staff_id,
});

const mapMeeting = (r: Row): Meeting => ({
  id: r.id,
  meetingType: r.meeting_type,
  committee: r.committee ?? "",
  title: r.title ?? "",
  agenda: r.agenda ?? "",
  meetingDate: r.meeting_date,
  startTime: r.start_time ?? "",
  hostStaffId: r.host_staff_id,
  guestStaffId: r.guest_staff_id,
  participants: Array.isArray(r.participants) ? r.participants : [],
  minutesText: r.minutes_text ?? "",
  minutesPhoto: r.minutes_photo ?? "",
  minutesFile: r.minutes_file ?? "",
  minutesFileName: r.minutes_file_name ?? "",
  minutesAi: r.minutes_ai ?? false,
  minutesDone: r.minutes_done ?? false,
  createdBy: r.created_by,
  createdAt: new Date(r.created_at),
});

const mapMeetingTask = (r: Row): MeetingTask => ({
  id: r.id,
  meetingId: r.meeting_id,
  title: r.title ?? "",
  assigneeStaffId: r.assignee_staff_id ?? null,
  assigneeName: r.assignee_name ?? "",
  dueDate: r.due_date ?? "",
  done: r.done ?? false,
  sortOrder: r.sort_order ?? 0,
  createdAt: new Date(r.created_at),
});

const mapOrgUnit = (r: Row): OrgUnit => ({
  id: r.id,
  chartKey: r.chart_key ?? "company",
  unitKey: r.unit_key,
  parentKey: r.parent_key ?? "",
  name: r.name,
  mission: r.mission ?? "",
  meetingKey: r.meeting_key ?? "",
  color: r.color ?? "#94815a",
  sortOrder: r.sort_order ?? 0,
});

const mapAssistantSetting = (r: Row): AssistantSetting => ({
  id: r.id,
  staffId: r.staff_id,
  settingKey: r.setting_key,
  content: r.content ?? "",
  updatedAt: new Date(r.updated_at),
});

const mapOrgMember = (r: Row): OrgMember => ({
  id: r.id,
  teamKey: r.team_key,
  staffId: r.staff_id,
  roleLabel: r.role_label ?? "",
  sortOrder: r.sort_order ?? 0,
});

const mapAbsenceReport = (r: Row): AbsenceReport => ({
  id: r.id,
  staffId: r.staff_id,
  absenceDate: r.absence_date,
  kind: r.kind,
  hours: Number(r.hours ?? 0),
  reason: r.reason ?? "",
  reportedBy: r.reported_by,
  createdAt: new Date(r.created_at),
});

const mapOrderRequest = (r: Row): OrderRequest => ({
  id: r.id,
  staffId: r.staff_id,
  category: r.category,
  itemName: r.item_name,
  quantity: r.quantity,
  note: r.note ?? "",
  supplierUrl: r.supplier_url ?? "",
  status: r.status,
  createdAt: new Date(r.created_at),
  updatedAt: new Date(r.updated_at),
});

const mapStaffTask = (r: Row): StaffTask => ({
  id: r.id,
  // 種類の列が無い（schema.sql を流し直す前の）DBでは、くり返しの有無で決める（移行と同じ決まり）
  taskType: normalizeTaskType(r.task_type, r.repeat_rule),
  kind: r.kind,
  title: r.title,
  note: r.note ?? "",
  assigneeStaffId: r.assignee_staff_id,
  createdBy: r.created_by,
  dueDate: r.due_date ?? "",
  repeat: r.repeat_rule ?? "",
  repeatDays: Array.isArray(r.repeat_days) ? r.repeat_days.map(Number) : [],
  status: r.status,
  doneAt: r.done_at ? new Date(r.done_at) : null,
  createdAt: new Date(r.created_at),
  updatedAt: new Date(r.updated_at),
});

const mapTaskCompletion = (r: Row): TaskCompletion => ({
  id: r.id,
  taskId: r.task_id,
  date: r.date,
  doneBy: r.done_by,
  doneAt: new Date(r.done_at),
});

const mapExecNoticeCheck = (r: Row): ExecNoticeCheck => ({
  id: r.id,
  reportId: r.report_id,
  checkedBy: r.checked_by,
  checkedAt: new Date(r.checked_at),
});

const mapChatRoom = (r: Row): ChatRoom => ({
  id: r.id,
  name: r.name ?? "",
  isGroup: r.is_group ?? false,
  roomKey: r.room_key ?? "",
  createdBy: r.created_by,
  createdAt: new Date(r.created_at),
});

const mapChatMember = (r: Row): ChatMember => ({
  roomId: r.room_id,
  staffId: r.staff_id,
  lastReadAt: new Date(r.last_read_at),
});

const mapChatMessage = (r: Row): ChatMessage => ({
  id: r.id,
  roomId: r.room_id,
  senderId: r.sender_id,
  body: r.body ?? "",
  image: r.image ?? "",
  file: r.file ?? "",
  fileName: r.file_name ?? "",
  replyToId: r.reply_to_id ?? "",
  mentions: Array.isArray(r.mentions) ? r.mentions : [],
  pinned: r.pinned ?? false,
  announcedAt: r.announced_at ? new Date(r.announced_at) : null,
  announcedBy: r.announced_by ?? null,
  deleted: r.deleted ?? false,
  createdAt: new Date(r.created_at),
});

const mapCommittee = (r: Row): Committee => ({
  id: r.id,
  committeeKey: r.committee_key,
  name: r.name ?? "",
  purpose: r.purpose ?? "",
  cadence: r.cadence ?? "",
  durationMin: r.duration_min ?? 60,
  participantsHint: r.participants_hint ?? "",
  orgTeams: Array.isArray(r.org_teams) ? r.org_teams : [],
  memberStaffIds: Array.isArray(r.member_staff_ids) ? r.member_staff_ids : [],
  agenda: r.agenda ?? "",
  prechecks: Array.isArray(r.prechecks) ? r.prechecks : [],
  sortOrder: r.sort_order ?? 0,
  isActive: r.is_active ?? true,
});

const mapManagerRoutine = (r: Row): ManagerRoutine => ({
  id: r.id,
  title: r.title,
  cycle: (r.cycle ?? "daily") as RoutineCycle,
  note: r.note ?? "",
  sortOrder: r.sort_order ?? 0,
  isActive: r.is_active ?? true,
  // 列が無いDBでは、これまでの業務（すべて店長・副店長の業務）として扱う
  audience: normalizeAudience(r.audience),
});

const mapManagerRoutineCheck = (r: Row): ManagerRoutineCheck => ({
  id: r.id,
  routineId: r.routine_id,
  periodKey: r.period_key,
  staffId: r.staff_id,
  // 列が無い・移行前の記録は空（＝店舗の区別なし。幹部の業務はどの店舗の分としても数える）
  subjectKey: r.subject_key ?? "",
  storeId: r.store_id ?? null,
  checkedAt: new Date(r.checked_at),
});

const mapChatReaction = (r: Row): ChatReaction => ({
  messageId: r.message_id,
  staffId: r.staff_id,
  emoji: r.emoji,
});

const mapAiShimonMessage = (r: Row): AiShimonMessage => ({
  id: r.id,
  staffId: r.staff_id,
  threadId: r.thread_id,
  role: r.role === "assistant" ? "assistant" : "user",
  content: r.content ?? "",
  createdAt: new Date(r.created_at),
});

const mapThanksPost = (r: Row): ThanksPost => ({
  id: r.id,
  fromStaffId: r.from_staff_id,
  toStaffId: r.to_staff_id,
  body: r.body,
  cardColor: r.card_color ?? "gold",
  createdAt: new Date(r.created_at),
});

const mapThanksLike = (r: Row): ThanksLike => ({
  postId: r.post_id,
  staffId: r.staff_id,
});

const mapThanksComment = (r: Row): ThanksComment => ({
  id: r.id,
  postId: r.post_id,
  staffId: r.staff_id,
  body: r.body,
  createdAt: new Date(r.created_at),
});

const EMPTY_PLAN_FIELDS = { goal: "", horenso: "", todo: "", timetable: "" };

const mapDailyPlan = (r: Row): DailyPlan => ({
  id: r.id,
  staffId: r.staff_id,
  planDate: r.plan_date,
  content: r.content ?? "",
  fields: { ...EMPTY_PLAN_FIELDS, ...(r.fields ?? {}) },
  photo: r.photo ?? "",
  seenBy: r.seen_by ?? null,
  seenAt: r.seen_at ? new Date(r.seen_at) : null,
});

const mapIdealSchedule = (r: Row): IdealSchedule => ({
  id: r.id,
  staffId: r.staff_id,
  scope: r.scope,
  content: r.content ?? "",
  image: r.image ?? "",
  updatedAt: new Date(r.updated_at),
});

const mapSchedulePreset = (r: Row): SchedulePreset => ({
  id: r.id,
  label: r.label,
  sortOrder: r.sort_order ?? 0,
});

const mapBroadcast = (r: Row): Broadcast => ({
  id: r.id,
  sentBy: r.sent_by,
  body: r.body,
  sentAt: new Date(r.sent_at),
  recipientCount: r.recipient_count,
});

const mapCompanyEvent = (r: Row): CompanyEvent => ({
  id: r.id,
  startDate: r.start_date,
  endDate: r.end_date,
  startTime: r.start_time,
  title: r.title,
  body: r.body,
  required: r.required,
  createdBy: r.created_by,
  createdAt: new Date(r.created_at),
});

const mapEniReportComment = (r: Row): EniReportComment => ({
  id: r.id,
  reportId: r.report_id,
  staffId: r.staff_id,
  body: r.body,
  createdAt: new Date(r.created_at),
});

const mapShiftRules = (r: Row): ShiftRules => ({
  maxConsecutiveDays: r.max_consecutive_days,
  minStaffPerStoreDay: r.min_staff_per_store_per_day,
  requestDeadlineDay: r.request_deadline_day,
  requestLeadMonths: r.request_lead_months ?? 3,
});

const mapShiftRequestMonth = (r: Row): ShiftRequestMonth => ({
  id: r.id,
  staffId: r.staff_id,
  targetMonth: r.target_month,
  note: r.note ?? "",
  submittedAt: new Date(r.submitted_at),
  updatedAt: new Date(r.updated_at),
});

const mapShiftRequest = (r: Row): ShiftRequest => ({
  id: r.id,
  staffId: r.staff_id,
  targetMonth: r.target_month,
  date: r.date,
  preference: r.preference,
  reason: r.reason ?? "",
  paidLeave: r.paid_leave ?? false,
});

const mapShiftAssignment = (r: Row): ShiftAssignment => ({
  id: r.id,
  targetMonth: r.target_month,
  date: r.date,
  staffId: r.staff_id,
  storeId: r.store_id,
  shiftType: r.shift_type,
  status: r.status,
  // 列が無い（schema.sql を流し直す前の）DBでは時間・メモなしとして扱う
  startTime: r.start_time ?? "",
  endTime: r.end_time ?? "",
  note: r.note ?? "",
});

function must<T>(data: T | null, error: { message: string } | null, context: string): T {
  if (error) throw new Error(`[supabase] ${context}: ${error.message}`);
  if (data === null) throw new Error(`[supabase] ${context}: データが見つかりません`);
  return data;
}

/** テーブルが無い（schema.sql をまだ流し直していない）DBのエラーか */
function isMissingTable(error: { code?: string; message: string } | null): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /relation .* does not exist|Could not find the table/i.test(error.message);
}

/** 列が足りない（schema.sql をまだ流し直していない）DBのエラーか */
function isMissingColumn(error: { code?: string; message: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST204" ||
    error.code === "42703" ||
    /column .* does not exist|schema cache/i.test(error.message)
  );
}

/** シフト表の1マスの行（時間・メモの列は後から足したので、無いDBでは外して入れ直す） */
function shiftAssignmentRow(
  input: NewShiftAssignment & { targetMonth: string; status: AssignmentStatus }
): { full: Row; legacy: Row } {
  const legacy: Row = {
    target_month: input.targetMonth,
    date: input.date,
    staff_id: input.staffId,
    store_id: input.storeId,
    shift_type: input.shiftType,
    status: input.status,
  };
  return {
    legacy,
    full: { ...legacy, start_time: input.startTime ?? "", end_time: input.endTime ?? "", note: input.note ?? "" },
  };
}

class SupabaseStore implements DataStore {
  private sb: SupabaseClient;

  constructor() {
    this.sb = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false },
    });
  }

  async getStore(): Promise<Store> {
    const { data, error } = await this.sb
      .from("stores")
      .select("*")
      .order("created_at")
      .limit(1)
      .single();
    return mapStore(must(data, error, "店舗取得"));
  }

  async listStores(): Promise<Store[]> {
    const { data, error } = await this.sb.from("stores").select("*").order("created_at");
    return must(data, error, "店舗一覧").map(mapStore);
  }

  async createStore(input: { name: string; address: string }): Promise<Store> {
    const base = await this.getStore();
    const { data, error } = await this.sb
      .from("stores")
      .insert({
        name: input.name,
        address: input.address,
        // TODO: 新店舗の緯度経度は本店の値を仮置き。マスタ設定から正しい座標に変更する
        lat: base.lat,
        lng: base.lng,
        gps_radius_m: 100,
        attendance_enabled: true,
      })
      .select()
      .single();
    return mapStore(must(data, error, "店舗作成"));
  }

  async updateStoreById(id: string, patch: Partial<Omit<Store, "id">>): Promise<Store> {
    const row: Row = {};
    if (patch.name !== undefined) row.name = patch.name;
    if (patch.address !== undefined) row.address = patch.address;
    if (patch.lat !== undefined) row.lat = patch.lat;
    if (patch.lng !== undefined) row.lng = patch.lng;
    if (patch.gpsRadiusM !== undefined) row.gps_radius_m = patch.gpsRadiusM;
    if (patch.attendanceEnabled !== undefined) row.attendance_enabled = patch.attendanceEnabled;
    if (patch.closedWeekdays !== undefined) row.closed_weekdays = patch.closedWeekdays;
    if (patch.monthlyDaysOff !== undefined) row.monthly_days_off = patch.monthlyDaysOff;
    const { data, error } = await this.sb
      .from("stores")
      .update(row)
      .eq("id", id)
      .select()
      .single();
    if (error && isMissingColumn(error) && ("closed_weekdays" in row || "monthly_days_off" in row)) {
      // 列が無いDB（schema.sql を流し直す前）では、定休日・月の休みの数は保存できない
      throw new Error("定休日・月の休みの数を保存するには、データベースの更新（schema.sql の再実行）が必要です");
    }
    return mapStore(must(data, error, "店舗更新"));
  }

  async deleteStore(id: string): Promise<void> {
    const { count } = await this.sb.from("stores").select("*", { count: "exact", head: true });
    if ((count ?? 0) <= 1) throw new Error("最後の店舗は削除できません");
    const { error } = await this.sb.from("stores").delete().eq("id", id);
    if (error?.code === "23503") {
      throw new Error("この店舗に紐づくデータ（スタッフ・打刻・現金・シフト等）があるため削除できません");
    }
    if (error) throw new Error(`[supabase] 店舗削除: ${error.message}`);
  }

  async listStaff(): Promise<Staff[]> {
    const { data, error } = await this.sb.from("staff").select("*").order("created_at");
    return must(data, error, "スタッフ一覧").map(mapStaff);
  }

  async getStaff(id: string): Promise<Staff | null> {
    const { data, error } = await this.sb.from("staff").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`[supabase] スタッフ取得: ${error.message}`);
    return data ? mapStaff(data) : null;
  }

  async getStaffByLoginId(loginId: string): Promise<StaffWithSecret | null> {
    const { data, error } = await this.sb
      .from("staff")
      .select("*")
      .eq("login_id", loginId)
      .maybeSingle();
    if (error) throw new Error(`[supabase] スタッフ取得: ${error.message}`);
    return data ? { ...mapStaff(data), passwordHash: data.password_hash } : null;
  }

  async createStaff(input: StaffInput): Promise<Staff> {
    const { data, error } = await this.sb
      .from("staff")
      .insert({
        store_id: input.storeId,
        name: input.name,
        login_id: input.loginId,
        password_hash: input.passwordHash,
        role: input.role,
        job_type: input.jobType ?? "",
        rank: input.rank ?? "",
        is_executive: input.isExecutive ?? false,
        mission: input.mission ?? "",
        tiers: input.tiers ?? 1,
        fixed_overtime_hours: input.fixedOvertimeHours,
        ...(input.managedStoreIds && input.managedStoreIds.length > 0 ? { managed_store_ids: input.managedStoreIds } : {}),
        ...(input.nickname ? { nickname: input.nickname } : {}),
        birth_date: input.birthDate,
      })
      .select()
      .single();
    if (error?.code === "23505") throw new Error("このログインIDは既に使われています");
    // 列が無いDB（schema.sql を流し直す前）では、生年月日を落として登録せずに止める（入れたつもりで残らないのを防ぐ）
    if (error && isMissingColumn(error)) throw new Error(BIRTH_DATE_NOT_READY);
    return mapStaff(must(data, error, "スタッフ作成"));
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
    const row: Row = {};
    if (patch.birthDate !== undefined) row.birth_date = patch.birthDate || null;
    if (patch.nickname !== undefined) row.nickname = patch.nickname;
    if (patch.managedStoreIds !== undefined) row.managed_store_ids = patch.managedStoreIds;
    if (patch.name !== undefined) row.name = patch.name;
    if (patch.storeId !== undefined) row.store_id = patch.storeId;
    if (patch.role !== undefined) row.role = patch.role;
    if (patch.jobType !== undefined) row.job_type = patch.jobType;
    if (patch.rank !== undefined) row.rank = patch.rank;
    if (patch.isExecutive !== undefined) row.is_executive = patch.isExecutive;
    if (patch.mission !== undefined) row.mission = patch.mission;
    if (patch.tiers !== undefined) row.tiers = patch.tiers;
    if (patch.themeColor !== undefined) row.theme_color = patch.themeColor;
    if (patch.fixedOvertimeHours !== undefined) row.fixed_overtime_hours = patch.fixedOvertimeHours;
    if (patch.isActive !== undefined) row.is_active = patch.isActive;
    if (patch.passwordHash !== undefined) row.password_hash = patch.passwordHash;
    let { data, error } = await this.sb.from("staff").update(row).eq("id", id).select().single();
    // 生年月日の列だけがまだ無いDBでは、それだけ外して保存し直す（残ったかどうかは画面側で確かめる）
    if (error && isMissingColumn(error) && "birth_date" in row) {
      delete row.birth_date;
      ({ data, error } = await this.sb.from("staff").update(row).eq("id", id).select().single());
    }
    // 担当店舗・呼び名の列がまだ無いDB（schema.sql を流す前）でも、ほかの項目は保存できるようにする
    if (error && isMissingColumn(error) && ("managed_store_ids" in row || "nickname" in row)) {
      const { managed_store_ids: _skip, nickname: _skipNickname, ...rest } = row;
      ({ data, error } = await this.sb.from("staff").update(rest).eq("id", id).select().single());
    }
    return mapStaff(must(data, error, "スタッフ更新"));
  }

  async listStaffBirthDates(): Promise<Map<string, string>> {
    const { data, error } = await this.sb.from("staff").select("id, birth_date").not("birth_date", "is", null);
    // 列がまだ無いDBでは、誰も入れていない扱いにする（画面は止めない）
    if (error && isMissingColumn(error)) return new Map();
    return new Map(must(data, error, "生年月日").map((r) => [String(r.id), String(r.birth_date).slice(0, 10)]));
  }

  /**
   * 強制削除の前処理。スタッフを参照している行のうち、DB側で自動削除されないものを片付ける。
   * ・本人の記録（日報・打刻・シフト希望など）は行ごと消す
   * ・関わっただけの欄（確認者・同席者など）は空にする
   * ・チームの共有物（トークルーム・議事録・一斉配信・タスク）は消さず reassignTo へ引き継ぐ
   * ※ on delete cascade が付いている表はここでは触らない（staff を消せば一緒に消える）
   */
  private async detachStaffReferences(id: string, reassignTo: string): Promise<void> {
    const del = async (table: string, column: string) => {
      const { error } = await this.sb.from(table).delete().eq(column, id);
      if (error) throw new Error(`[supabase] 強制削除(${table}.${column}): ${error.message}`);
    };
    const setNull = async (table: string, column: string) => {
      const { error } = await this.sb.from(table).update({ [column]: null }).eq(column, id);
      if (error) throw new Error(`[supabase] 強制削除(${table}.${column}): ${error.message}`);
    };
    const reassign = async (table: string, column: string) => {
      const { error } = await this.sb.from(table).update({ [column]: reassignTo }).eq(column, id);
      if (error) throw new Error(`[supabase] 強制削除(${table}.${column}): ${error.message}`);
    };

    // 本人の記録
    for (const [table, column] of [
      ["daily_reports", "staff_id"],
      ["attendances", "staff_id"],
      ["counseling_invites", "created_by"],
      ["shift_request_months", "staff_id"],
      ["shift_requests", "staff_id"],
      ["staff_available_stores", "staff_id"],
      ["shift_assignments", "staff_id"],
      ["absence_reports", "staff_id"],
      ["order_requests", "staff_id"],
      ["task_completions", "done_by"],
      ["exec_notice_checks", "checked_by"],
      ["chat_messages", "sender_id"],
      ["eni_report_comments", "staff_id"],
    ] as const) {
      await del(table, column);
    }

    // 関わっただけの欄は空にする（記録そのものは残す）
    for (const [table, column] of [
      ["counseling_responses", "confirmed_by"],
      ["next_appointments", "staff_id"],
      ["eni_reports", "commented_by"],
      ["practice_records", "partner_staff_id"],
      ["meetings", "guest_staff_id"],
      ["chat_messages", "announced_by"],
      ["daily_plans", "seen_by"],
    ] as const) {
      await setNull(table, column);
    }

    // チームの共有物は消さずに引き継ぐ
    for (const [table, column] of [
      ["broadcasts", "sent_by"],
      ["cash_reports", "created_by"],
      ["meetings", "host_staff_id"],
      ["meetings", "created_by"],
      ["staff_tasks", "created_by"],
      ["chat_rooms", "created_by"],
      ["company_events", "created_by"],
      ["absence_reports", "reported_by"],
    ] as const) {
      await reassign(table, column);
    }
  }

  async deleteStaff(id: string, options?: { force?: boolean; reassignTo?: string }): Promise<void> {
    if (options?.force) {
      if (!options.reassignTo) throw new Error("強制削除には引き継ぎ先のスタッフが必要です");
      await this.detachStaffReferences(id, options.reassignTo);
    }
    const { error } = await this.sb.from("staff").delete().eq("id", id);
    if (error?.code === "23503") {
      throw new Error(
        "このスタッフには日報・打刻・シフト等の記録があるため削除できません。代わりに「無効」にしてください（記録は残ります）"
      );
    }
    if (error) throw new Error(`[supabase] スタッフ削除: ${error.message}`);
  }

  async listCustomers(search?: string): Promise<Customer[]> {
    let query = this.sb.from("customers").select("*").order("created_at", { ascending: false });
    if (search?.trim()) query = query.ilike("full_name", `%${search.trim()}%`);
    const { data, error } = await query;
    return must(data, error, "顧客一覧").map(mapCustomer);
  }

  async getCustomer(id: string): Promise<Customer | null> {
    const { data, error } = await this.sb.from("customers").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`[supabase] 顧客取得: ${error.message}`);
    return data ? mapCustomer(data) : null;
  }

  async getCustomerByLineUserId(lineUserId: string): Promise<Customer | null> {
    const { data, error } = await this.sb
      .from("customers")
      .select("*")
      .eq("line_user_id", lineUserId)
      .maybeSingle();
    if (error) throw new Error(`[supabase] 顧客取得: ${error.message}`);
    return data ? mapCustomer(data) : null;
  }

  async createCustomer(input: { lineUserId: string | null; fullName: string; phone?: string }): Promise<Customer> {
    const row: Row = { line_user_id: input.lineUserId, full_name: input.fullName };
    if (input.phone) row.phone = input.phone;
    let { data, error } = await this.sb.from("customers").insert(row).select().single();
    if (error && isMissingColumn(error) && "phone" in row) {
      const { phone: _skip, ...rest } = row;
      ({ data, error } = await this.sb.from("customers").insert(rest).select().single());
    }
    return mapCustomer(must(data, error, "顧客作成"));
  }

  async updateCustomer(id: string, patch: { fullName?: string; phone?: string }): Promise<Customer> {
    const row: Row = {};
    if (patch.fullName !== undefined) row.full_name = patch.fullName;
    if (patch.phone !== undefined) row.phone = patch.phone;
    let { data, error } = await this.sb.from("customers").update(row).eq("id", id).select().single();
    // 電話番号の列がまだ無いDB（schema.sql を流す前）でも、お名前は保存できるようにする
    if (error && isMissingColumn(error) && "phone" in row) {
      const { phone: _skip, ...rest } = row;
      if (Object.keys(rest).length === 0) return (await this.getCustomer(id))!;
      ({ data, error } = await this.sb.from("customers").update(rest).eq("id", id).select().single());
    }
    return mapCustomer(must(data, error, "顧客更新"));
  }

  async mergeCustomers(keepId: string, removeId: string): Promise<void> {
    if (keepId === removeId) return;
    // 予約・カウンセリング（回答・案内）・お知らせの送信記録を付け替えてから、元の記録を消す
    for (const table of ["next_appointments", "counseling_responses", "counseling_invites", "appointment_notice_logs"]) {
      const { error } = await this.sb.from(table).update({ customer_id: keepId }).eq("customer_id", removeId);
      if (error && !isMissingTable(error)) throw new Error(`[supabase] お客様の付け替え（${table}）: ${error.message}`);
    }
    const { error } = await this.sb.from("customers").delete().eq("id", removeId);
    if (error) throw new Error(`[supabase] お客様の記録の削除: ${error.message}`);
  }

  async createCounselingResponse(input: {
    customerId: string;
    answers: Record<string, unknown>;
  }): Promise<CounselingResponse> {
    const { data, error } = await this.sb
      .from("counseling_responses")
      .insert({ customer_id: input.customerId, answers: input.answers, status: "pending" })
      .select()
      .single();
    return mapCounseling(must(data, error, "カウンセリング作成"));
  }

  async listCounselingResponses(filter?: {
    status?: CounselingStatus;
    customerId?: string;
  }): Promise<CounselingResponse[]> {
    let query = this.sb
      .from("counseling_responses")
      .select("*")
      .order("submitted_at", { ascending: false });
    if (filter?.status) query = query.eq("status", filter.status);
    if (filter?.customerId) query = query.eq("customer_id", filter.customerId);
    const { data, error } = await query;
    return must(data, error, "カウンセリング一覧").map(mapCounseling);
  }

  async getCounselingResponse(id: string): Promise<CounselingResponse | null> {
    const { data, error } = await this.sb
      .from("counseling_responses")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(`[supabase] カウンセリング取得: ${error.message}`);
    return data ? mapCounseling(data) : null;
  }

  async confirmCounselingResponse(id: string, staffId: string): Promise<CounselingResponse> {
    const { data, error } = await this.sb
      .from("counseling_responses")
      .update({ status: "confirmed", confirmed_by: staffId, confirmed_at: new Date().toISOString() })
      .eq("id", id)
      .select()
      .single();
    return mapCounseling(must(data, error, "カウンセリング確認"));
  }

  async upsertDailyReport(input: DailyReportInput): Promise<DailyReport> {
    const { data, error } = await this.sb
      .from("daily_reports")
      .upsert(
        {
          staff_id: input.staffId,
          report_date: input.reportDate,
          new_clients: input.newClients,
          repeat_clients: input.repeatClients,
          next_bookings: input.nextBookings,
          service_sales: input.serviceSales,
          option_sales: input.optionSales,
          retail_sales: input.retailSales,
          memo: input.memo,
          good_point: input.goodPoint,
          improvement: input.improvement,
          message: input.message,
        },
        { onConflict: "staff_id,report_date" }
      )
      .select()
      .single();
    return mapReport(must(data, error, "日報保存"));
  }

  async getDailyReport(staffId: string, reportDate: string): Promise<DailyReport | null> {
    const { data, error } = await this.sb
      .from("daily_reports")
      .select("*")
      .eq("staff_id", staffId)
      .eq("report_date", reportDate)
      .maybeSingle();
    if (error) throw new Error(`[supabase] 日報取得: ${error.message}`);
    return data ? mapReport(data) : null;
  }

  async listDailyReportComments(reportIds: string[]): Promise<DailyReportComment[]> {
    if (reportIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("daily_report_comments")
      .select("*")
      .in("report_id", reportIds)
      .order("created_at", { ascending: true });
    if (isMissingTable(error)) return [];
    return must(data, error, "日報のコメント一覧").map(mapDailyReportComment);
  }

  async addDailyReportComment(reportId: string, staffId: string, body: string): Promise<DailyReportComment> {
    const { data, error } = await this.sb
      .from("daily_report_comments")
      .insert({ report_id: reportId, staff_id: staffId, body })
      .select()
      .single();
    return mapDailyReportComment(must(data, error, "日報のコメント追加"));
  }

  async deleteDailyReportComment(id: string, staffId: string): Promise<void> {
    const { error } = await this.sb.from("daily_report_comments").delete().eq("id", id).eq("staff_id", staffId);
    if (error) throw new Error(`[supabase] 日報のコメント削除: ${error.message}`);
  }

  async createAppNotifications(rows: Omit<AppNotification, "id" | "createdAt" | "readAt">[]): Promise<void> {
    if (rows.length === 0) return;
    const { error } = await this.sb.from("app_notifications").insert(
      rows.map((r) => ({
        staff_id: r.staffId,
        kind: r.kind,
        title: r.title,
        body: r.body,
        href: r.href,
        ref_id: r.refId,
      }))
    );
    if (isMissingTable(error)) return;
    if (error) throw new Error(`[supabase] お知らせの作成: ${error.message}`);
  }

  async listAppNotifications(staffId: string, limit: number): Promise<AppNotification[]> {
    const { data, error } = await this.sb
      .from("app_notifications")
      .select("*")
      .eq("staff_id", staffId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (isMissingTable(error)) return [];
    return must(data, error, "お知らせ一覧").map(mapAppNotification);
  }

  async countUnreadAppNotifications(staffId: string): Promise<number> {
    const { count, error } = await this.sb
      .from("app_notifications")
      .select("id", { count: "exact", head: true })
      .eq("staff_id", staffId)
      .is("read_at", null);
    if (isMissingTable(error)) return 0;
    if (error) throw new Error(`[supabase] 未読のお知らせ: ${error.message}`);
    return count ?? 0;
  }

  async markAppNotificationsRead(staffId: string, refId?: string): Promise<void> {
    let q = this.sb
      .from("app_notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("staff_id", staffId)
      .is("read_at", null);
    if (refId !== undefined) q = q.eq("ref_id", refId);
    const { error } = await q;
    if (isMissingTable(error)) return;
    if (error) throw new Error(`[supabase] お知らせの既読: ${error.message}`);
  }

  async getDailyReportById(id: string): Promise<DailyReport | null> {
    const { data, error } = await this.sb
      .from("daily_reports")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(`[supabase] 日報取得: ${error.message}`);
    return data ? mapReport(data) : null;
  }

  async deleteDailyReport(id: string): Promise<void> {
    const { error } = await this.sb.from("daily_reports").delete().eq("id", id);
    if (error) throw new Error(`[supabase] 日報削除: ${error.message}`);
  }

  async listDailyReports(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<DailyReport[]> {
    let query = this.sb
      .from("daily_reports")
      .select("*")
      .gte("report_date", filter.from)
      .lte("report_date", filter.to)
      .order("report_date");
    if (filter.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return must(data, error, "日報一覧").map(mapReport);
  }

  async upsertCashReport(input: CashReportInput): Promise<CashReport> {
    const { data, error } = await this.sb
      .from("cash_reports")
      .upsert(
        {
          store_id: input.storeId,
          report_date: input.reportDate,
          cash_sales: input.cashSales,
          register_balance: input.registerBalance,
          moved_to_safe: input.movedToSafe,
          change_fund: input.changeFund,
          safe_balance: input.safeBalance,
          bank_deposit: input.bankDeposit,
          memo: input.memo,
          created_by: input.createdBy,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "store_id,report_date" }
      )
      .select()
      .single();
    return mapCashReport(must(data, error, "レジ締め保存"));
  }

  async getCashReport(storeId: string, reportDate: string): Promise<CashReport | null> {
    const { data, error } = await this.sb
      .from("cash_reports")
      .select("*")
      .eq("store_id", storeId)
      .eq("report_date", reportDate)
      .maybeSingle();
    if (error) throw new Error(`[supabase] レジ締め取得: ${error.message}`);
    return data ? mapCashReport(data) : null;
  }

  async listCashReports(filter: {
    storeId?: string;
    from: string;
    to: string;
  }): Promise<CashReport[]> {
    let query = this.sb
      .from("cash_reports")
      .select("*")
      .gte("report_date", filter.from)
      .lte("report_date", filter.to)
      .order("report_date");
    if (filter.storeId) query = query.eq("store_id", filter.storeId);
    const { data, error } = await query;
    return must(data, error, "レジ締め一覧").map(mapCashReport);
  }

  async createAttendance(input: AttendanceInput): Promise<Attendance> {
    const { data, error } = await this.sb
      .from("attendances")
      .insert({
        staff_id: input.staffId,
        store_id: input.storeId,
        punch_type: input.punchType,
        punched_at: input.punchedAt.toISOString(),
        lat: input.lat,
        lng: input.lng,
        distance_m: input.distanceM,
        is_valid: input.isValid,
      })
      .select()
      .single();
    return mapAttendance(must(data, error, "打刻保存"));
  }

  async listAttendances(filter: {
    staffId?: string;
    from: Date;
    to: Date;
  }): Promise<Attendance[]> {
    let query = this.sb
      .from("attendances")
      .select("*")
      .gte("punched_at", filter.from.toISOString())
      .lt("punched_at", filter.to.toISOString())
      .order("punched_at");
    if (filter.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return must(data, error, "勤怠一覧").map(mapAttendance);
  }

  async createNextAppointment(input: {
    customerId: string;
    scheduledAt: Date;
    staffId: string | null;
  }): Promise<NextAppointment> {
    const { data, error } = await this.sb
      .from("next_appointments")
      .insert({
        customer_id: input.customerId,
        scheduled_at: input.scheduledAt.toISOString(),
        staff_id: input.staffId,
      })
      .select()
      .single();
    return mapAppointment(must(data, error, "次回予約作成"));
  }

  async listNextAppointments(filter?: {
    customerId?: string;
    from?: Date;
    to?: Date;
  }): Promise<NextAppointment[]> {
    let query = this.sb.from("next_appointments").select("*").order("scheduled_at");
    if (filter?.customerId) query = query.eq("customer_id", filter.customerId);
    if (filter?.from) query = query.gte("scheduled_at", filter.from.toISOString());
    if (filter?.to) query = query.lt("scheduled_at", filter.to.toISOString());
    const { data, error } = await query;
    return must(data, error, "次回予約一覧").map(mapAppointment);
  }

  async getNextAppointment(id: string): Promise<NextAppointment | null> {
    const { data, error } = await this.sb
      .from("next_appointments")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(`[supabase] 次回予約取得: ${error.message}`);
    return data ? mapAppointment(data) : null;
  }

  async updateNextAppointment(id: string, patch: AppointmentPatch): Promise<NextAppointment> {
    const row: Row = {};
    if (patch.scheduledAt !== undefined) row.scheduled_at = patch.scheduledAt.toISOString();
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.requestedNewAt !== undefined) {
      row.requested_new_at = patch.requestedNewAt ? patch.requestedNewAt.toISOString() : null;
    }
    if (patch.changeNote !== undefined) row.change_note = patch.changeNote;
    if (patch.reminderSentAt !== undefined) {
      row.reminder_sent_at = patch.reminderSentAt ? patch.reminderSentAt.toISOString() : null;
    }
    if (patch.preReminderSentAt !== undefined) {
      row.pre_reminder_sent_at = patch.preReminderSentAt ? patch.preReminderSentAt.toISOString() : null;
    }
    const { data, error } = await this.sb
      .from("next_appointments")
      .update(row)
      .eq("id", id)
      .select()
      .single();
    return mapAppointment(must(data, error, "次回予約更新"));
  }

  async deleteNextAppointment(id: string): Promise<void> {
    const { error } = await this.sb.from("next_appointments").delete().eq("id", id);
    if (error) throw new Error(`[supabase] 次回予約削除: ${error.message}`);
  }

  async listAppointmentsNeedingReminder(from: Date, to: Date): Promise<NextAppointment[]> {
    const { data, error } = await this.sb
      .from("next_appointments")
      .select("*")
      .is("reminder_sent_at", null)
      .neq("status", "cancelled")
      .gte("scheduled_at", from.toISOString())
      .lt("scheduled_at", to.toISOString());
    return must(data, error, "リマインド対象取得").map(mapAppointment);
  }

  async markReminderSent(id: string, sentAt: Date): Promise<void> {
    const { error } = await this.sb
      .from("next_appointments")
      .update({ reminder_sent_at: sentAt.toISOString() })
      .eq("id", id);
    if (error) throw new Error(`[supabase] リマインド記録: ${error.message}`);
  }

  async listAppointmentsNeedingPreReminder(from: Date, to: Date): Promise<NextAppointment[]> {
    const { data, error } = await this.sb
      .from("next_appointments")
      .select("*")
      .is("pre_reminder_sent_at", null)
      .neq("status", "cancelled")
      .gte("scheduled_at", from.toISOString())
      .lt("scheduled_at", to.toISOString());
    return must(data, error, "事前案内対象取得").map(mapAppointment);
  }

  async markPreReminderSent(id: string, sentAt: Date): Promise<void> {
    const { error } = await this.sb
      .from("next_appointments")
      .update({ pre_reminder_sent_at: sentAt.toISOString() })
      .eq("id", id);
    if (error) throw new Error(`[supabase] 事前案内記録: ${error.message}`);
  }

  async claimAppointmentNotice(input: {
    appointmentId: string;
    customerId: string;
    kind: AppointmentNoticeKind;
    scheduledFor: Date;
  }): Promise<AppointmentNoticeLog | null> {
    // 「送信中・送った」の行は、予約×種類×予約日時で1つしか作れない（部分ユニーク索引）。作れなければ送らない
    const { data, error } = await this.sb
      .from("appointment_notice_logs")
      .insert({
        appointment_id: input.appointmentId,
        customer_id: input.customerId,
        kind: input.kind,
        scheduled_for: input.scheduledFor.toISOString(),
        status: "sending",
      })
      .select()
      .single();
    if (error?.code === "23505") return null;
    if (isMissingTable(error)) {
      throw new Error("[supabase] appointment_notice_logs がありません。schema.sql を流してください（二重送信を防ぐため送りません）");
    }
    return mapNoticeLog(must(data, error, "お知らせの送信の札"));
  }

  async finishAppointmentNotice(
    id: string,
    result: { status: "sent" | "failed" | "skipped"; mode: "live" | "mock" | ""; body: string; error: string }
  ): Promise<void> {
    const { error } = await this.sb
      .from("appointment_notice_logs")
      .update({
        status: result.status,
        mode: result.mode,
        body: result.body,
        error: result.error,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw new Error(`[supabase] お知らせの送信結果: ${error.message}`);
  }

  async logSkippedAppointmentNotice(input: {
    appointmentId: string;
    customerId: string;
    kind: AppointmentNoticeKind;
    scheduledFor: Date;
    error: string;
  }): Promise<void> {
    const { data: existing, error: readError } = await this.sb
      .from("appointment_notice_logs")
      .select("id")
      .eq("appointment_id", input.appointmentId)
      .eq("kind", input.kind)
      .eq("scheduled_for", input.scheduledFor.toISOString())
      .eq("status", "skipped")
      .limit(1);
    if (isMissingTable(readError)) return;
    if ((existing ?? []).length > 0) return;
    const { error } = await this.sb.from("appointment_notice_logs").insert({
      appointment_id: input.appointmentId,
      customer_id: input.customerId,
      kind: input.kind,
      scheduled_for: input.scheduledFor.toISOString(),
      status: "skipped",
      error: input.error,
    });
    if (error && !isMissingTable(error)) throw new Error(`[supabase] お知らせを送らなかった記録: ${error.message}`);
  }

  async countAppointmentNoticesSent(from: Date, to: Date, kinds: AppointmentNoticeKind[]): Promise<number> {
    if (kinds.length === 0) return 0;
    const { count, error } = await this.sb
      .from("appointment_notice_logs")
      .select("id", { count: "exact", head: true })
      .eq("status", "sent")
      .in("kind", kinds)
      .gte("created_at", from.toISOString())
      .lt("created_at", to.toISOString());
    if (isMissingTable(error)) return 0;
    if (error) throw new Error(`[supabase] お知らせの送信数: ${error.message}`);
    return count ?? 0;
  }

  async listAppointmentNoticeLogs(filter: { appointmentIds?: string[]; limit?: number }): Promise<AppointmentNoticeLog[]> {
    if (filter.appointmentIds && filter.appointmentIds.length === 0) return [];
    let q = this.sb
      .from("appointment_notice_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(filter.limit ?? 200);
    if (filter.appointmentIds) q = q.in("appointment_id", filter.appointmentIds);
    const { data, error } = await q;
    if (isMissingTable(error)) return [];
    return must(data, error, "お知らせの送信記録").map(mapNoticeLog);
  }

  async countRemindersSent(from: Date, to: Date): Promise<number> {
    const { count, error } = await this.sb
      .from("next_appointments")
      .select("*", { count: "exact", head: true })
      .gte("reminder_sent_at", from.toISOString())
      .lt("reminder_sent_at", to.toISOString());
    if (error) throw new Error(`[supabase] リマインド数取得: ${error.message}`);
    return count ?? 0;
  }

  async countPreRemindersSent(from: Date, to: Date): Promise<number> {
    const { count, error } = await this.sb
      .from("next_appointments")
      .select("*", { count: "exact", head: true })
      .gte("pre_reminder_sent_at", from.toISOString())
      .lt("pre_reminder_sent_at", to.toISOString());
    if (error) throw new Error(`[supabase] 事前案内数取得: ${error.message}`);
    return count ?? 0;
  }

  async createBroadcast(input: {
    sentBy: string;
    body: string;
    recipientCount: number;
  }): Promise<Broadcast> {
    const { data, error } = await this.sb
      .from("broadcasts")
      .insert({ sent_by: input.sentBy, body: input.body, recipient_count: input.recipientCount })
      .select()
      .single();
    return mapBroadcast(must(data, error, "配信履歴作成"));
  }

  async listBroadcasts(): Promise<Broadcast[]> {
    const { data, error } = await this.sb
      .from("broadcasts")
      .select("*")
      .order("sent_at", { ascending: false });
    return must(data, error, "配信履歴一覧").map(mapBroadcast);
  }

  async countBroadcastMessages(from: Date, to: Date): Promise<number> {
    const { data, error } = await this.sb
      .from("broadcasts")
      .select("recipient_count")
      .gte("sent_at", from.toISOString())
      .lt("sent_at", to.toISOString());
    return must(data, error, "配信数取得").reduce(
      (sum: number, r: Row) => sum + (r.recipient_count ?? 0),
      0
    );
  }

  // ---- シフト管理 ----

  async getShiftRules(): Promise<ShiftRules> {
    const { data, error } = await this.sb.from("shift_rules").select("*").eq("id", 1).single();
    return mapShiftRules(must(data, error, "シフトルール取得"));
  }

  async updateShiftRules(patch: Partial<ShiftRules>): Promise<ShiftRules> {
    const row: Row = {};
    if (patch.maxConsecutiveDays !== undefined) row.max_consecutive_days = patch.maxConsecutiveDays;
    if (patch.minStaffPerStoreDay !== undefined)
      row.min_staff_per_store_per_day = patch.minStaffPerStoreDay;
    if (patch.requestDeadlineDay !== undefined) row.request_deadline_day = patch.requestDeadlineDay;
    if (patch.requestLeadMonths !== undefined) row.request_lead_months = patch.requestLeadMonths;
    const { data, error } = await this.sb
      .from("shift_rules")
      .update(row)
      .eq("id", 1)
      .select()
      .single();
    return mapShiftRules(must(data, error, "シフトルール更新"));
  }

  async submitDayoffRequest(input: {
    staffId: string;
    targetMonth: string;
    note: string;
    days: DayoffInput[];
    storeIds: string[];
  }): Promise<void> {
    // 提出の記録をupsert（submitted_atは初回のみ、updated_atは毎回更新）。休み0日でも「提出済み」が残る
    const { data: existing, error: e0 } = await this.sb
      .from("shift_request_months")
      .select("id")
      .eq("staff_id", input.staffId)
      .eq("target_month", input.targetMonth)
      .maybeSingle();
    if (e0) throw new Error(`[supabase] 希望休の提出確認: ${e0.message}`);
    if (existing) {
      const { error } = await this.sb
        .from("shift_request_months")
        .update({ note: input.note, updated_at: new Date().toISOString() })
        .eq("id", existing.id);
      if (error) throw new Error(`[supabase] 希望休の提出更新: ${error.message}`);
    } else {
      const { error } = await this.sb.from("shift_request_months").insert({
        staff_id: input.staffId,
        target_month: input.targetMonth,
        note: input.note,
      });
      if (error) throw new Error(`[supabase] 希望休の提出作成: ${error.message}`);
    }

    // 希望休：先に今回の内容を書き込み（upsert）、そのあと外した日だけ消す。
    // 「全部消してから入れ直す」と、途中で失敗したときに出したはずの希望休が消えてしまうため。
    // 月末は実際の日付で（「2027-02-31」のような存在しない日付は PostgreSQL がエラーにするため）
    const { from, to } = monthRange(input.targetMonth);
    if (input.days.length > 0) {
      const up = await this.sb.from("dayoff_requests").upsert(
        input.days.map((d) => ({
          staff_id: input.staffId,
          date: d.date,
          reason: d.reason,
          paid_leave: d.paidLeave,
        })),
        { onConflict: "staff_id,date" }
      );
      if (up.error) throw new Error(`[supabase] 希望休保存: ${up.error.message}`);
    }
    let del = this.sb
      .from("dayoff_requests")
      .delete()
      .eq("staff_id", input.staffId)
      .gte("date", from)
      .lte("date", to);
    if (input.days.length > 0) del = del.not("date", "in", `(${input.days.map((d) => d.date).join(",")})`);
    const delRes = await del;
    if (delRes.error) throw new Error(`[supabase] 希望休削除: ${delRes.error.message}`);

    // 旧「シフト希望」の日別希望はこの月の分を消す（休みは希望休へ一本化したので、残すと二重になる）
    const del1 = await this.sb
      .from("shift_requests")
      .delete()
      .eq("staff_id", input.staffId)
      .eq("target_month", input.targetMonth);
    if (del1.error) throw new Error(`[supabase] 旧シフト希望の削除: ${del1.error.message}`);

    // 勤務できる店舗も同じく「書き込み → 外したものを消す」
    if (input.storeIds.length > 0) {
      const ins2 = await this.sb.from("staff_available_stores").upsert(
        input.storeIds.map((storeId) => ({
          staff_id: input.staffId,
          target_month: input.targetMonth,
          store_id: storeId,
        })),
        { onConflict: "staff_id,target_month,store_id", ignoreDuplicates: true }
      );
      if (ins2.error) throw new Error(`[supabase] 可能店舗保存: ${ins2.error.message}`);
    }
    let del2 = this.sb
      .from("staff_available_stores")
      .delete()
      .eq("staff_id", input.staffId)
      .eq("target_month", input.targetMonth);
    if (input.storeIds.length > 0) del2 = del2.not("store_id", "in", `(${input.storeIds.join(",")})`);
    const del2Res = await del2;
    if (del2Res.error) throw new Error(`[supabase] 可能店舗削除: ${del2Res.error.message}`);
  }

  async getShiftRequestMonth(
    staffId: string,
    targetMonth: string
  ): Promise<ShiftRequestMonth | null> {
    const { data, error } = await this.sb
      .from("shift_request_months")
      .select("*")
      .eq("staff_id", staffId)
      .eq("target_month", targetMonth)
      .maybeSingle();
    if (error) throw new Error(`[supabase] 希望取得: ${error.message}`);
    return data ? mapShiftRequestMonth(data) : null;
  }

  async listShiftRequestMonths(targetMonth: string): Promise<ShiftRequestMonth[]> {
    const { data, error } = await this.sb
      .from("shift_request_months")
      .select("*")
      .eq("target_month", targetMonth);
    return must(data, error, "希望一覧").map(mapShiftRequestMonth);
  }

  async listShiftRequests(targetMonth: string, staffId?: string): Promise<ShiftRequest[]> {
    let query = this.sb.from("shift_requests").select("*").eq("target_month", targetMonth);
    if (staffId) query = query.eq("staff_id", staffId);
    const { data, error } = await query;
    return must(data, error, "日別希望一覧").map(mapShiftRequest);
  }

  async listAvailableStores(
    targetMonth: string,
    staffId?: string
  ): Promise<{ staffId: string; storeId: string }[]> {
    let query = this.sb
      .from("staff_available_stores")
      .select("staff_id, store_id")
      .eq("target_month", targetMonth);
    if (staffId) query = query.eq("staff_id", staffId);
    const { data, error } = await query;
    return must(data, error, "可能店舗一覧").map((r: Row) => ({
      staffId: r.staff_id,
      storeId: r.store_id,
    }));
  }

  async listShiftAssignments(targetMonth: string, staffId?: string): Promise<ShiftAssignment[]> {
    // 1か月で（人数×出勤日）が1000行を超えると、PostgREST の既定の上限で後ろの日が切れてしまうので、
    // 1000行ずつ読み足す
    const PAGE = 1000;
    const rows: ShiftAssignment[] = [];
    for (let from = 0; ; from += PAGE) {
      let query = this.sb
        .from("shift_assignments")
        .select("*")
        .eq("target_month", targetMonth)
        .order("date")
        .order("id")
        .range(from, from + PAGE - 1);
      if (staffId) query = query.eq("staff_id", staffId);
      const { data, error } = await query;
      const page = must(data, error, "シフト表一覧").map(mapShiftAssignment);
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    return rows;
  }

  async replaceMonthAssignments(
    targetMonth: string,
    rows: NewShiftAssignment[],
    opts: { staffIds?: string[]; status?: AssignmentStatus } = {}
  ): Promise<void> {
    if (opts.staffIds && opts.staffIds.length === 0 && rows.length === 0) return;
    let del = this.sb.from("shift_assignments").delete().eq("target_month", targetMonth);
    if (opts.staffIds) del = del.in("staff_id", opts.staffIds);
    const delRes = await del;
    if (delRes.error) throw new Error(`[supabase] シフト表削除: ${delRes.error.message}`);
    if (rows.length === 0) return;
    const built = rows.map((r) => shiftAssignmentRow({ ...r, targetMonth, status: opts.status ?? "draft" }));
    let ins = await this.sb.from("shift_assignments").insert(built.map((b) => b.full));
    if (isMissingColumn(ins.error)) {
      ins = await this.sb.from("shift_assignments").insert(built.map((b) => b.legacy));
    }
    if (ins.error) throw new Error(`[supabase] シフト表保存: ${ins.error.message}`);
  }

  async upsertShiftAssignment(
    input: NewShiftAssignment & { targetMonth: string; status: AssignmentStatus }
  ): Promise<void> {
    const { full, legacy } = shiftAssignmentRow(input);
    let res = await this.sb.from("shift_assignments").upsert(full, { onConflict: "staff_id,date" });
    if (isMissingColumn(res.error)) {
      res = await this.sb.from("shift_assignments").upsert(legacy, { onConflict: "staff_id,date" });
    }
    if (res.error) throw new Error(`[supabase] シフト保存: ${res.error.message}`);
  }

  async deleteShiftAssignmentAt(staffId: string, date: string): Promise<void> {
    const { error } = await this.sb
      .from("shift_assignments")
      .delete()
      .eq("staff_id", staffId)
      .eq("date", date);
    if (error) throw new Error(`[supabase] シフト削除: ${error.message}`);
  }

  async setMonthAssignmentStatus(targetMonth: string, status: AssignmentStatus, staffIds?: string[]): Promise<number> {
    if (staffIds && staffIds.length === 0) return 0;
    let query = this.sb.from("shift_assignments").update({ status }).eq("target_month", targetMonth);
    if (staffIds) query = query.in("staff_id", staffIds);
    const { data, error } = await query.select("id");
    return must(data, error, "シフト表の状態変更").length;
  }

  // ---- 出勤予定のもと（基本パターン＋希望休＋個別調整） ----

  async listWorkPatterns(staffId?: string): Promise<WorkPatternDay[]> {
    let query = this.sb.from("work_patterns").select("*").order("weekday");
    if (staffId) query = query.eq("staff_id", staffId);
    const { data, error } = await query;
    return must(data, error, "出勤パターン一覧").map(mapWorkPattern);
  }

  async saveWorkPattern(staffId: string, days: Omit<WorkPatternDay, "staffId">[]): Promise<void> {
    const del = await this.sb.from("work_patterns").delete().eq("staff_id", staffId);
    if (del.error) throw new Error(`[supabase] 出勤パターン削除: ${del.error.message}`);
    if (days.length > 0) {
      const ins = await this.sb.from("work_patterns").insert(
        days.map((d) => ({
          staff_id: staffId,
          weekday: d.weekday,
          is_working: d.isWorking,
          start_time: d.startTime,
          end_time: d.endTime,
        }))
      );
      if (ins.error) throw new Error(`[supabase] 出勤パターン保存: ${ins.error.message}`);
    }
  }

  async listDayoffRequests(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<DayoffRequest[]> {
    let query = this.sb
      .from("dayoff_requests")
      .select("*")
      .gte("date", filter.from)
      .lte("date", filter.to)
      .order("date");
    if (filter.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return must(data, error, "希望休一覧").map(mapDayoffRequest);
  }

  async listScheduleOverrides(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<ScheduleOverride[]> {
    let query = this.sb
      .from("schedule_overrides")
      .select("*")
      .gte("date", filter.from)
      .lte("date", filter.to)
      .order("date");
    if (filter.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return must(data, error, "個別調整一覧").map(mapScheduleOverride);
  }

  async upsertScheduleOverride(input: Omit<ScheduleOverride, "id">): Promise<void> {
    const { error } = await this.sb.from("schedule_overrides").upsert(
      {
        staff_id: input.staffId,
        date: input.date,
        is_working: input.isWorking,
        start_time: input.startTime,
        end_time: input.endTime,
        note: input.note,
      },
      { onConflict: "staff_id,date" }
    );
    if (error) throw new Error(`[supabase] 個別調整保存: ${error.message}`);
  }

  async deleteScheduleOverride(staffId: string, date: string): Promise<void> {
    const { error } = await this.sb
      .from("schedule_overrides")
      .delete()
      .eq("staff_id", staffId)
      .eq("date", date);
    if (error) throw new Error(`[supabase] 個別調整削除: ${error.message}`);
  }

  async listStoreCalendarDays(filter: { from: string; to: string; storeId?: string }): Promise<StoreCalendarDay[]> {
    let q = this.sb
      .from("store_calendar_days")
      .select("*")
      .gte("date", filter.from)
      .lte("date", filter.to)
      .order("date");
    if (filter.storeId) q = q.eq("store_id", filter.storeId);
    const { data, error } = await q;
    if (isMissingTable(error)) return []; // schema.sql を流し直す前のDB（お店の休み・行事メモはまだ無い）
    return must(data, error, "店舗の日ごとの設定").map(mapStoreCalendarDay);
  }

  async saveStoreCalendarDay(day: StoreCalendarDay): Promise<void> {
    // いつもどおり・メモなしなら行を残さない
    if (day.dayStatus === "" && day.note.trim() === "") {
      const { error } = await this.sb
        .from("store_calendar_days")
        .delete()
        .eq("store_id", day.storeId)
        .eq("date", day.date);
      if (error && !isMissingTable(error)) throw new Error(`[supabase] 店舗の日ごとの設定の削除: ${error.message}`);
      return;
    }
    const { error } = await this.sb.from("store_calendar_days").upsert(
      {
        store_id: day.storeId,
        date: day.date,
        day_status: day.dayStatus,
        closed_label: day.closedLabel,
        counts_as_day_off: day.countsAsDayOff,
        note: day.note,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "store_id,date" }
    );
    if (isMissingTable(error)) {
      throw new Error("お店の休み・行事メモを保存するには、データベースの更新（schema.sql の再実行）が必要です");
    }
    if (error) throw new Error(`[supabase] 店舗の日ごとの設定の保存: ${error.message}`);
  }

  // ---- ENi（ヘアサロン）向け機能 ----

  async upsertEniReport(input: {
    kind: "stylist" | "weekly";
    staffId: string;
    periodKey: string;
    answers: Record<string, unknown>;
  }): Promise<EniReport> {
    const { data, error } = await this.sb
      .from("eni_reports")
      .upsert(
        {
          kind: input.kind,
          staff_id: input.staffId,
          period_key: input.periodKey,
          answers: input.answers,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "kind,staff_id,period_key" }
      )
      .select()
      .single();
    return mapEniReport(must(data, error, "ENiレポート保存"));
  }

  async getEniReport(
    kind: "stylist" | "weekly",
    staffId: string,
    periodKey: string
  ): Promise<EniReport | null> {
    const { data, error } = await this.sb
      .from("eni_reports")
      .select("*")
      .eq("kind", kind)
      .eq("staff_id", staffId)
      .eq("period_key", periodKey)
      .maybeSingle();
    if (error) throw new Error(`[supabase] ENiレポート取得: ${error.message}`);
    return data ? mapEniReport(data) : null;
  }

  async getEniReportById(id: string): Promise<EniReport | null> {
    const { data, error } = await this.sb.from("eni_reports").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`[supabase] ENiレポート取得: ${error.message}`);
    return data ? mapEniReport(data) : null;
  }

  async listEniReports(
    kind: "stylist" | "weekly",
    filter: { staffId?: string; from: string; to: string }
  ): Promise<EniReport[]> {
    let query = this.sb
      .from("eni_reports")
      .select("*")
      .eq("kind", kind)
      .gte("period_key", filter.from)
      .lte("period_key", filter.to)
      .order("period_key", { ascending: false });
    if (filter.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return must(data, error, "ENiレポート一覧").map(mapEniReport);
  }

  async commentEniReport(id: string, comment: string, commentedBy: string): Promise<void> {
    const { error } = await this.sb
      .from("eni_reports")
      .update({ comment, commented_by: commentedBy })
      .eq("id", id);
    if (error) throw new Error(`[supabase] 上司コメント保存: ${error.message}`);
  }

  async listCompanyEvents(filter: { from: string; to: string }): Promise<CompanyEvent[]> {
    const { data, error } = await this.sb
      .from("company_events")
      .select("*")
      .lte("start_date", filter.to)
      .gte("end_date", filter.from)
      .order("start_date", { ascending: true })
      .order("start_time", { ascending: true });
    return must(data, error, "会社の予定一覧").map(mapCompanyEvent);
  }

  async getCompanyEvent(id: string): Promise<CompanyEvent | null> {
    const { data, error } = await this.sb.from("company_events").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`[supabase] 会社の予定取得: ${error.message}`);
    return data ? mapCompanyEvent(data) : null;
  }

  async upsertCompanyEvent(
    input: Omit<CompanyEvent, "id" | "createdAt"> & { id?: string }
  ): Promise<CompanyEvent> {
    const row = {
      start_date: input.startDate,
      end_date: input.endDate,
      start_time: input.startTime,
      title: input.title,
      body: input.body,
      required: input.required,
      created_by: input.createdBy,
    };
    const query = input.id
      ? this.sb.from("company_events").update(row).eq("id", input.id)
      : this.sb.from("company_events").insert(row);
    const { data, error } = await query.select().single();
    return mapCompanyEvent(must(data, error, "会社の予定保存"));
  }

  async deleteCompanyEvent(id: string): Promise<void> {
    const { error } = await this.sb.from("company_events").delete().eq("id", id);
    if (error) throw new Error(`[supabase] 会社の予定削除: ${error.message}`);
  }

  async recordView(input: Omit<ViewLog, "id" | "viewedAt">, opts?: { dedupeMinutes?: number }): Promise<boolean> {
    if (opts?.dedupeMinutes) {
      const since = new Date(Date.now() - opts.dedupeMinutes * 60_000).toISOString();
      const { data, error } = await this.sb
        .from("view_logs")
        .select("id")
        .eq("target_type", input.targetType)
        .eq("target_id", input.targetId)
        .eq("viewer_staff_id", input.viewerStaffId)
        .gte("viewed_at", since)
        .limit(1);
      if (isMissingTable(error)) return false; // schema.sql を流し直す前のDB（記録しない）
      if (error) throw new Error(`[supabase] 閲覧の記録の確認: ${error.message}`);
      if ((data ?? []).length > 0) return false;
    }
    const { error } = await this.sb.from("view_logs").insert({
      target_type: input.targetType,
      target_id: input.targetId,
      owner_staff_id: input.ownerStaffId,
      period_key: input.periodKey,
      viewer_staff_id: input.viewerStaffId,
    });
    if (isMissingTable(error)) return false;
    if (error) throw new Error(`[supabase] 閲覧の記録: ${error.message}`);
    return true;
  }

  async listViewLogs(filter: {
    targetType: string;
    periodKeys?: string[];
    targetIds?: string[];
    viewerStaffId?: string;
  }): Promise<ViewLog[]> {
    if (filter.periodKeys?.length === 0 || filter.targetIds?.length === 0) return [];
    let query = this.sb
      .from("view_logs")
      .select("*")
      .eq("target_type", filter.targetType)
      .order("viewed_at", { ascending: false })
      .limit(5000);
    if (filter.periodKeys) query = query.in("period_key", filter.periodKeys);
    if (filter.targetIds) query = query.in("target_id", filter.targetIds);
    if (filter.viewerStaffId) query = query.eq("viewer_staff_id", filter.viewerStaffId);
    const { data, error } = await query;
    if (isMissingTable(error)) return [];
    return must(data, error, "閲覧の記録").map((r: Row) => ({
      id: r.id,
      targetType: r.target_type,
      targetId: r.target_id,
      ownerStaffId: r.owner_staff_id ?? null,
      periodKey: r.period_key ?? "",
      viewerStaffId: r.viewer_staff_id,
      viewedAt: new Date(r.viewed_at),
    }));
  }

  async listEniReportComments(reportIds: string[]): Promise<EniReportComment[]> {
    if (reportIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("eni_report_comments")
      .select("*")
      .in("report_id", reportIds)
      .order("created_at", { ascending: true });
    return must(data, error, "日報コメント一覧").map(mapEniReportComment);
  }

  async addEniReportComment(reportId: string, staffId: string, body: string): Promise<EniReportComment> {
    const { data, error } = await this.sb
      .from("eni_report_comments")
      .insert({ report_id: reportId, staff_id: staffId, body })
      .select()
      .single();
    return mapEniReportComment(must(data, error, "日報コメント追加"));
  }

  async deleteEniReportComment(id: string, staffId: string): Promise<void> {
    const { error } = await this.sb
      .from("eni_report_comments")
      .delete()
      .eq("id", id)
      .eq("staff_id", staffId);
    if (error) throw new Error(`[supabase] 日報コメント削除: ${error.message}`);
  }

  async createPracticeRecord(
    input: Omit<PracticeRecord, "id" | "createdAt">
  ): Promise<PracticeRecord> {
    const { data, error } = await this.sb
      .from("practice_records")
      .insert({
        staff_id: input.staffId,
        practice_date: input.practiceDate,
        minutes: input.minutes,
        partner_staff_id: input.partnerStaffId,
        partner_name: input.partnerName,
        content: input.content,
      })
      .select()
      .single();
    return mapPracticeRecord(must(data, error, "練習記録作成"));
  }

  async listPracticeRecords(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<PracticeRecord[]> {
    let query = this.sb
      .from("practice_records")
      .select("*")
      .gte("practice_date", filter.from)
      .lte("practice_date", filter.to)
      .order("practice_date");
    if (filter.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return must(data, error, "練習記録一覧").map(mapPracticeRecord);
  }

  async getPracticeRecord(id: string): Promise<PracticeRecord | null> {
    const { data, error } = await this.sb
      .from("practice_records")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(`[supabase] 練習記録取得: ${error.message}`);
    return data ? mapPracticeRecord(data) : null;
  }

  async deletePracticeRecord(id: string): Promise<void> {
    const { error } = await this.sb.from("practice_records").delete().eq("id", id);
    if (error) throw new Error(`[supabase] 練習記録削除: ${error.message}`);
  }

  async listPracticePairs(targetMonth: string): Promise<PracticePair[]> {
    const { data, error } = await this.sb
      .from("practice_pairs")
      .select("*")
      .eq("target_month", targetMonth);
    return must(data, error, "練習ペア一覧").map(mapPracticePair);
  }

  async setPracticePair(
    targetMonth: string,
    memberStaffId: string,
    partnerStaffId: string
  ): Promise<void> {
    if (!partnerStaffId) {
      const { error } = await this.sb
        .from("practice_pairs")
        .delete()
        .eq("target_month", targetMonth)
        .eq("member_staff_id", memberStaffId);
      if (error) throw new Error(`[supabase] 練習ペア解除: ${error.message}`);
      return;
    }
    const { error } = await this.sb.from("practice_pairs").upsert(
      {
        target_month: targetMonth,
        member_staff_id: memberStaffId,
        partner_staff_id: partnerStaffId,
      },
      { onConflict: "target_month,member_staff_id" }
    );
    if (error) throw new Error(`[supabase] 練習ペア保存: ${error.message}`);
  }

  async createMeeting(
    input: Omit<
      Meeting,
      "id" | "createdAt" | "minutesText" | "minutesPhoto" | "minutesFile" | "minutesFileName" | "minutesAi" | "minutesDone"
    >
  ): Promise<Meeting> {
    const { data, error } = await this.sb
      .from("meetings")
      .insert({
        meeting_type: input.meetingType,
        committee: input.committee,
        title: input.title,
        agenda: input.agenda,
        meeting_date: input.meetingDate,
        start_time: input.startTime,
        host_staff_id: input.hostStaffId,
        guest_staff_id: input.guestStaffId,
        participants: input.participants,
        created_by: input.createdBy,
      })
      .select()
      .single();
    return mapMeeting(must(data, error, "ミーティング作成"));
  }

  async getMeeting(id: string): Promise<Meeting | null> {
    const { data, error } = await this.sb.from("meetings").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`[supabase] ミーティング取得: ${error.message}`);
    return data ? mapMeeting(data) : null;
  }

  async listMeetings(filter: { from: string; to: string }): Promise<Meeting[]> {
    const { data, error } = await this.sb
      .from("meetings")
      .select("*")
      .gte("meeting_date", filter.from)
      .lte("meeting_date", filter.to)
      .order("meeting_date")
      .order("start_time");
    return must(data, error, "ミーティング一覧").map(mapMeeting);
  }

  async listMeetingsMissingMinutes(until: string): Promise<Meeting[]> {
    const { data, error } = await this.sb
      .from("meetings")
      .select("*")
      .eq("minutes_done", false)
      .lte("meeting_date", until)
      .order("meeting_date");
    return must(data, error, "議事録未提出一覧").map(mapMeeting);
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
    const { data, error } = await this.sb
      .from("meetings")
      .update({
        minutes_text: patch.minutesText,
        minutes_photo: patch.minutesPhoto,
        minutes_file: patch.minutesFile,
        minutes_file_name: patch.minutesFileName,
        minutes_ai: patch.minutesAi,
        minutes_done: patch.minutesDone,
      })
      .eq("id", id)
      .select()
      .single();
    return mapMeeting(must(data, error, "議事録更新"));
  }

  async deleteMeeting(id: string): Promise<void> {
    const { error } = await this.sb.from("meetings").delete().eq("id", id);
    if (error) throw new Error(`[supabase] ミーティング削除: ${error.message}`);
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
    // 同じ内容のタスクが残っている場合は完了状態を引き継いでから入れ替える
    const { data: before } = await this.sb
      .from("meeting_tasks")
      .select("*")
      .eq("meeting_id", meetingId);
    const doneTitles = new Set(
      (before ?? []).filter((r: Row) => r.done).map((r: Row) => String(r.title ?? ""))
    );

    const { error: delError } = await this.sb
      .from("meeting_tasks")
      .delete()
      .eq("meeting_id", meetingId);
    if (delError) throw new Error(`[supabase] 議事録タスク削除: ${delError.message}`);
    if (tasks.length === 0) return;

    const { error } = await this.sb.from("meeting_tasks").insert(
      tasks.map((t, i) => ({
        meeting_id: meetingId,
        title: t.title,
        assignee_staff_id: t.assigneeStaffId,
        assignee_name: t.assigneeName,
        due_date: t.dueDate || null,
        done: t.done || doneTitles.has(t.title),
        sort_order: i,
      }))
    );
    if (error) throw new Error(`[supabase] 議事録タスク保存: ${error.message}`);
  }

  async listMeetingTasks(meetingIds: string[]): Promise<MeetingTask[]> {
    if (meetingIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("meeting_tasks")
      .select("*")
      .in("meeting_id", meetingIds)
      .order("sort_order");
    return must(data, error, "議事録タスク一覧").map(mapMeetingTask);
  }

  async listOpenMeetingTasks(): Promise<MeetingTask[]> {
    const { data, error } = await this.sb
      .from("meeting_tasks")
      .select("*")
      .eq("done", false)
      .order("due_date", { nullsFirst: false })
      .order("sort_order");
    return must(data, error, "未完了タスク一覧").map(mapMeetingTask);
  }

  async setMeetingTaskDone(id: string, done: boolean): Promise<void> {
    const { error } = await this.sb.from("meeting_tasks").update({ done }).eq("id", id);
    if (error) throw new Error(`[supabase] タスク完了更新: ${error.message}`);
  }

  async listOrgUnits(): Promise<OrgUnit[]> {
    const { data, error } = await this.sb.from("org_units").select("*").order("sort_order");
    const units = must(data, error, "組織図一覧").map(mapOrgUnit);
    if (units.length > 0) return units;
    // 初回はお渡しいただいた組織図を投入する（以降は画面から編集）
    const ins = await this.sb.from("org_units").insert(
      DEFAULT_ORG_UNITS.map((u) => ({
        chart_key: u.chartKey,
        unit_key: u.unitKey,
        parent_key: u.parentKey,
        name: u.name,
        mission: u.mission,
        meeting_key: u.meetingKey,
        color: u.color,
        sort_order: u.sortOrder,
      }))
    );
    if (ins.error) throw new Error(`[supabase] 組織図の初期投入: ${ins.error.message}`);
    const retry = await this.sb.from("org_units").select("*").order("sort_order");
    return must(retry.data, retry.error, "組織図一覧").map(mapOrgUnit);
  }

  async upsertOrgUnit(input: Omit<OrgUnit, "id">): Promise<void> {
    const { error } = await this.sb.from("org_units").upsert(
      {
        chart_key: input.chartKey,
        unit_key: input.unitKey,
        parent_key: input.parentKey,
        name: input.name,
        mission: input.mission,
        meeting_key: input.meetingKey,
        color: input.color,
        sort_order: input.sortOrder,
      },
      { onConflict: "unit_key" }
    );
    if (error) throw new Error(`[supabase] 組織図の保存: ${error.message}`);
  }

  async deleteOrgUnit(unitKey: string): Promise<void> {
    // 子は親を外して残す（消えてしまわないように最上位へ繰り上げ）
    const up = await this.sb.from("org_units").update({ parent_key: "" }).eq("parent_key", unitKey);
    if (up.error) throw new Error(`[supabase] 組織図の親付け替え: ${up.error.message}`);
    const delMembers = await this.sb.from("org_members").delete().eq("team_key", unitKey);
    if (delMembers.error) throw new Error(`[supabase] 組織図メンバー削除: ${delMembers.error.message}`);
    const { error } = await this.sb.from("org_units").delete().eq("unit_key", unitKey);
    if (error) throw new Error(`[supabase] 組織図の削除: ${error.message}`);
  }

  async listOrgMembers(): Promise<OrgMember[]> {
    const { data, error } = await this.sb.from("org_members").select("*").order("sort_order");
    return must(data, error, "組織図メンバー一覧").map(mapOrgMember);
  }

  async setOrgTeamMembers(
    teamKey: string,
    members: { staffId: string; roleLabel: string }[]
  ): Promise<void> {
    const { error: delError } = await this.sb.from("org_members").delete().eq("team_key", teamKey);
    if (delError) throw new Error(`[supabase] 組織図メンバー削除: ${delError.message}`);
    if (members.length === 0) return;
    const { error } = await this.sb.from("org_members").insert(
      members.map((m, i) => ({
        team_key: teamKey,
        staff_id: m.staffId,
        role_label: m.roleLabel,
        sort_order: i,
      }))
    );
    if (error) throw new Error(`[supabase] 組織図メンバー保存: ${error.message}`);
  }

  async listAssistantSettings(staffId: string): Promise<AssistantSetting[]> {
    const { data, error } = await this.sb
      .from("assistant_settings")
      .select("*")
      .eq("staff_id", staffId);
    return must(data, error, "アシスタント設定取得").map(mapAssistantSetting);
  }

  async upsertAssistantSetting(staffId: string, settingKey: string, content: string): Promise<void> {
    const { error } = await this.sb.from("assistant_settings").upsert(
      { staff_id: staffId, setting_key: settingKey, content, updated_at: new Date().toISOString() },
      { onConflict: "staff_id,setting_key" }
    );
    if (error) throw new Error(`[supabase] アシスタント設定保存: ${error.message}`);
  }

  async createAbsenceReport(input: Omit<AbsenceReport, "id" | "createdAt">): Promise<AbsenceReport> {
    const { data, error } = await this.sb
      .from("absence_reports")
      .insert({
        staff_id: input.staffId,
        absence_date: input.absenceDate,
        kind: input.kind,
        hours: input.hours,
        reason: input.reason,
        reported_by: input.reportedBy,
      })
      .select()
      .single();
    return mapAbsenceReport(must(data, error, "欠勤報告作成"));
  }

  async listAbsenceReports(filter: {
    staffId?: string;
    from: string;
    to: string;
  }): Promise<AbsenceReport[]> {
    let query = this.sb
      .from("absence_reports")
      .select("*")
      .gte("absence_date", filter.from)
      .lte("absence_date", filter.to)
      .order("absence_date");
    if (filter.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return must(data, error, "欠勤報告一覧").map(mapAbsenceReport);
  }

  async getAbsenceReport(id: string): Promise<AbsenceReport | null> {
    const { data, error } = await this.sb
      .from("absence_reports")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(`[supabase] 欠勤報告取得: ${error.message}`);
    return data ? mapAbsenceReport(data) : null;
  }

  async deleteAbsenceReport(id: string): Promise<void> {
    const { error } = await this.sb.from("absence_reports").delete().eq("id", id);
    if (error) throw new Error(`[supabase] 欠勤報告の取り消し: ${error.message}`);
  }

  async createOrderRequest(
    input: Omit<OrderRequest, "id" | "status" | "createdAt" | "updatedAt">
  ): Promise<OrderRequest> {
    const { data, error } = await this.sb
      .from("order_requests")
      .insert({
        staff_id: input.staffId,
        category: input.category,
        item_name: input.itemName,
        quantity: input.quantity,
        note: input.note,
        supplier_url: input.supplierUrl,
      })
      .select()
      .single();
    return mapOrderRequest(must(data, error, "発注申請作成"));
  }

  async listOrderRequests(filter: {
    staffId?: string;
    from: Date;
    to: Date;
  }): Promise<OrderRequest[]> {
    let query = this.sb
      .from("order_requests")
      .select("*")
      .gte("created_at", filter.from.toISOString())
      .lt("created_at", filter.to.toISOString())
      .order("created_at", { ascending: false });
    if (filter.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return must(data, error, "発注申請一覧").map(mapOrderRequest);
  }

  async updateOrderStatus(id: string, status: OrderStatus): Promise<void> {
    const { error } = await this.sb
      .from("order_requests")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw new Error(`[supabase] 発注状況更新: ${error.message}`);
  }

  async upsertDailyPlan(input: {
    staffId: string;
    planDate: string;
    fields: DailyPlanFields;
    photo: string;
  }): Promise<void> {
    // 編集すると「見ました」はリセット（seen_by/seen_at を null に）
    const { error } = await this.sb.from("daily_plans").upsert(
      {
        staff_id: input.staffId,
        plan_date: input.planDate,
        fields: input.fields,
        photo: input.photo,
        seen_by: null,
        seen_at: null,
      },
      { onConflict: "staff_id,plan_date" }
    );
    if (error) throw new Error(`[supabase] 今日のスケジュール保存: ${error.message}`);
  }

  async markDailyPlanSeen(staffId: string, planDate: string, seenBy: string): Promise<void> {
    const { error } = await this.sb
      .from("daily_plans")
      .update({ seen_by: seenBy, seen_at: new Date().toISOString() })
      .eq("staff_id", staffId)
      .eq("plan_date", planDate);
    if (error) throw new Error(`[supabase] 確認記録: ${error.message}`);
  }

  async listDailyPlans(planDate: string): Promise<DailyPlan[]> {
    const { data, error } = await this.sb
      .from("daily_plans")
      .select("*")
      .eq("plan_date", planDate);
    return must(data, error, "今日のスケジュール一覧").map(mapDailyPlan);
  }

  async listIdealSchedules(staffId: string): Promise<IdealSchedule[]> {
    const { data, error } = await this.sb
      .from("ideal_schedules")
      .select("*")
      .eq("staff_id", staffId);
    return must(data, error, "理想スケジュール取得").map(mapIdealSchedule);
  }

  async upsertIdealSchedule(input: {
    staffId: string;
    scope: string;
    content: string;
    image: string;
  }): Promise<void> {
    const { error } = await this.sb.from("ideal_schedules").upsert(
      {
        staff_id: input.staffId,
        scope: input.scope,
        content: input.content,
        image: input.image,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "staff_id,scope" }
    );
    if (error) throw new Error(`[supabase] 理想スケジュール保存: ${error.message}`);
  }

  async listSchedulePresets(): Promise<SchedulePreset[]> {
    const { data, error } = await this.sb
      .from("schedule_presets")
      .select("*")
      .order("sort_order")
      .order("label");
    return must(data, error, "項目一覧").map(mapSchedulePreset);
  }

  async addSchedulePreset(label: string): Promise<void> {
    const { error } = await this.sb
      .from("schedule_presets")
      .upsert({ label, sort_order: 500 }, { onConflict: "label" });
    if (error) throw new Error(`[supabase] 項目登録: ${error.message}`);
  }

  async deleteSchedulePreset(id: string): Promise<void> {
    const { error } = await this.sb.from("schedule_presets").delete().eq("id", id);
    if (error) throw new Error(`[supabase] 項目削除: ${error.message}`);
  }

  // ---- 来店前カウンセリングの案内（SMSでURL送付） ----

  async createCounselingInvite(input: {
    customerName: string;
    phone: string;
    createdBy: string;
  }): Promise<CounselingInvite> {
    const { data, error } = await this.sb
      .from("counseling_invites")
      .insert({
        token: randomBytes(18).toString("base64url"),
        customer_name: input.customerName,
        phone: input.phone,
        created_by: input.createdBy,
      })
      .select()
      .single();
    return mapCounselingInvite(must(data, error, "カウンセリング案内の発行"));
  }

  async getCounselingInviteByToken(token: string): Promise<CounselingInvite | null> {
    const { data } = await this.sb
      .from("counseling_invites")
      .select("*")
      .eq("token", token)
      .maybeSingle();
    return data ? mapCounselingInvite(data) : null;
  }

  async listCounselingInvites(limit = 30): Promise<CounselingInvite[]> {
    const { data, error } = await this.sb
      .from("counseling_invites")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    return must(data, error, "カウンセリング案内一覧").map(mapCounselingInvite);
  }

  async markCounselingInviteAnswered(
    id: string,
    customerId: string,
    responseId: string
  ): Promise<void> {
    const { error } = await this.sb
      .from("counseling_invites")
      .update({
        customer_id: customerId,
        response_id: responseId,
        answered_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw new Error(`[supabase] カウンセリング案内更新: ${error.message}`);
  }

  async deleteCounselingInvite(id: string): Promise<void> {
    const { error } = await this.sb.from("counseling_invites").delete().eq("id", id);
    if (error) throw new Error(`[supabase] カウンセリング案内削除: ${error.message}`);
  }

  // ---- タスク管理（ルーティン／依頼／幹部タスク） ----

  async createStaffTask(
    input: Omit<StaffTask, "id" | "doneAt" | "createdAt" | "updatedAt">
  ): Promise<StaffTask> {
    const legacy: Row = {
      kind: input.kind,
      title: input.title,
      note: input.note,
      assignee_staff_id: input.assigneeStaffId,
      created_by: input.createdBy,
      due_date: input.dueDate || null,
      repeat_rule: input.repeat,
      repeat_days: input.repeatDays,
      status: input.status,
    };
    let { data, error } = await this.sb
      .from("staff_tasks")
      .insert({ ...legacy, task_type: input.taskType })
      .select()
      .single();
    if (isMissingColumn(error)) {
      // schema.sql を流し直す前のDB：種類はくり返しの有無で決まるので、列なしでも同じ結果になる
      ({ data, error } = await this.sb.from("staff_tasks").insert(legacy).select().single());
    }
    return mapStaffTask(must(data, error, "タスク作成"));
  }

  async getStaffTask(id: string): Promise<StaffTask | null> {
    const { data } = await this.sb.from("staff_tasks").select("*").eq("id", id).maybeSingle();
    return data ? mapStaffTask(data) : null;
  }

  async listStaffTasks(filter?: {
    kind?: TaskKind;
    taskType?: TaskType;
    assigneeStaffId?: string;
    createdBy?: string;
    includeDone?: boolean;
  }): Promise<StaffTask[]> {
    let query = this.sb
      .from("staff_tasks")
      .select("*")
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at");
    if (filter?.kind) query = query.eq("kind", filter.kind);
    if (filter?.assigneeStaffId) query = query.eq("assignee_staff_id", filter.assigneeStaffId);
    if (filter?.createdBy) query = query.eq("created_by", filter.createdBy);
    if (!filter?.includeDone) query = query.neq("status", "done");
    const { data, error } = await query;
    // 種類はくり返しの有無からも決まる（列が無いDBでも同じ）ので、読んだあとに絞る
    return must(data, error, "タスク一覧")
      .map(mapStaffTask)
      .filter((t: StaffTask) => !filter?.taskType || t.taskType === filter.taskType);
  }

  async updateStaffTask(
    id: string,
    patch: Partial<
      Pick<StaffTask, "title" | "note" | "assigneeStaffId" | "dueDate" | "repeat" | "repeatDays" | "status">
    >
  ): Promise<void> {
    const row: Row = { updated_at: new Date().toISOString() };
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.note !== undefined) row.note = patch.note;
    if (patch.assigneeStaffId !== undefined) row.assignee_staff_id = patch.assigneeStaffId;
    if (patch.dueDate !== undefined) row.due_date = patch.dueDate || null;
    if (patch.repeat !== undefined) row.repeat_rule = patch.repeat;
    if (patch.repeatDays !== undefined) row.repeat_days = patch.repeatDays;
    if (patch.status !== undefined) {
      row.status = patch.status;
      row.done_at = patch.status === "done" ? new Date().toISOString() : null;
    }
    const { error } = await this.sb.from("staff_tasks").update(row).eq("id", id);
    if (error) throw new Error(`[supabase] タスク更新: ${error.message}`);
  }

  async deleteStaffTask(id: string): Promise<void> {
    const { error } = await this.sb.from("staff_tasks").delete().eq("id", id);
    if (error) throw new Error(`[supabase] タスク削除: ${error.message}`);
  }

  async setTaskCompletion(taskId: string, date: string, staffId: string, done: boolean): Promise<void> {
    if (done) {
      const { error } = await this.sb
        .from("task_completions")
        .upsert(
          { task_id: taskId, date, done_by: staffId, done_at: new Date().toISOString() },
          { onConflict: "task_id,date" }
        );
      if (error) throw new Error(`[supabase] タスク完了記録: ${error.message}`);
    } else {
      const { error } = await this.sb
        .from("task_completions")
        .delete()
        .eq("task_id", taskId)
        .eq("date", date);
      if (error) throw new Error(`[supabase] タスク完了取消: ${error.message}`);
    }
  }

  async listTaskCompletions(filter: {
    from: string;
    to: string;
    taskIds?: string[];
  }): Promise<TaskCompletion[]> {
    if (filter.taskIds && filter.taskIds.length === 0) return [];
    let query = this.sb
      .from("task_completions")
      .select("*")
      .gte("date", filter.from)
      .lte("date", filter.to);
    if (filter.taskIds) query = query.in("task_id", filter.taskIds);
    const { data, error } = await query;
    return must(data, error, "タスク完了一覧").map(mapTaskCompletion);
  }

  // ---- 幹部：日報の気づき確認 ----

  async listExecNoticeChecks(reportIds: string[]): Promise<ExecNoticeCheck[]> {
    if (reportIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("exec_notice_checks")
      .select("*")
      .in("report_id", reportIds);
    return must(data, error, "気づき確認一覧").map(mapExecNoticeCheck);
  }

  async setExecNoticeChecked(reportId: string, staffId: string, checked: boolean): Promise<void> {
    if (checked) {
      const { error } = await this.sb
        .from("exec_notice_checks")
        .upsert(
          { report_id: reportId, checked_by: staffId, checked_at: new Date().toISOString() },
          { onConflict: "report_id" }
        );
      if (error) throw new Error(`[supabase] 気づき確認: ${error.message}`);
    } else {
      const { error } = await this.sb
        .from("exec_notice_checks")
        .delete()
        .eq("report_id", reportId);
      if (error) throw new Error(`[supabase] 気づき確認取消: ${error.message}`);
    }
  }

  // ---- 社内トークルーム ----

  async listChatRooms(staffId: string): Promise<ChatRoom[]> {
    const { data: memberRows, error: memberError } = await this.sb
      .from("chat_members")
      .select("room_id")
      .eq("staff_id", staffId);
    const roomIds = must(memberRows, memberError, "トークルーム参加一覧").map((r: Row) => r.room_id);
    if (roomIds.length === 0) return [];
    const { data, error } = await this.sb.from("chat_rooms").select("*").in("id", roomIds);
    return must(data, error, "トークルーム一覧").map(mapChatRoom);
  }

  async getChatRoom(roomId: string): Promise<ChatRoom | null> {
    const { data } = await this.sb.from("chat_rooms").select("*").eq("id", roomId).maybeSingle();
    return data ? mapChatRoom(data) : null;
  }

  async listChatMembers(roomIds: string[]): Promise<ChatMember[]> {
    if (roomIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("chat_members")
      .select("*")
      .in("room_id", roomIds);
    return must(data, error, "トークルームのメンバー一覧").map(mapChatMember);
  }

  async getOrCreateDmRoom(staffA: string, staffB: string): Promise<ChatRoom> {
    const dmKey = `dm:${[staffA, staffB].sort().join(":")}`;
    const { data: existing } = await this.sb
      .from("chat_rooms")
      .select("*")
      .eq("dm_key", dmKey)
      .maybeSingle();
    if (existing) return mapChatRoom(existing);

    const { data, error } = await this.sb
      .from("chat_rooms")
      .insert({ name: "", is_group: false, dm_key: dmKey, created_by: staffA })
      .select()
      .single();
    const room = mapChatRoom(must(data, error, "DM作成"));
    const { error: memberError } = await this.sb.from("chat_members").insert(
      [staffA, staffB].map((id) => ({ room_id: room.id, staff_id: id }))
    );
    if (memberError) throw new Error(`[supabase] DMメンバー登録: ${memberError.message}`);
    return room;
  }

  async createGroupRoom(name: string, createdBy: string, memberIds: string[]): Promise<ChatRoom> {
    const { data, error } = await this.sb
      .from("chat_rooms")
      .insert({ name, is_group: true, dm_key: "", room_key: "", created_by: createdBy })
      .select()
      .single();
    const room = mapChatRoom(must(data, error, "グループ作成"));
    // 自分が入らないグループも作れる（memberIds がそのまま参加者になる）
    const ids = [...new Set(memberIds)];
    if (ids.length > 0) {
      const { error: memberError } = await this.sb.from("chat_members").insert(
        ids.map((id) => ({ room_id: room.id, staff_id: id }))
      );
      if (memberError) throw new Error(`[supabase] グループメンバー登録: ${memberError.message}`);
    }
    return room;
  }

  async updateGroupRoom(
    roomId: string,
    patch: { name?: string; memberIds?: string[] }
  ): Promise<void> {
    if (patch.name !== undefined) {
      const { error } = await this.sb
        .from("chat_rooms")
        .update({ name: patch.name })
        .eq("id", roomId)
        .eq("is_group", true);
      if (error) throw new Error(`[supabase] グループ名変更: ${error.message}`);
    }
    if (!patch.memberIds) return;

    const next = [...new Set(patch.memberIds)];
    const { data: current } = await this.sb
      .from("chat_members")
      .select("staff_id")
      .eq("room_id", roomId);
    const currentIds = (current ?? []).map((r: Row) => r.staff_id as string);
    const removed = currentIds.filter((id) => !next.includes(id));
    const added = next.filter((id) => !currentIds.includes(id));

    if (removed.length > 0) {
      const { error } = await this.sb
        .from("chat_members")
        .delete()
        .eq("room_id", roomId)
        .in("staff_id", removed);
      if (error) throw new Error(`[supabase] メンバー削除: ${error.message}`);
    }
    if (added.length > 0) {
      const { error } = await this.sb
        .from("chat_members")
        .insert(added.map((id) => ({ room_id: roomId, staff_id: id })));
      if (error) throw new Error(`[supabase] メンバー追加: ${error.message}`);
    }
  }

  async ensureAllRoom(staffIds: string[]): Promise<ChatRoom> {
    const { data: existing } = await this.sb
      .from("chat_rooms")
      .select("*")
      .eq("room_key", ALL_ROOM_KEY)
      .maybeSingle();

    let room: ChatRoom;
    if (existing) {
      room = mapChatRoom(existing);
    } else {
      const { data, error } = await this.sb
        .from("chat_rooms")
        .insert({
          name: ALL_ROOM_NAME,
          is_group: true,
          dm_key: "",
          room_key: ALL_ROOM_KEY,
          created_by: staffIds[0],
        })
        .select()
        .single();
      room = mapChatRoom(must(data, error, "全体共有ルーム作成"));
    }

    // 在籍者は全員参加（あとから入った人も自動で入る）。既読の位置は触らない
    const { data: members } = await this.sb
      .from("chat_members")
      .select("staff_id")
      .eq("room_id", room.id);
    const joined = new Set((members ?? []).map((r: Row) => r.staff_id as string));
    const missing = staffIds.filter((id) => !joined.has(id));
    if (missing.length > 0) {
      // 参加直後に過去ログが全部未読にならないよう、既読の起点は「今」にする
      const { error } = await this.sb.from("chat_members").insert(
        missing.map((id) => ({ room_id: room.id, staff_id: id }))
      );
      if (error) throw new Error(`[supabase] 全体共有への参加: ${error.message}`);
    }
    return room;
  }

  async listChatMessages(roomId: string, limit = 100): Promise<ChatMessage[]> {
    const { data, error } = await this.sb
      .from("chat_messages")
      .select("*")
      .eq("room_id", roomId)
      .order("created_at", { ascending: false })
      .limit(limit);
    return must(data, error, "メッセージ一覧").map(mapChatMessage).reverse();
  }

  async listChatMessagesForRooms(roomIds: string[], limit = 300): Promise<ChatMessage[]> {
    if (roomIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("chat_messages")
      .select("*")
      .in("room_id", roomIds)
      .order("created_at", { ascending: false })
      .limit(limit);
    return must(data, error, "メッセージ一覧").map(mapChatMessage);
  }

  async listChatMessagesByIds(ids: string[]): Promise<ChatMessage[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.sb.from("chat_messages").select("*").in("id", ids);
    return must(data, error, "メッセージ取得").map(mapChatMessage);
  }

  async listPinnedChatMessages(roomId: string): Promise<ChatMessage[]> {
    const { data, error } = await this.sb
      .from("chat_messages")
      .select("*")
      .eq("room_id", roomId)
      .eq("pinned", true)
      .eq("deleted", false)
      .order("created_at", { ascending: false });
    return must(data, error, "ノート一覧").map(mapChatMessage);
  }

  async listAnnouncedChatMessages(limit = 5): Promise<ChatMessage[]> {
    const { data, error } = await this.sb
      .from("chat_messages")
      .select("*")
      .not("announced_at", "is", null)
      .eq("deleted", false)
      .order("announced_at", { ascending: false })
      .limit(limit);
    return must(data, error, "アナウンス一覧").map(mapChatMessage);
  }

  async createChatMessage(input: ChatMessageInput): Promise<ChatMessage> {
    const { data, error } = await this.sb
      .from("chat_messages")
      .insert({
        room_id: input.roomId,
        sender_id: input.senderId,
        body: input.body,
        image: input.image,
        file: input.file ?? "",
        file_name: input.fileName ?? "",
        reply_to_id: input.replyToId || null,
        mentions: input.mentions ?? [],
      })
      .select()
      .single();
    const message = mapChatMessage(must(data, error, "メッセージ送信"));
    await this.markChatRead(input.roomId, input.senderId);
    return message;
  }

  async deleteChatMessage(id: string, staffId: string): Promise<void> {
    const { error } = await this.sb
      .from("chat_messages")
      .update({
        deleted: true,
        body: "",
        image: "",
        file: "",
        file_name: "",
        pinned: false,
        announced_at: null,
      })
      .eq("id", id)
      .eq("sender_id", staffId);
    if (error) throw new Error(`[supabase] メッセージ取消: ${error.message}`);
  }

  async setChatMessagePinned(id: string, pinned: boolean): Promise<void> {
    const { error } = await this.sb
      .from("chat_messages")
      .update({ pinned })
      .eq("id", id)
      .eq("deleted", false);
    if (error) throw new Error(`[supabase] ノート固定: ${error.message}`);
  }

  async setChatMessageAnnounced(id: string, staffId: string, announced: boolean): Promise<void> {
    const { error } = await this.sb
      .from("chat_messages")
      .update({
        announced_at: announced ? new Date().toISOString() : null,
        announced_by: announced ? staffId : null,
      })
      .eq("id", id)
      .eq("deleted", false);
    if (error) throw new Error(`[supabase] アナウンス: ${error.message}`);
  }

  async markChatRead(roomId: string, staffId: string): Promise<void> {
    const { error } = await this.sb
      .from("chat_members")
      .update({ last_read_at: new Date().toISOString() })
      .eq("room_id", roomId)
      .eq("staff_id", staffId);
    if (error) throw new Error(`[supabase] 既読更新: ${error.message}`);
  }

  async toggleChatReaction(messageId: string, staffId: string, emoji: string): Promise<void> {
    const { data } = await this.sb
      .from("chat_reactions")
      .select("message_id")
      .eq("message_id", messageId)
      .eq("staff_id", staffId)
      .eq("emoji", emoji)
      .maybeSingle();
    if (data) {
      const { error } = await this.sb
        .from("chat_reactions")
        .delete()
        .eq("message_id", messageId)
        .eq("staff_id", staffId)
        .eq("emoji", emoji);
      if (error) throw new Error(`[supabase] リアクション取消: ${error.message}`);
    } else {
      const { error } = await this.sb
        .from("chat_reactions")
        .insert({ message_id: messageId, staff_id: staffId, emoji });
      if (error) throw new Error(`[supabase] リアクション: ${error.message}`);
    }
  }

  async listChatReactions(messageIds: string[]): Promise<ChatReaction[]> {
    if (messageIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("chat_reactions")
      .select("*")
      .in("message_id", messageIds);
    return must(data, error, "リアクション一覧").map(mapChatReaction);
  }

  async listChatMembersByStaff(staffIds: string[]): Promise<ChatMember[]> {
    if (staffIds.length === 0) return [];
    const { data, error } = await this.sb.from("chat_members").select("*").in("staff_id", staffIds);
    return must(data, error, "トークの参加情報").map(mapChatMember);
  }

  async listChatMessageMeta(roomIds: string[], from: Date, to: Date): Promise<ChatMessageMeta[]> {
    if (roomIds.length === 0) return [];
    // 本文・写真（データURL）は読まない（重いので、集計に要る列だけ）
    const { data, error } = await this.sb
      .from("chat_messages")
      .select("id, room_id, sender_id, created_at, deleted")
      .in("room_id", roomIds)
      .gte("created_at", from.toISOString())
      .lte("created_at", to.toISOString())
      .limit(5000);
    return must(data, error, "トークの投稿（集計用）").map((r: Row) => ({
      id: r.id,
      roomId: r.room_id,
      senderId: r.sender_id,
      createdAt: new Date(r.created_at),
      deleted: r.deleted ?? false,
    }));
  }

  async acknowledgeChatMessage(messageId: string, staffId: string): Promise<void> {
    // 2回押しても1件（先に押した時刻を残す）
    const { error } = await this.sb
      .from("chat_acknowledgements")
      .upsert({ message_id: messageId, staff_id: staffId }, { onConflict: "message_id,staff_id", ignoreDuplicates: true });
    if (error) throw new Error(`[supabase] 確認しました: ${error.message}`);
  }

  async listChatAcknowledgements(messageIds: string[]): Promise<ChatAcknowledgement[]> {
    if (messageIds.length === 0) return [];
    const rows: Row[] = [];
    // 一度に渡すIDが多すぎないよう分けて読む（全体共有は投稿が多い）
    for (let i = 0; i < messageIds.length; i += 200) {
      const { data, error } = await this.sb
        .from("chat_acknowledgements")
        .select("*")
        .in("message_id", messageIds.slice(i, i + 200));
      if (isMissingTable(error)) return []; // schema.sql を流し直す前のDB（まだ誰も押せない）
      rows.push(...must(data, error, "確認しました一覧"));
    }
    return rows.map((r) => ({
      messageId: r.message_id,
      staffId: r.staff_id,
      acknowledgedAt: new Date(r.acknowledged_at),
    }));
  }

  // ---- AIしもん（相談の記録） ----

  async addAiShimonMessages(rows: Omit<AiShimonMessage, "id">[]): Promise<void> {
    if (rows.length === 0) return;
    const { error } = await this.sb.from("ai_shimon_messages").insert(
      rows.map((r) => ({
        staff_id: r.staffId,
        thread_id: r.threadId,
        role: r.role,
        content: r.content,
        created_at: r.createdAt.toISOString(),
      }))
    );
    if (error) throw new Error(`[supabase] AIしもんの相談の記録: ${error.message}`);
  }

  async listAiShimonThreads(filter?: { staffId?: string; limit?: number }): Promise<AiShimonThread[]> {
    // 一覧は相談した人の発言だけから組み立てる（返答の本文まで読むと重いため）。直近2000件ぶん
    let query = this.sb
      .from("ai_shimon_messages")
      .select("id, staff_id, thread_id, role, content, created_at")
      .eq("role", "user")
      .order("created_at", { ascending: false })
      .limit(2000);
    if (filter?.staffId) query = query.eq("staff_id", filter.staffId);
    const { data, error } = await query;
    return summarizeThreads(must(data, error, "AIしもんの相談一覧").map(mapAiShimonMessage), filter?.limit ?? 100);
  }

  async listAiShimonMessages(staffId: string, threadId: string): Promise<AiShimonMessage[]> {
    const { data, error } = await this.sb
      .from("ai_shimon_messages")
      .select("*")
      .eq("staff_id", staffId)
      .eq("thread_id", threadId)
      .order("created_at")
      .limit(500);
    return must(data, error, "AIしもんの相談").map(mapAiShimonMessage);
  }

  // ---- 会議体マスタ ----

  async listCommittees(): Promise<Committee[]> {
    const { data, error } = await this.sb.from("committees").select("*").order("sort_order");
    const rows = must(data, error, "会議体一覧");
    if (rows.length > 0) return rows.map(mapCommittee);

    // 初回だけテンプレートから流し込む（以降は画面から編集できる）
    const seeds = committeesFromTemplates();
    const { error: seedError } = await this.sb.from("committees").insert(
      seeds.map((c) => ({
        committee_key: c.committeeKey,
        name: c.name,
        purpose: c.purpose,
        cadence: c.cadence,
        duration_min: c.durationMin,
        participants_hint: c.participantsHint,
        org_teams: c.orgTeams,
        member_staff_ids: c.memberStaffIds,
        agenda: c.agenda,
        prechecks: c.prechecks,
        sort_order: c.sortOrder,
        is_active: c.isActive,
      }))
    );
    if (seedError) throw new Error(`[supabase] 会議体の初期化: ${seedError.message}`);
    const { data: seeded, error: reloadError } = await this.sb
      .from("committees")
      .select("*")
      .order("sort_order");
    return must(seeded, reloadError, "会議体一覧").map(mapCommittee);
  }

  async upsertCommittee(input: Omit<Committee, "id">): Promise<void> {
    const { error } = await this.sb.from("committees").upsert(
      {
        committee_key: input.committeeKey,
        name: input.name,
        purpose: input.purpose,
        cadence: input.cadence,
        duration_min: input.durationMin,
        participants_hint: input.participantsHint,
        org_teams: input.orgTeams,
        member_staff_ids: input.memberStaffIds,
        agenda: input.agenda,
        prechecks: input.prechecks,
        sort_order: input.sortOrder,
        is_active: input.isActive,
      },
      { onConflict: "committee_key" }
    );
    if (error) throw new Error(`[supabase] 会議体の保存: ${error.message}`);
  }

  async deleteCommittee(committeeKey: string): Promise<void> {
    const { error } = await this.sb
      .from("committees")
      .delete()
      .eq("committee_key", committeeKey);
    if (error) throw new Error(`[supabase] 会議体の削除: ${error.message}`);
  }

  // ---- 店長・副店長のルーティン業務 ----

  async listManagerRoutines(): Promise<ManagerRoutine[]> {
    const { data, error } = await this.sb
      .from("manager_routines")
      .select("*")
      .order("cycle")
      .order("sort_order");
    const order: Record<RoutineCycle, number> = { daily: 0, weekly: 1, monthly: 2 };
    return must(data, error, "ルーティン業務一覧")
      .map(mapManagerRoutine)
      .sort((a, b) => order[a.cycle] - order[b.cycle] || a.sortOrder - b.sortOrder);
  }

  async createManagerRoutine(input: Omit<ManagerRoutine, "id">): Promise<ManagerRoutine> {
    const { data, error } = await this.sb
      .from("manager_routines")
      .insert({
        title: input.title,
        cycle: input.cycle,
        note: input.note,
        sort_order: input.sortOrder,
        is_active: input.isActive,
        audience: input.audience,
      })
      .select()
      .single();
    if (isMissingColumn(error)) {
      throw new Error(
        "[supabase] ルーティン業務の追加: 対象（幹部／スタイリスト）の列がありません。supabase/schema.sql を実行してください"
      );
    }
    return mapManagerRoutine(must(data, error, "ルーティン業務の追加"));
  }

  async updateManagerRoutine(
    id: string,
    patch: Partial<Omit<ManagerRoutine, "id">>
  ): Promise<void> {
    const row: Row = {};
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.cycle !== undefined) row.cycle = patch.cycle;
    if (patch.note !== undefined) row.note = patch.note;
    if (patch.sortOrder !== undefined) row.sort_order = patch.sortOrder;
    if (patch.isActive !== undefined) row.is_active = patch.isActive;
    if (patch.audience !== undefined) row.audience = patch.audience;
    if (Object.keys(row).length === 0) return;
    const { error } = await this.sb.from("manager_routines").update(row).eq("id", id);
    if (error) throw new Error(`[supabase] ルーティン業務の更新: ${error.message}`);
  }

  async deleteManagerRoutine(id: string): Promise<void> {
    const { error } = await this.sb.from("manager_routines").delete().eq("id", id);
    if (error) throw new Error(`[supabase] ルーティン業務の削除: ${error.message}`);
  }

  async setManagerRoutineChecked(input: {
    routineId: string;
    periodKey: string;
    subjectKey: string;
    storeId: string | null;
    staffId: string;
    checked: boolean;
  }): Promise<void> {
    if (input.checked) {
      const { error } = await this.sb.from("manager_routine_checks").upsert(
        {
          routine_id: input.routineId,
          period_key: input.periodKey,
          subject_key: input.subjectKey,
          store_id: input.storeId,
          staff_id: input.staffId,
          checked_at: new Date().toISOString(),
        },
        { onConflict: "routine_id,period_key,subject_key" }
      );
      if (error) {
        throw new Error(
          isMissingColumn(error) || /no unique|ON CONFLICT/i.test(error.message)
            ? "[supabase] ルーティンの記録: 店舗ごとの記録の列がありません。supabase/schema.sql を実行してください"
            : `[supabase] ルーティンの記録: ${error.message}`
        );
      }
    } else {
      const { error } = await this.sb
        .from("manager_routine_checks")
        .delete()
        .eq("routine_id", input.routineId)
        .eq("period_key", input.periodKey)
        .eq("subject_key", input.subjectKey);
      if (error) throw new Error(`[supabase] ルーティンの記録取消: ${error.message}`);
    }
  }

  async listManagerRoutineChecks(periodKeys: string[]): Promise<ManagerRoutineCheck[]> {
    if (periodKeys.length === 0) return [];
    const { data, error } = await this.sb
      .from("manager_routine_checks")
      .select("*")
      .in("period_key", periodKeys);
    return must(data, error, "ルーティンの記録一覧").map(mapManagerRoutineCheck);
  }

  // ---- アプリ設定 ----

  async listAppSettings(): Promise<AppSetting[]> {
    const { data, error } = await this.sb.from("app_settings").select("*");
    return must(data, error, "アプリ設定").map((r: Row) => ({ key: r.key, value: r.value ?? "" }));
  }

  async listPushSubscriptions(staffIds: string[]): Promise<PushSubscriptionRow[]> {
    if (staffIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("push_subscriptions")
      .select("*")
      .in("staff_id", staffIds);
    return must(data, error, "Push購読一覧").map((r: Row) => ({
      id: r.id,
      staffId: r.staff_id,
      endpoint: r.endpoint,
      p256dh: r.p256dh ?? "",
      auth: r.auth ?? "",
      userAgent: r.user_agent ?? "",
      createdAt: new Date(r.created_at),
    }));
  }

  async upsertPushSubscription(input: {
    staffId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent: string;
  }): Promise<void> {
    const { error } = await this.sb.from("push_subscriptions").upsert(
      {
        staff_id: input.staffId,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        user_agent: input.userAgent,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" }
    );
    if (error) throw new Error(`[supabase] Push購読保存: ${error.message}`);
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    const { error } = await this.sb.from("push_subscriptions").delete().eq("endpoint", endpoint);
    if (error) throw new Error(`[supabase] Push購読削除: ${error.message}`);
  }

  // ---- ホームの朝の画面 ----

  async listDailyWords(): Promise<DailyWord[]> {
    const { data, error } = await this.sb.from("daily_words").select("*").order("sort_order").order("created_at");
    if (isMissingTable(error)) return []; // schema.sql を流し直す前のDB（言葉はまだ出さない）
    return must(data, error, "しもんさんの言葉").map((r: Row) => ({
      id: r.id,
      body: r.body ?? "",
      sortOrder: r.sort_order ?? 0,
      isActive: r.is_active ?? true,
      createdAt: new Date(r.created_at),
    }));
  }

  async createDailyWord(body: string): Promise<DailyWord> {
    const words = await this.listDailyWords();
    const maxOrder = Math.max(0, ...words.map((w) => w.sortOrder));
    const { data, error } = await this.sb
      .from("daily_words")
      .insert({ body, sort_order: maxOrder + 10 })
      .select()
      .single();
    const r = must(data, error, "しもんさんの言葉の登録");
    return { id: r.id, body: r.body, sortOrder: r.sort_order, isActive: r.is_active, createdAt: new Date(r.created_at) };
  }

  async updateDailyWord(id: string, patch: Partial<Pick<DailyWord, "body" | "sortOrder" | "isActive">>): Promise<void> {
    const row: Row = {};
    if (patch.body !== undefined) row.body = patch.body;
    if (patch.sortOrder !== undefined) row.sort_order = patch.sortOrder;
    if (patch.isActive !== undefined) row.is_active = patch.isActive;
    if (Object.keys(row).length === 0) return;
    const { error } = await this.sb.from("daily_words").update(row).eq("id", id);
    if (error) throw new Error(`[supabase] しもんさんの言葉の更新: ${error.message}`);
  }

  async deleteDailyWord(id: string): Promise<void> {
    const { error } = await this.sb.from("daily_words").delete().eq("id", id);
    if (error) throw new Error(`[supabase] しもんさんの言葉の削除: ${error.message}`);
  }

  async listDailyWordShown(limit: number): Promise<DailyWordShown[]> {
    const { data, error } = await this.sb
      .from("daily_word_log")
      .select("*")
      .order("shown_on", { ascending: false })
      .limit(limit);
    if (isMissingTable(error)) return [];
    return must(data, error, "出した言葉").map((r: Row) => ({ date: r.shown_on, wordId: r.word_id ?? null }));
  }

  async recordDailyWordShown(date: string, wordId: string): Promise<void> {
    const { error } = await this.sb
      .from("daily_word_log")
      .upsert({ shown_on: date, word_id: wordId }, { onConflict: "shown_on", ignoreDuplicates: true });
    if (isMissingTable(error)) return;
    if (error) throw new Error(`[supabase] 出した言葉の記録: ${error.message}`);
  }

  async getDailyBrief(staffId: string, date: string): Promise<DailyBrief | null> {
    const { data, error } = await this.sb
      .from("ai_daily_briefs")
      .select("*")
      .eq("staff_id", staffId)
      .eq("brief_date", date)
      .maybeSingle();
    if (isMissingTable(error)) return null;
    if (error) throw new Error(`[supabase] 今日のタスクの取得: ${error.message}`);
    if (!data) return null;
    return {
      staffId: data.staff_id,
      date: data.brief_date,
      items: Array.isArray(data.items)
        ? data.items.map((i: Row) => ({ text: String(i.text ?? ""), detail: String(i.detail ?? "") }))
        : [],
      ai: data.ai ?? false,
      model: data.model ?? "",
      createdAt: new Date(data.created_at),
    };
  }

  async saveDailyBrief(input: Omit<DailyBrief, "createdAt">): Promise<void> {
    const { error } = await this.sb.from("ai_daily_briefs").upsert(
      { staff_id: input.staffId, brief_date: input.date, items: input.items, ai: input.ai, model: input.model },
      { onConflict: "staff_id,brief_date", ignoreDuplicates: true }
    );
    if (isMissingTable(error)) return;
    if (error) throw new Error(`[supabase] 今日のタスクの保存: ${error.message}`);
  }

  async listPushPreferences(staffIds: string[]): Promise<PushPreference[]> {
    if (staffIds.length === 0) return [];
    const { data, error } = await this.sb.from("push_preferences").select("*").in("staff_id", staffIds);
    if (isMissingTable(error)) return []; // schema.sql を流し直す前のDB（＝全員すべて受け取る）
    return must(data, error, "通知の設定").map((r: Row) => ({
      staffId: r.staff_id,
      disabledKinds: Array.isArray(r.disabled_kinds) ? r.disabled_kinds.map(String) : [],
      updatedAt: new Date(r.updated_at),
    }));
  }

  async setPushPreference(staffId: string, disabledKinds: string[]): Promise<void> {
    const { error } = await this.sb.from("push_preferences").upsert(
      { staff_id: staffId, disabled_kinds: [...new Set(disabledKinds)], updated_at: new Date().toISOString() },
      { onConflict: "staff_id" }
    );
    if (error) throw new Error(`[supabase] 通知の設定の保存: ${error.message}`);
  }

  async setAppSetting(key: string, value: string): Promise<void> {
    const { error } = await this.sb
      .from("app_settings")
      .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw new Error(`[supabase] アプリ設定の保存: ${error.message}`);
  }

  // ---- 社内SNS（サンクスカード） ----

  async createThanksPost(input: Omit<ThanksPost, "id" | "createdAt">): Promise<ThanksPost> {
    const { data, error } = await this.sb
      .from("thanks_posts")
      .insert({
        from_staff_id: input.fromStaffId,
        to_staff_id: input.toStaffId,
        body: input.body,
        card_color: input.cardColor,
      })
      .select()
      .single();
    return mapThanksPost(must(data, error, "サンクスカード送信"));
  }

  async listThanksPosts(filter?: {
    from?: Date;
    to?: Date;
    limit?: number;
  }): Promise<ThanksPost[]> {
    let query = this.sb
      .from("thanks_posts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(filter?.limit ?? 100);
    if (filter?.from) query = query.gte("created_at", filter.from.toISOString());
    if (filter?.to) query = query.lt("created_at", filter.to.toISOString());
    const { data, error } = await query;
    return must(data, error, "サンクスカード一覧").map(mapThanksPost);
  }

  async toggleThanksLike(postId: string, staffId: string): Promise<void> {
    const { data } = await this.sb
      .from("thanks_likes")
      .select("post_id")
      .eq("post_id", postId)
      .eq("staff_id", staffId)
      .maybeSingle();
    if (data) {
      const { error } = await this.sb
        .from("thanks_likes")
        .delete()
        .eq("post_id", postId)
        .eq("staff_id", staffId);
      if (error) throw new Error(`[supabase] いいね取消: ${error.message}`);
    } else {
      const { error } = await this.sb
        .from("thanks_likes")
        .insert({ post_id: postId, staff_id: staffId });
      if (error) throw new Error(`[supabase] いいね: ${error.message}`);
    }
  }

  async listThanksLikes(postIds: string[]): Promise<ThanksLike[]> {
    if (postIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("thanks_likes")
      .select("*")
      .in("post_id", postIds);
    return must(data, error, "いいね一覧").map(mapThanksLike);
  }

  async createThanksComment(input: Omit<ThanksComment, "id" | "createdAt">): Promise<ThanksComment> {
    const { data, error } = await this.sb
      .from("thanks_comments")
      .insert({ post_id: input.postId, staff_id: input.staffId, body: input.body })
      .select()
      .single();
    return mapThanksComment(must(data, error, "コメント送信"));
  }

  async listThanksComments(postIds: string[]): Promise<ThanksComment[]> {
    if (postIds.length === 0) return [];
    const { data, error } = await this.sb
      .from("thanks_comments")
      .select("*")
      .in("post_id", postIds)
      .order("created_at");
    return must(data, error, "コメント一覧").map(mapThanksComment);
  }
}

let supabaseStore: SupabaseStore | null = null;

export function getSupabaseStore(): SupabaseStore {
  if (!supabaseStore) supabaseStore = new SupabaseStore();
  return supabaseStore;
}
