import type { Words } from "./lesson-text.ts";
import type { ProblemCode } from "./tapeout.ts";

/** What the page says for each thing that can stop a tape-out, and what the learner can do about it. */
export const PROBLEM_TEXT: Record<ProblemCode, Words> = {
  rejected: { en: "You closed the wallet prompt, so nothing was sent. Press the button to try again.", zh: "你关闭了钱包的确认窗口，所以什么都没有发出。再点一次按钮即可重试。" },
  "wrong-network": { en: "Your wallet is on another network. Switch it to X Layer and try again.", zh: "你的钱包连在别的网络上。请切换到 X Layer 再试一次。" },
  "low-balance": { en: "Your wallet does not hold enough OKB for this lesson and its gas. Nothing was sent.", zh: "你的钱包里的 OKB 不够支付这节课的价格和燃料费。什么都没有发出。" },
  paused: { en: "Sillu's fab is paused right now. Nothing was sent. Try again later.", zh: "Sillu 的晶圆厂目前暂停中。什么都没有发出，请稍后再试。" },
  "not-for-sale": { en: "This lesson cannot be taped out this way right now. Nothing was sent.", zh: "这节课目前不能用这种方式流片。什么都没有发出。" },
  "price-changed": { en: "The lesson's price changed while you were working. Reload the page and try again.", zh: "在你操作的时候，这节课的价格变了。请刷新页面再试一次。" },
  retired: { en: "This lesson has been replaced by a newer one. Reload the page to see the course as it is now.", zh: "这节课已经被新的一课取代了。请刷新页面查看最新的课程。" },
  "does-not-fit": { en: "The chain refuses this design: it is larger than the lesson allows. Nothing was sent.", zh: "链拒绝了这个设计：它超出了这节课允许的大小。什么都没有发出。" },
  "needs-lesson": { en: "You need to pass the lesson before this one first. Nothing was sent.", zh: "你需要先通过前一节课。什么都没有发出。" },
  "reuse-not-yours": { en: "A chip reused inside this design is not one you passed yourself. Reuse only your own passed chips.", zh: "这个设计里复用的某个芯片不是你自己通过的芯片。只能复用你自己通过的芯片。" },
  "already-passed": { en: "You have already passed this lesson, so a free try is not needed.", zh: "你已经通过了这节课，不需要再用免费机会了。" },
  "no-tries": { en: "You have no free tries left on this lesson. You can still tape it out by paying the lesson's price.", zh: "这节课的免费机会已经用完了。你仍然可以付这节课的价格来流片。" },
  "daily-cap": { en: "Today's free chips have all been given out. Try again tomorrow, or pay the lesson's price.", zh: "今天的免费芯片已经发完了。请明天再试，或者付这节课的价格。" },
  "free-closed": { en: "Free tape-outs are not open yet. You can still tape it out by paying the lesson's price.", zh: "免费流片还没有开放。你仍然可以付这节课的价格来流片。" },
  "not-stocked": { en: "Sillu's fab is out of supplies right now, which is our fault and not your design's. Nothing was sent. Try again later.", zh: "Sillu 的晶圆厂暂时缺少材料，这是我们的问题，不是你的设计的问题。什么都没有发出，请稍后再试。" },
  "sign-in": { en: "Your sign-in has run out. Sign in again and press the button once more.", zh: "你的登录已经过期。请重新登录，然后再点一次按钮。" },
  "wallet-not-linked": { en: "The wallet that signed is not the one tied to your sign-in. Sign out, sign in again and try once more.", zh: "签名的钱包不是与你的登录绑定的那个钱包。请退出后重新登录，再试一次。" },
  expired: { en: "That took too long and the signed design ran out. Press the button to sign a fresh one.", zh: "等待时间太长，签过名的设计已经过期。请再点一次按钮重新签名。" },
  repeat: { en: "An earlier try of yours was already sent, so this one was not needed. Check the result below.", zh: "你之前的一次尝试已经发出去了，所以这一次不需要。请看下面的结果。" },
  "slow-down": { en: "Too many tries in a short time. Wait a minute and try again.", zh: "短时间内尝试的次数太多了。请等一分钟再试。" },
  unavailable: { en: "Sillu could not reach X Layer just now. Nothing was sent. Try again in a moment.", zh: "Sillu 刚才连不上 X Layer。什么都没有发出，请稍后再试。" },
  "not-mined": { en: "Your transaction was sent but X Layer has not confirmed it yet. Do not send it again: reload the page in a minute to see the result.", zh: "你的交易已经发出，但 X Layer 还没有确认。请不要重复发送：一分钟后刷新页面查看结果。" },
  unknown: { en: "Something unexpected stopped this. Nothing more was sent. Try again, and tell us if it keeps happening.", zh: "出现了意料之外的问题。没有再发出任何东西。请再试一次，如果一直这样请告诉我们。" },
};
