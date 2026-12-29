// 生年月日の必須化と「もうすぐ誕生日」
import { describe, expect, it } from "vitest";
import { daysLeftLabel, listUpcomingBirthdays, nextBirthday, normalizeBirthDate } from "@/lib/birthday";
import { getMockStore } from "@/lib/data/mock-store";
import { BIRTHDAY_NOTICE_DAYS_KEY } from "@/lib/settings";

const TODAY = "2026-12-29";

describe("生年月日の入力", () => {
  it("実在する日付だけ通す", () => {
    expect(normalizeBirthDate("2000-02-29", TODAY)).toBe("2000-02-29");
    expect(normalizeBirthDate("2001-02-29", TODAY)).toBe("");
    expect(normalizeBirthDate("2000-13-01", TODAY)).toBe("");
    expect(normalizeBirthDate("2000/01/01", TODAY)).toBe("");
  });

  it("空・未指定は通さない（新しい登録では必須になる）", () => {
    expect(normalizeBirthDate("", TODAY)).toBe("");
    expect(normalizeBirthDate(null, TODAY)).toBe("");
  });

  it("今年の日付など、15歳未満・100歳以上になるものは止める", () => {
    expect(normalizeBirthDate("2026-12-29", TODAY)).toBe("");
    expect(normalizeBirthDate("2011-12-30", TODAY)).toBe("");
    expect(normalizeBirthDate("2011-12-29", TODAY)).toBe("2011-12-29");
    expect(normalizeBirthDate("1926-12-29", TODAY)).toBe("");
  });
});

describe("次の誕生日", () => {
  it("今日なら今日、過ぎていれば来年", () => {
    expect(nextBirthday("2000-12-29", TODAY)).toBe("2026-12-29");
    expect(nextBirthday("2000-12-28", TODAY)).toBe("2027-12-28");
    expect(nextBirthday("2000-01-03", TODAY)).toBe("2027-01-03");
  });

  it("2月29日生まれは、うるう年でない年は2月28日", () => {
    expect(nextBirthday("2000-02-29", TODAY)).toBe("2027-02-28");
    expect(nextBirthday("2000-02-29", "2028-01-10")).toBe("2028-02-29");
  });

  it("残りの日数の言い方", () => {
    expect([0, 1, 5].map(daysLeftLabel)).toEqual(["今日", "明日", "あと5日"]);
  });
});

describe("もうすぐ誕生日", () => {
  const create = async (name: string, storeId: string, birthDate: string) =>
    getMockStore().createStaff({
      storeId,
      name,
      loginId: `birthday-${name}-${Date.now()}-${Math.random()}`,
      passwordHash: "x",
      role: "staff",
      fixedOvertimeHours: 20,
      birthDate,
    });
  // デモの人の誕生日と混ざらない日付で確かめる
  const today = "2031-08-10";

  it("管理者と幹部には全員分、店舗の管理者には担当店舗だけ、それ以外には出さない", async () => {
    const db = getMockStore();
    const eni = await create("ENiの人", "store-4", "2000-08-15");
    const manager = await db.getStaff("staff-manager");
    const eyes = await create("EREYSの人", manager!.managedStoreIds[0], "2000-08-12");
    const ids = async (staffId: string, role: "admin" | "manager" | "staff") =>
      (await listUpcomingBirthdays(db, { staffId, role }, today)).map((p) => p.staffId);

    expect(await ids("staff-admin", "admin")).toEqual([eyes.id, eni.id]);
    expect(await ids("staff-3", "staff")).toEqual([eyes.id, eni.id]); // 幹部
    expect(await ids("staff-manager", "manager")).toEqual([eyes.id]);
    expect(await ids("staff-5", "staff")).toEqual([]);
    expect(await ids(eni.id, "staff")).toEqual([]);
  });

  it("本人・無効にした人・期間より先の人は出さない", async () => {
    const db = getMockStore();
    const retired = await create("退職した人", "store-4", "2000-08-11");
    await db.updateStaff(retired.id, { isActive: false });
    const later = await create("先の人", "store-4", "2000-08-25");
    const self = await create("本人", "store-4", "2000-08-11");
    await db.updateStaff(self.id, { isExecutive: true });
    const ids = (await listUpcomingBirthdays(db, { staffId: self.id, role: "staff" }, today)).map((p) => p.staffId);
    expect(ids).not.toContain(retired.id);
    expect(ids).not.toContain(later.id);
    expect(ids).not.toContain(self.id);
  });

  it("「出さない」を選ぶと、管理者にも出さない", async () => {
    const db = getMockStore();
    await db.setAppSetting(BIRTHDAY_NOTICE_DAYS_KEY, "0");
    expect(await listUpcomingBirthdays(db, { staffId: "staff-admin", role: "admin" }, today)).toEqual([]);
    await db.setAppSetting(BIRTHDAY_NOTICE_DAYS_KEY, "14");
  });

  it("渡す中身に、生まれた年と生年月日を入れない", async () => {
    const db = getMockStore();
    const [first] = await listUpcomingBirthdays(db, { staffId: "staff-admin", role: "admin" }, today);
    expect(Object.keys(first).sort()).toEqual(["date", "daysLeft", "name", "staffId", "storeName"]);
    expect(first.date.startsWith("2031-")).toBe(true);
  });
});

describe("生年月日の置き場所", () => {
  it("スタッフの一覧・1人分には入らない（画面に渡しても見えない）", async () => {
    const db = getMockStore();
    expect((await db.listStaffBirthDates()).get("staff-3")).toBe("1996-09-03");
    for (const s of [...(await db.listStaff()), await db.getStaff("staff-3")]) {
      expect(JSON.stringify(s)).not.toContain("birthDate");
      expect(JSON.stringify(s)).not.toContain("1996-09-03");
    }
  });

  it("変えられる。渡さなければそのまま残る", async () => {
    const db = getMockStore();
    const updated = await db.updateStaff("staff-2", { birthDate: "2001-02-03" });
    expect(JSON.stringify(updated)).not.toContain("2001-02-03");
    await db.updateStaff("staff-2", { name: "田中 凛" });
    expect((await db.listStaffBirthDates()).get("staff-2")).toBe("2001-02-03");
  });

  it("スタッフを消すと、生年月日も消える", async () => {
    const db = getMockStore();
    const s = await db.createStaff({
      storeId: "store-4",
      name: "消す人",
      loginId: `delete-${Date.now()}`,
      passwordHash: "x",
      role: "staff",
      fixedOvertimeHours: 20,
      birthDate: "2000-01-01",
    });
    await db.deleteStaff(s.id);
    expect((await db.listStaffBirthDates()).has(s.id)).toBe(false);
  });
});
