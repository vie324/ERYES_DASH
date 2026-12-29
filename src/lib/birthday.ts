// スタッフの誕生日。お祝いを忘れたり遅れたりしないように、ホームに「もうすぐ誕生日」を出す。
//  ・生年月日を読み書きできるのは管理者だけ（マスタ設定）。Staff には入れず、別に取り出す
//    （スタッフの一覧は多くの画面に渡しているので、入れると全員に年齢が見えてしまうため）
//  ・ホームに渡すのは名前・店舗・月日だけ。生まれた年と年齢は渡さない
//  ・出す相手：管理者と幹部は全員分、店舗の管理者は担当店舗の分だけ。本人の分は本人に出さない

import { BIRTHDAY_NOTICE_DAYS_KEY, getChoiceSetting } from "@/lib/settings";
import type { DataStore, Role } from "@/lib/data/types";

/** 生年月日の列がまだ無いDBで保存しようとしたときの文 */
export const BIRTH_DATE_NOT_READY =
  "生年月日を保存するには、データベースの更新（supabase/schema.sql の再実行）が必要です";

/** 入れられる年齢の範囲（今年の日付を入れてしまうなどの入力まちがいを止める） */
const MIN_AGE = 15;
const MAX_AGE = 99;

const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** その日の時点の満年齢 */
function ageOn(birthDate: string, today: string): number {
  const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return today.slice(5) < birthDate.slice(5) ? years - 1 : years;
}

/** 生年月日の入力を確かめる。実在する日付で、15〜99歳になるものだけ通す。だめなら空文字 */
export function normalizeBirthDate(raw: unknown, today: string): string {
  const value = String(raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return "";
  const age = ageOn(value, today);
  return age >= MIN_AGE && age <= MAX_AGE ? value : "";
}

/** 今日以降でいちばん近い誕生日（今日なら今日）。2月29日生まれの人は、うるう年でない年は2月28日 */
export function nextBirthday(birthDate: string, today: string): string {
  const monthDay = birthDate.slice(5);
  const inYear = (y: number) => `${y}-${monthDay === "02-29" && !isLeapYear(y) ? "02-28" : monthDay}`;
  const year = Number(today.slice(0, 4));
  return inYear(year) >= today ? inYear(year) : inYear(year + 1);
}

/** ホームに出す1人分（生まれた年は入れない） */
export interface UpcomingBirthday {
  staffId: string;
  name: string;
  storeName: string;
  /** 次の誕生日（"YYYY-MM-DD"。年は今年か来年） */
  date: string;
  /** あと何日か（0＝今日） */
  daysLeft: number;
}

/** 見る人に出してよい「もうすぐ誕生日」を近い順に返す。権限のない人には、生年月日を読まずに空を返す */
export async function listUpcomingBirthdays(
  db: DataStore,
  viewer: { staffId: string; role: Role },
  today: string
): Promise<UpcomingBirthday[]> {
  const me = await db.getStaff(viewer.staffId);
  const seesAll = viewer.role === "admin" || (me?.isExecutive ?? false);
  const managed = new Set(viewer.role === "manager" ? (me?.managedStoreIds ?? []) : []);
  if (!seesAll && managed.size === 0) return [];
  const withinDays = Number(await getChoiceSetting(db, BIRTHDAY_NOTICE_DAYS_KEY));
  if (!withinDays) return [];

  const [staffList, birthDates, stores] = await Promise.all([
    db.listStaff(),
    db.listStaffBirthDates(),
    db.listStores(),
  ]);
  const storeNames = new Map(stores.map((s) => [s.id, s.name]));
  const people: UpcomingBirthday[] = [];
  for (const s of staffList) {
    const birthDate = birthDates.get(s.id);
    if (!birthDate || !s.isActive || s.id === viewer.staffId) continue;
    if (!seesAll && !managed.has(s.storeId)) continue;
    const date = nextBirthday(birthDate, today);
    const daysLeft = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
    if (daysLeft > withinDays) continue;
    people.push({ staffId: s.id, name: s.name, storeName: storeNames.get(s.storeId) ?? "", date, daysLeft });
  }
  return people.sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, "ja"));
}

/** 「今日」「明日」「あと5日」 */
export function daysLeftLabel(daysLeft: number): string {
  if (daysLeft === 0) return "今日";
  if (daysLeft === 1) return "明日";
  return `あと${daysLeft}日`;
}
