import { requireAdmin } from "@/lib/auth/session";
import { getDataStore } from "@/lib/data";
import { getBrand, BRAND_INFO } from "@/lib/brand";
import { todayJst } from "@/lib/date";
import { brandStoreIds } from "@/lib/shift/month";
import { PageHeader, StatusBadge } from "@/components/ui";
import { Icon } from "@/components/icons";
import {
  createStaffAction,
  createStoreAction,
  deleteStaffAction,
  deleteStoreAction,
  saveAppSettingsAction,
  saveChoiceSettingAction,
  saveTextSettingAction,
  updateStaffAction,
  updateStoreAction,
} from "../actions";
import {
  APP_SETTING_DEFS,
  CHOICE_SETTING_DEFS,
  TEXT_SETTING_DEFS,
  choiceSettingOf,
  settingsMap,
  textSettingOf,
} from "@/lib/settings";
import { env, isAnthropicConfigured } from "@/lib/env";
import { isPromptAvailable, knowledgeStatus, nicknameStatus, promptSource } from "@/lib/ai-shimon/prompt";
import { findOwner } from "@/lib/ai-shimon/access";

import { MAX_TIERS } from "@/lib/eni/forms";

/** 段数の選択肢（1〜MAX_TIERS段） */
const TIER_OPTIONS = Array.from({ length: MAX_TIERS }, (_, i) => i + 1);

const FLASH_MESSAGES: Record<string, { type: "ok" | "error"; text: string }> = {
  "saved=store": { type: "ok", text: "店舗情報を保存しました" },
  "saved=staff": { type: "ok", text: "スタッフ情報を保存しました" },
  "error=store": { type: "error", text: "店舗情報の入力内容を確認してください" },
  "error=staff_input": { type: "error", text: "スタッフ情報の入力内容を確認してください（パスワードは8文字以上）" },
  "error=staff_password": { type: "error", text: "パスワードは8文字以上で入力してください" },
  "error=staff_birth_date": {
    type: "error",
    text: "生年月日を確認してください（新しいスタッフの登録には必ず必要です。15歳以上になる日付を入れてください）",
  },
  "error=staff_duplicate": { type: "error", text: "そのログインIDは既に使われています" },
};

// マスタ設定：店舗（GPS座標・勤怠運用フラグ）とスタッフ（権限・固定残業・パスワード）
export default async function AdminSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; msg?: string; t?: string }>;
}) {
  const session = await requireAdmin();
  const params = await searchParams;
  const flashKey = params.saved ? `saved=${params.saved}` : params.error ? `error=${params.error}` : "";
  // 固定メッセージ（FLASH_MESSAGES）と、削除など動的メッセージ（msg/t）の両対応
  const flash = params.msg
    ? { type: params.t === "error" ? ("error" as const) : ("ok" as const), text: params.msg }
    : FLASH_MESSAGES[flashKey];

  const db = getDataStore();
  const [stores, staffList, appSettings, birthDates] = await Promise.all([
    db.listStores(),
    db.listStaff(),
    db.listAppSettings(),
    db.listStaffBirthDates(),
  ]);
  const today = todayJst();
  // 生年月日をまだ入れていない人（退職などで無効にした人は数えない）
  const missingBirthDates = staffList.filter((s) => s.isActive && !birthDates.has(s.id));
  const settings = settingsMap(appSettings);
  // 新しいスタッフの所属店舗の初期値：いま選んでいる業態の店舗
  // （以前は一覧の先頭の店舗だったため、ENiの人が EREYS の店舗の所属になり、ENiのシフト表に出なかった）
  const brand = (await getBrand()) ?? "eni";
  const newStaffStoreId = brandStoreIds(stores, BRAND_INFO[brand].label)[0] ?? stores[0]?.id ?? "";
  // AIしもんの準備状況（知識ファイルは「番号の有無」だけを出す。本文・ファイル名は画面に出さない）
  const aiShimon = {
    apiKey: isAnthropicConfigured(),
    prompt: isPromptAvailable(),
    knowledge: knowledgeStatus(),
    // 呼称表を何人ぶん読めているか（件数だけ。氏名・呼び名は画面に出さない）
    nicknames: nicknameStatus().count,
    // 03_フル版SKILL は語り口が旧ルールのままなので、full を使っていたら警告を出す
    usingFullPrompt: promptSource() === "full",
    model: env.aiShimonModel,
    // 相談の記録を読める代表（staff.is_owner。画面からは変えられない）
    owner: findOwner(staffList),
  };

  return (
    <div>
      <PageHeader title="マスタ設定" backHref="/admin" />

      {flash && (
        <p
          className={`rounded-xl text-sm font-bold px-4 py-3 mb-4 ${
            flash.type === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"
          }`}
        >
          {flash.text}
        </p>
      )}

      <section className="mb-5">
        <h2 className="font-display text-lg font-bold text-ink-900 mb-3">店舗一覧</h2>
        <p className="text-xs text-ink-500 mb-3">
          シフトは全店舗が対象です（店舗名に「ENi」「EREYS」が入っていると、シフト画面で業態ごとに絞り込まれます）。GPS打刻は「最寄りの店舗」の座標・許容半径で判定されます。
        </p>
        <div className="space-y-3">
          {stores.map((store, index) => (
            <details key={store.id} className="card group" open={stores.length === 1}>
              <summary className="flex items-center gap-2 cursor-pointer list-none">
                <span className="font-bold flex-1">
                  {store.name}
                  {index === 0 && <span className="text-xs text-ink-400 ml-2">（本店）</span>}
                </span>
                {store.attendanceEnabled ? (
                  <StatusBadge label="勤怠ON" tone="ok" />
                ) : (
                  <StatusBadge label="勤怠OFF" tone="muted" />
                )}
                <Icon name="chevronDown" className="w-4 h-4 text-brand-400 transition-transform duration-200 group-open:rotate-180" />
              </summary>
              <form action={updateStoreAction} className="space-y-3 mt-4 pt-4 border-t border-ink-100">
                <input type="hidden" name="id" value={store.id} />
                <div>
                  <label className="label">店舗名</label>
                  <input name="name" defaultValue={store.name} className="input" required />
                </div>
                <div>
                  <label className="label">住所</label>
                  <input name="address" defaultValue={store.address} className="input" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label">緯度</label>
                    <input name="lat" type="number" inputMode="decimal" step="any" defaultValue={store.lat} className="input" required />
                  </div>
                  <div>
                    <label className="label">経度</label>
                    <input name="lng" type="number" inputMode="decimal" step="any" defaultValue={store.lng} className="input" required />
                  </div>
                </div>
                <p className="text-xs text-ink-500">
                  ※ 緯度経度はGoogleマップで店舗を右クリック→表示される数値をコピーして貼り付けてください。
                </p>
                <div>
                  <label className="label">GPS許容半径（m）</label>
                  <input
                    name="gps_radius_m"
                    type="number"
                    inputMode="numeric"
                    min={10}
                    step={10}
                    defaultValue={store.gpsRadiusM}
                    className="input"
                    required
                  />
                </div>
                <label className="flex items-center gap-2 text-sm font-bold text-ink-600">
                  <input
                    type="checkbox"
                    name="attendance_enabled"
                    defaultChecked={store.attendanceEnabled}
                    className="h-5 w-5 accent-brand-500"
                  />
                  この店舗で勤怠（GPS打刻）を運用する
                </label>
                <button type="submit" className="btn-secondary w-full">この内容で更新</button>
              </form>

              {/* 店舗の削除（紐づくデータが無い場合のみ成功。最後の1店舗は不可） */}
              <form action={deleteStoreAction} className="mt-3 pt-3 border-t border-red-100 space-y-2">
                <input type="hidden" name="id" value={store.id} />
                <label className="flex items-center gap-2 text-xs font-bold text-red-600">
                  <input type="checkbox" name="confirm" className="h-4 w-4 accent-red-500" />
                  この店舗を削除する（元に戻せません）
                </label>
                <button type="submit" className="btn-danger w-full">店舗を削除</button>
                <p className="text-[11px] text-ink-400">
                  ※ スタッフ・打刻・現金・シフト等の記録が紐づく店舗は削除できません（先に付け替え・無効化が必要）。
                </p>
              </form>
            </details>
          ))}
        </div>

        <details className="card mt-3">
          <summary className="font-bold cursor-pointer list-none text-brand-700">
            ＋ 店舗を追加
          </summary>
          <form action={createStoreAction} className="space-y-3 mt-4 pt-4 border-t border-ink-100">
            <div>
              <label className="label" htmlFor="new_store_name">店舗名</label>
              <input id="new_store_name" name="name" className="input" placeholder="例）EREYS 新宿店" required />
            </div>
            <div>
              <label className="label" htmlFor="new_store_address">住所（任意）</label>
              <input id="new_store_address" name="address" className="input" />
            </div>
            <p className="text-xs text-ink-500">
              ※ 緯度経度は本店と同じ値で作成されます。追加後にこの画面で正しい座標へ変更してください。
            </p>
            <button type="submit" className="btn-primary w-full">店舗を追加</button>
          </form>
        </details>
      </section>

      <section id="staff-list" className="mb-5 scroll-mt-20">
        <h2 className="font-display text-lg font-bold text-ink-900 mb-3">スタッフ一覧</h2>
        {stores.length > 1 && (
          <p className="hint !mt-0 mb-3">
            所属店舗は、シフトの表（業態ごと）・幹部のルーティン業務・店舗ごとの集計に使います。名前をタップすると変えられます。
          </p>
        )}
        {missingBirthDates.length > 0 && (
          <p className="rounded-xl bg-red-50 text-red-600 text-sm font-bold px-4 py-3 mb-3">
            生年月日がまだ入っていない人が {missingBirthDates.length}人 います。「生年月日が未入力」の人をタップして入れてください。
          </p>
        )}
        <div className="space-y-3">
          {staffList.map((s) => (
            <details key={s.id} className="card group">
              {/* スマホでは名前を1行目、印を2行目に分ける（印が増えても名前が縦に折れないように） */}
              <summary className="flex flex-wrap sm:flex-nowrap items-center gap-2 cursor-pointer list-none">
                <span className="font-bold basis-full sm:basis-0 sm:flex-1">
                  {s.name}
                  <span className="text-xs text-ink-400 ml-2">ID: {s.loginId}</span>
                </span>
                {s.role === "admin" ? (
                  <StatusBadge label="管理者" tone="pending" />
                ) : s.role === "manager" ? (
                  <StatusBadge label="店舗の管理者" tone="pending" />
                ) : (
                  <StatusBadge label="スタッフ" tone="muted" />
                )}
                {stores.length > 1 && (
                  <StatusBadge label={stores.find((st) => st.id === s.storeId)?.name ?? "店舗不明"} tone="muted" />
                )}
                {s.isExecutive && <StatusBadge label="幹部" tone="warning" />}
                {s.jobType === "stylist" && <StatusBadge label="スタイリスト" tone="ok" />}
                {s.jobType === "assistant" && <StatusBadge label="アシスタント" tone="ok" />}
                <StatusBadge label={`${s.tiers}段`} tone="muted" />
                {s.isActive && !birthDates.has(s.id) && <StatusBadge label="生年月日が未入力" tone="danger" />}
                {!s.isActive && <StatusBadge label="無効" tone="danger" />}
                <Icon name="chevronDown" className="ml-auto w-4 h-4 text-brand-400 transition-transform duration-200 group-open:rotate-180" />
              </summary>
              <form action={updateStaffAction} className="space-y-3 mt-4 pt-4 border-t border-ink-100">
                <input type="hidden" name="id" value={s.id} />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label">氏名</label>
                    <input name="name" defaultValue={s.name} className="input" required />
                  </div>
                  <div>
                    <label className="label">呼び名</label>
                    <input name="nickname" defaultValue={s.nickname} maxLength={12} placeholder="例）たかひろ" className="input" />
                  </div>
                  <div>
                    <label className="label">所属店舗</label>
                    <select name="store_id" defaultValue={s.storeId} className="input">
                      {stores.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor={`birth_date_${s.id}`}>生年月日</label>
                    <input
                      id={`birth_date_${s.id}`}
                      name="birth_date"
                      type="date"
                      max={today}
                      defaultValue={birthDates.get(s.id) ?? ""}
                      required={birthDates.has(s.id)}
                      className="input"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label">権限</label>
                    <select
                      name="role"
                      defaultValue={s.role}
                      className="input"
                      disabled={s.id === session.staffId}
                    >
                      <option value="staff">スタッフ</option>
                      <option value="manager">店舗の管理者（担当店舗だけ）</option>
                      <option value="admin">管理者</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">固定残業（時間/月）</label>
                    <input
                      name="fixed_overtime_hours"
                      type="number"
                      min={0}
                      defaultValue={s.fixedOvertimeHours}
                      className="input"
                    />
                  </div>
                </div>
                <fieldset>
                  <legend className="label">担当店舗（店舗の管理者が見る店舗）</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {stores.map((st) => (
                      <label key={st.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="managed_store_ids"
                          value={st.id}
                          defaultChecked={s.managedStoreIds.includes(st.id)}
                          className="h-5 w-5 accent-brand-500"
                        />
                        {st.name}
                      </label>
                    ))}
                  </div>
                  <p className="hint">「店舗の管理者」にした人は、ここで選んだ店舗のスタッフの日報を見てコメントできます（例：イーリスを見る管理者はEREYSの店舗）。管理者・スタッフは空のままで構いません。</p>
                </fieldset>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label">職種（ENiのヘアスタッフのみ）</label>
                    <select name="job_type" defaultValue={s.jobType} className="input">
                      <option value="">未設定（アイサロン等）</option>
                      <option value="stylist">スタイリスト</option>
                      <option value="assistant">アシスタント</option>
                    </select>
                  </div>
                  <div>
                    <label className="label">ランク（アシスタントのみ）</label>
                    <select name="rank" defaultValue={s.rank} className="input">
                      <option value="">未設定</option>
                      <option value="first">ファースト</option>
                      <option value="middle">ミドル</option>
                      <option value="final">ファイナル</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="label">段数（一人当たり同時に回す席数）</label>
                  <select name="tiers" defaultValue={String(s.tiers)} className="input">
                    {TIER_OPTIONS.map((n) => (
                      <option key={n} value={n}>
                        {n}段（1日に回せる枠 {n * 8}時間）
                      </option>
                    ))}
                  </select>
                  <p className="hint">
                    日報の稼働率は「入客時間 ÷（段数 × 8時間）」で計算します。
                    2段の人は16時間ぶん回せる前提になります。
                  </p>
                </div>
                <div>
                  <label className="label">役割・担っていること（組織図に表示）</label>
                  <textarea
                    name="mission"
                    rows={2}
                    defaultValue={s.mission}
                    placeholder="例）理念の体現者。目標の進捗と実行に責任を持ち、チームを動かす。"
                    className="input min-h-16"
                  />
                </div>
                <label className="flex items-center gap-2 text-sm font-bold text-ink-600">
                  <input
                    type="checkbox"
                    name="is_executive"
                    defaultChecked={s.isExecutive}
                    className="h-5 w-5 accent-brand-500"
                  />
                  幹部メンバー
                </label>
                <p className="text-xs text-ink-400 -mt-1">
                  ※ 職種を設定するとホームがENi向けメニューになります。ランクでアシスタント週報の内容が変わります。
                  幹部は欠勤・早退の閲覧、発注管理、ペア設定、日報/週報の閲覧・コメントができます。
                </p>
                <div>
                  <label className="label">新しいパスワード（変更する場合のみ・8文字以上）</label>
                  <input name="new_password" type="password" autoComplete="new-password" className="input" />
                </div>
                <label className="flex items-center gap-2 text-sm font-bold text-ink-600">
                  <input
                    type="checkbox"
                    name="is_active"
                    defaultChecked={s.isActive}
                    disabled={s.id === session.staffId}
                    className="h-5 w-5 accent-brand-500"
                  />
                  有効（オフにするとログインできなくなります）
                </label>
                {s.id === session.staffId && (
                  <p className="text-xs text-ink-400">※ 自分自身の権限・有効フラグは変更できません</p>
                )}
                <button type="submit" className="btn-secondary w-full">この内容で更新</button>
              </form>

              {/* スタッフの削除（記録が無い場合のみ。通常は「無効」を推奨） */}
              {s.id !== session.staffId && (
                <form action={deleteStaffAction} className="mt-3 pt-3 border-t border-red-100 space-y-2">
                  <input type="hidden" name="id" value={s.id} />
                  <label className="flex items-center gap-2 text-xs font-bold text-red-600">
                    <input type="checkbox" name="confirm" className="h-4 w-4 accent-red-500" />
                    このスタッフを削除する（元に戻せません）
                  </label>
                  <button type="submit" className="btn-danger w-full">スタッフを削除</button>
                  <p className="text-[11px] text-ink-400">
                    ※ 日報・打刻・シフト等の記録があるスタッフは削除できません。退職時は上の「有効」をオフ（記録は残ります）。
                  </p>

                  {/* 強制削除：記録ごと消す。取り違え防止にログインIDの入力も求める */}
                  <details className="mt-2 pt-2 border-t border-red-100">
                    <summary className="cursor-pointer text-[11px] font-bold text-red-600">
                      記録があっても強制的に削除する
                    </summary>
                    <div className="mt-2 space-y-2">
                      <p className="text-[11px] text-ink-500 leading-relaxed">
                        本人の記録（日報・打刻・シフト希望・発注・トークの発言など）は
                        <span className="font-bold text-red-600">すべて消えます。</span>
                        トークルーム・議事録・一斉配信・タスクなどチームの共有物は消さず、
                        あなたに引き継ぎます。<span className="font-bold">元に戻せません。</span>
                      </p>
                      <label className="block text-[11px] font-bold text-red-600">
                        確認のため、このスタッフのログインID「{s.loginId}」を入力
                        <input
                          type="text"
                          name="confirm_login_id"
                          autoComplete="off"
                          placeholder={s.loginId}
                          className="input mt-1"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-[11px] font-bold text-red-600">
                        <input type="checkbox" name="force" className="h-4 w-4 accent-red-500" />
                        強制削除する（記録ごと消す）
                      </label>
                    </div>
                  </details>
                </form>
              )}
            </details>
          ))}
        </div>
      </section>

      <section className="card">
        <h2 className="font-display text-lg font-bold text-ink-900 mb-3">スタッフを追加</h2>
        <form action={createStaffAction} className="space-y-3">
          <div>
            <label className="label" htmlFor="new_name">氏名</label>
            <input id="new_name" name="name" className="input" placeholder="例）佐藤 美咲" required />
          </div>
          <div>
            <label className="label" htmlFor="new_birth_date">生年月日（必須）</label>
            <input id="new_birth_date" name="birth_date" type="date" max={today} className="input" required />
            <p className="hint">
              誕生日のお祝いを忘れないために使います。生年月日はこの画面（管理者だけ）でしか見られません。ホームのお知らせには月日だけが出ます。
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="new_login_id">ログインID（半角英数）</label>
              <input
                id="new_login_id"
                name="login_id"
                className="input"
                autoCapitalize="none"
                pattern="[a-zA-Z0-9_-]+"
                placeholder="例）misaki"
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="new_role">権限</label>
              <select id="new_role" name="role" className="input" defaultValue="staff">
                <option value="staff">スタッフ</option>
                <option value="manager">店舗の管理者（担当店舗だけ）</option>
                <option value="admin">管理者</option>
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="new_store">所属店舗</label>
            <select id="new_store" name="store_id" className="input" defaultValue={newStaffStoreId}>
              {stores.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
            <p className="hint">シフトの表（業態ごと）・幹部のルーティン業務・店舗ごとの集計に使います。</p>
          </div>
          <fieldset>
            <legend className="label">担当店舗（店舗の管理者にする人だけ）</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {stores.map((st) => (
                <label key={st.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="managed_store_ids" value={st.id} className="h-5 w-5 accent-brand-500" />
                  {st.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="new_password2">初期パスワード（8文字以上）</label>
              <input
                id="new_password2"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                className="input"
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="new_overtime">固定残業（時間/月）</label>
              {/* TODO: 固定残業時間の既定値は仮で20時間。契約内容に合わせて変更する */}
              <input
                id="new_overtime"
                name="fixed_overtime_hours"
                type="number"
                min={0}
                defaultValue={20}
                className="input"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="new_job_type">職種（ENiのヘアスタッフのみ）</label>
              <select id="new_job_type" name="job_type" className="input" defaultValue="">
                <option value="">未設定（アイサロン等）</option>
                <option value="stylist">スタイリスト</option>
                <option value="assistant">アシスタント</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="new_tiers">段数（同時に回す席数）</label>
              <select id="new_tiers" name="tiers" className="input" defaultValue="1">
                {TIER_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}段
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm font-bold text-ink-600">
            <input type="checkbox" name="is_executive" className="h-5 w-5 accent-brand-500" />
            幹部メンバー
          </label>
          <button type="submit" className="btn-primary w-full">スタッフを追加</button>
        </form>
      </section>

      {/* 外部サービスへのリンク（サロンボードなど） */}
      <section className="card mt-5">
        <h2 className="font-display text-lg font-bold text-ink-900 mb-3">外部サービスのリンク</h2>
        <form action={saveAppSettingsAction} className="space-y-3">
          {APP_SETTING_DEFS.map((def) => (
            <div key={def.key}>
              <label className="label" htmlFor={def.key}>
                {def.label}
              </label>
              <input
                id={def.key}
                name={def.key}
                type="url"
                inputMode="url"
                defaultValue={settings[def.key]}
                placeholder={def.placeholder}
                className="input"
              />
              <p className="hint">{def.note}</p>
            </div>
          ))}
          <button type="submit" className="btn-secondary w-full">リンクを保存</button>
          <p className="text-[11px] text-ink-400">
            ※ サロンボード・ノーション・カミキュラムは、メニューの「外部サービス」から新しいタブで開きます
            （サロンボードはダッシュボードの「サロンボードを開く」ボタンからも）。
            サロンボード・カミキュラムは空欄で保存すると既定のログインページに戻ります。
          </p>
        </form>
      </section>

      {/* 選ぶ設定（全体共有に投稿できる人・毎朝のリマインドの時刻）。1項目＝1フォーム */}
      <section className="card mt-5">
        <h2 className="font-display text-lg font-bold text-ink-900 mb-3">全体共有・通知</h2>
        <div className="space-y-5">
          {CHOICE_SETTING_DEFS.map((def) => (
            <form key={def.key} id={def.key} action={saveChoiceSettingAction} className="space-y-2 scroll-mt-20">
              <input type="hidden" name="key" value={def.key} />
              <label className="label" htmlFor={`${def.key}-value`}>
                {def.label}
              </label>
              <div className="flex gap-2">
                <select
                  id={`${def.key}-value`}
                  name="value"
                  defaultValue={choiceSettingOf(appSettings, def.key)}
                  className="input flex-1"
                >
                  {def.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <button type="submit" className="btn-secondary shrink-0 !px-4">保存</button>
              </div>
              <p className="hint">{def.note}</p>
            </form>
          ))}
        </div>
      </section>

      {/* 文章の設定（幹部メニューの「大切にすること」など）。1項目＝1フォーム */}
      {TEXT_SETTING_DEFS.map((def) => (
        <section key={def.key} id={def.key} className="card mt-5 scroll-mt-20">
          <h2 className="font-display text-lg font-bold text-ink-900 mb-1">{def.label}</h2>
          <p className="hint !mt-0 mb-3">{def.note}</p>
          <form action={saveTextSettingAction} className="space-y-3">
            <input type="hidden" name="key" value={def.key} />
            <textarea
              name="value"
              rows={def.rows}
              maxLength={def.maxLength}
              defaultValue={textSettingOf(appSettings, def.key)}
              className="input leading-relaxed"
              aria-label={def.label}
            />
            <button type="submit" className="btn-secondary w-full">この文面で保存</button>
          </form>
        </section>
      ))}

      {/* AIしもん：準備状況の確認（設定そのものは環境変数とファイル配置で行う） */}
      <section className="card mt-5">
        <h2 className="section-title">AIしもん（壁打ち相談AI）</h2>
        <div className="flex flex-wrap gap-2 mb-3">
          {aiShimon.apiKey ? (
            <StatusBadge label="APIキー：設定済み" tone="ok" />
          ) : (
            <StatusBadge label="APIキー：未設定（ANTHROPIC_API_KEY）" tone="pending" />
          )}
          {aiShimon.prompt ? (
            <StatusBadge label={`システムプロンプト：あり（${aiShimon.usingFullPrompt ? "03 フル版" : "01"}）`} tone="ok" />
          ) : (
            <StatusBadge label="システムプロンプト：なし" tone="pending" />
          )}
          {aiShimon.nicknames > 0 ? (
            <StatusBadge label={`呼称表：${aiShimon.nicknames}人ぶん`} tone="ok" />
          ) : (
            <StatusBadge label="呼称表：読み込めていません" tone="pending" />
          )}
          <StatusBadge label={`モデル：${aiShimon.model}`} tone="muted" />
          {aiShimon.owner ? (
            <StatusBadge label={`相談を読める代表：${aiShimon.owner.name}`} tone="ok" />
          ) : (
            <StatusBadge label="相談を読める代表：未設定" tone="pending" />
          )}
        </div>
        {aiShimon.usingFullPrompt && (
          <p className="text-xs text-amber-700 font-bold mb-2">
            ※ AI_SHIMON_PROMPT=full になっています。03_フル版SKILL は 2026-09-10 の語り口見直し（驚く・「じゃん」・突き放し・語尾の入れ替え）が入っておらず、
            関西弁を3語に絞った旧ルールのままです。「マイルドすぎる」を直した内容が戻るので、環境変数を空にして 01 を使ってください。
          </p>
        )}
        <p className="text-xs text-ink-600">
          知識ファイル（02_知識ファイル/01〜17）は{" "}
          <code className="font-bold">ai-shimon/knowledge/</code> に置きます。
          置かれている番号：
          <span className="font-bold text-emerald-700 ml-1">
            {aiShimon.knowledge.present.length > 0 ? aiShimon.knowledge.present.join("・") : "なし"}
          </span>
          {aiShimon.knowledge.missing.length > 0 && (
            <>
              ／ まだ無い番号：
              <span className="font-bold text-amber-700 ml-1">{aiShimon.knowledge.missing.join("・")}</span>
            </>
          )}
        </p>
        <p className="hint">
          ファイルは編集せず差し替えで反映します（反映には再デプロイが必要）。08（スタッフ欲求プロファイル）は要配慮情報のため、
          AIへの入力にしか使わず、画面・ログには一切出しません。モデルは環境変数 AI_SHIMON_MODEL で変更できます。
          しもんはスタッフをフルネームで呼ばないため、ログイン中の氏名は呼称表（07）で呼び名に変換してから渡しています。
          差し替え後に「呼称表」の人数が急に減ったときは、表の書式が変わっていないか確認してください。
        </p>
        <p className="hint">
          相談文と返答は記録され、代表だけが「AIしもん → みんなの相談」で読めます（スタッフの画面には表示していません）。
          代表は他の管理者が自分に付けられないよう、この画面からは変えられません。
          <code className="font-bold">supabase/schema.sql</code> を実行すると「中 至紋」さんのアカウントが代表になります
          （変えるときは同ファイル末尾の手順どおりSQLで設定）。
        </p>
      </section>

      <section className="card mt-5">
        <h2 className="section-title">ロゴ画像の差し替え</h2>
        <p className="text-xs text-ink-500">
          いまは支給ロゴをそのままSVG（アウトライン化済み）にしたものを表示しています。
          差し替えたいときは、ENiは <code className="font-bold">public/logo-eni.png</code>、EREYSは{" "}
          <code className="font-bold">public/logo.png</code>{" "}
          を置くだけで自動的に切り替わります。
          参照先を変えたい場合は <code className="font-bold">src/lib/logo.ts</code> を編集してください。
        </p>
      </section>
    </div>
  );
}
