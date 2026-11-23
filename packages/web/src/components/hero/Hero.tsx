import { LanguageSwitch } from "@/components/LanguageSwitch";
import { T } from "@/components/T";
import { Die } from "./Die";
import { HeroStage } from "./HeroStage";
import { LiveChips } from "./LiveChips";

function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="4.75" y="4.75" width="10.5" height="10.5" rx="1.5" stroke="#d9822b" strokeWidth="1.5" />
      <path d="M10 1v3M10 16v3M1 10h3M16 10h3" stroke="#d9822b" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function Hero() {
  return (
    <HeroStage>
      <header className="hero-nav">
        <a href="/" className="brand" aria-label="Sillu, home">
          <Mark />
          Sillu
        </a>
        <nav className="hero-nav-links label" aria-label="Main">
          <a className="navlink" href="/lessons/">
            <T en="Lessons" zh="课程" />
          </a>
          <a className="navlink" href="/verify/">
            <T en="Verify a chip" zh="验证芯片" />
          </a>
          <a className="navlink" href="/docs/">
            <T en="Docs" zh="文档" />
          </a>
        </nav>
        <div className="hero-nav-end">
          <LanguageSwitch />
          <a className="button button-small" href="/lessons/">
            <span className="max-sm:hidden">
              <T en="Build your first chip" zh="做出你的第一颗芯片" />
            </span>
            <span className="sm:hidden">
              <T en="Start" zh="开始" />
            </span>
          </a>
        </div>
      </header>

      <Die />
      <div className="hero-scrim" />

      <div className="hero-copy">
        <T as="p" className="label hero-eyebrow" en="A chip school on TapeOut" zh="TapeOut 上的芯片学校" />
        <div className="hero-tamil">
          <span className="hero-tamil-word" lang="ta">
            சில்லு
          </span>
          <T className="hero-tamil-caption" en="Tamil for chip" zh="泰米尔语，意为“芯片”" />
        </div>
        <h1 className="hero-title">Sillu</h1>
        <T
          as="p"
          className="hero-sentence"
          en={
            <>
              Learn to design <em>real chips</em>, from one gate to a working computer. Each lesson ends with a chip you made, live on X Layer.
            </>
          }
          zh={
            <>
              从一个逻辑门到一台能运行的计算机，学会设计<em>真正的芯片</em>。每节课的结尾，都是一颗你亲手做出、运行在 X Layer 上的芯片。
            </>
          }
        />
        <div className="hero-actions">
          <a className="button button-large" href="/lessons/">
            <T en="Build your first chip" zh="做出你的第一颗芯片" />
          </a>
          <T as="p" className="hero-note" en="Lesson 1 starts in your browser. No wallet needed." zh="第一课在浏览器里开始，不需要钱包。" />
        </div>
      </div>

      <ul className="hero-credits">
        <li>
          <T en="16 lessons" zh="16 节课" />
        </li>
        <li className="wide-only">
          <T en="One gate to a 4-bit computer" zh="从一个门到 4 位计算机" />
        </li>
        <li className="wide-only">
          <T en="Graded on chain" zh="链上判分" />
        </li>
        <li>
          <T en="X Layer mainnet" zh="X Layer 主网" />
        </li>
        <li>
          <LiveChips />
        </li>
      </ul>
    </HeroStage>
  );
}
