// AIしもんの返答が終わったあとに、画面で知らせることがあるかを決める。
// 返答が空のまま正常に終わることがある（考えるだけで上限に達した・お断りになった）。
// そのとき何も出さないと「送ったのに返事が来ない」ように見えるため、必ずひとこと出す。

export const REPLY_FAILED = "ごめん、いまうまく返せなかった。もう一回送ってもらえる？";
export const REPLY_REFUSED = "ごめん、この相談にはうまく答えられなかった。言い方を変えて、もう一回送ってもらえる？";
export const REPLY_CUT = "長くなって、途中で切れちゃった。「続けて」と送ってくれたら、続きを話すね。";

/** 画面に出す文。最後まで届いているときは空文字 */
export function replyNotice(answer: string, stopReason: string | null): string {
  if (stopReason === "refusal") return REPLY_REFUSED;
  if (!answer.trim()) return REPLY_FAILED;
  if (stopReason === "max_tokens") return REPLY_CUT;
  return "";
}
