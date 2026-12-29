// ホームに出す「もうすぐ誕生日」。見に行かなくても、ホームを開けば必ず目に入るようにする。
// 誰に何を出すかは lib/birthday.ts で決める（権限のない人には何も渡さない）。

import { getDataStore } from "@/lib/data";
import { formatDateJa, todayJst } from "@/lib/date";
import { daysLeftLabel, listUpcomingBirthdays } from "@/lib/birthday";
import type { Session } from "@/lib/auth/session";
import { Icon } from "@/components/icons";

export async function BirthdayNotice({
  session,
  variant = "default",
}: {
  session: Session;
  variant?: "default" | "ios";
}) {
  const people = await listUpcomingBirthdays(getDataStore(), session, todayJst());
  if (people.length === 0) return null;
  return (
    <section
      aria-label="もうすぐ誕生日"
      className={
        variant === "ios"
          ? "ios-card !p-3.5 flex items-start gap-3 mt-4"
          : "flex items-start gap-3 rounded-2xl border border-brand-300 bg-gradient-to-r from-brand-100 to-brand-50 p-4 mb-4"
      }
    >
      <span className="w-10 h-10 shrink-0 rounded-xl bg-brand-500 text-white grid place-items-center">
        <Icon name="heart" className="w-5 h-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-bold text-ink-900">もうすぐ誕生日</h2>
        <ul className="mt-1.5 space-y-1.5">
          {people.map((p) => (
            <li key={p.staffId}>
              <span className="block text-sm font-bold text-ink-900 break-words">{p.name}さん</span>
              <span className="block text-xs text-ink-600">
                {formatDateJa(p.date)}・{daysLeftLabel(p.daysLeft)}
                {p.storeName && `・${p.storeName}`}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
