// AIしもん：返事が来ない（空のまま終わる）ときに、画面で必ず知らせる
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { REPLY_CUT, REPLY_FAILED, REPLY_REFUSED, replyNotice } from "@/lib/ai-shimon/reply";

const upstream = vi.hoisted(() => ({ texts: [] as string[], stopReason: "end_turn" as string, maxTokens: 0 }));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      stream: (params: { max_tokens: number }) => {
        upstream.maxTokens = params.max_tokens;
        return {
          async *[Symbol.asyncIterator]() {
            // 先に考える（画面には出さない）→ 返答の文字
            yield { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "" } };
            for (const text of upstream.texts) yield { type: "content_block_delta", delta: { type: "text_delta", text } };
          },
          finalMessage: async () => ({ stop_reason: upstream.stopReason }),
        };
      },
    };
  },
}));
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ staffId: "staff-5", name: "小林 蒼", role: "staff", exp: 0 }),
}));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  isAnthropicConfigured: () => true,
}));
vi.mock("@/lib/ai-shimon/prompt", () => ({ isPromptAvailable: () => true, buildSystemBlocks: () => [] }));

/** 相談を1つ送り、画面に届いた文字とエラーを取り出す */
async function ask(texts: string[], stopReason: string): Promise<{ text: string; error: string }> {
  upstream.texts = texts;
  upstream.stopReason = stopReason;
  const { POST } = await import("@/app/api/ai-shimon/chat/route");
  const res = await POST(
    new NextRequest("http://localhost/api/ai-shimon/chat", {
      method: "POST",
      body: JSON.stringify({ messages: [{ role: "user", content: "お客さまに失敗を伝えるのがこわいです" }] }),
    })
  );
  const events = (await res.text())
    .split("\n")
    .filter((l) => l.startsWith("data: {"))
    .map((l) => JSON.parse(l.slice(6)) as { t?: string; error?: string });
  return { text: events.map((e) => e.t ?? "").join(""), error: events.find((e) => e.error)?.error ?? "" };
}

describe("AIしもんの返答", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("最後まで届いたら、知らせは出さない", async () => {
    expect(await ask(["まず、", "正直に話そう。"], "end_turn")).toEqual({ text: "まず、正直に話そう。", error: "" });
  });

  it("考えるだけで上限に達して1文字も返らないとき、黙って終わらずに知らせる", async () => {
    expect(await ask([], "max_tokens")).toEqual({ text: "", error: REPLY_FAILED });
  });

  it("途中で切れたとき・お断りのときも知らせる", async () => {
    expect(await ask(["まず、"], "max_tokens")).toEqual({ text: "まず、", error: REPLY_CUT });
    expect(await ask([], "refusal")).toEqual({ text: "", error: REPLY_REFUSED });
  });

  it("考える分も入る上限にしている", async () => {
    await ask(["はい"], "end_turn");
    expect(upstream.maxTokens).toBeGreaterThanOrEqual(4096);
  });

  it("空白だけの返答も、届いていない扱いにする", () => {
    expect(replyNotice(" \n", "end_turn")).toBe(REPLY_FAILED);
  });
});
