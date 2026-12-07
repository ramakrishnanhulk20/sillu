import { LanguageSwitch } from "@/components/LanguageSwitch";
import { Mark } from "@/components/Mark";
import { T } from "@/components/T";
import data from "@/data/chips.json";
import { SILLU_CIRCUITS } from "@/lib/course.ts";
import { COURSE_PATH, VERIFY_PATH, addressUrl } from "@/lib/site.ts";

const lessons = data.chips.length;
const short = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;

/**
 * The foot of every page outside the lessons and the docs: where to go, where the proof is, and the
 * one address everything else can be found from.
 */
export function Footer() {
  return (
    <footer className="footer">
      <div className="footer-top">
        <div className="footer-about">
          <a href="/" className="brand" aria-label="Sillu, home">
            <Mark />
            Sillu
          </a>
          <T
            as="p"
            en={`A chip school on TapeOut. ${lessons} lessons, ${lessons} chips, each one made and graded on X Layer.`}
            zh={`TapeOut 上的芯片学校。${lessons} 节课，${lessons} 颗芯片，每一颗都在 X Layer 上制造并评分。`}
          />
          <LanguageSwitch />
        </div>

        <nav className="footer-cols" aria-label="Footer">
          <div>
            <h2 className="label">
              <T en="Learn" zh="学习" />
            </h2>
            <a href={COURSE_PATH}>
              <T en="Lessons" zh="课程" />
            </a>
            <a href={VERIFY_PATH}>
              <T en="Verify a chip" zh="验证芯片" />
            </a>
            <a href="/docs/">
              <T en="Docs" zh="文档" />
            </a>
          </div>
          <div>
            <h2 className="label">
              <T en="Proof" zh="证明" />
            </h2>
            <a href="/docs/developers/contracts/">
              <T en="Contracts and addresses" zh="合约与地址" />
            </a>
            <a href="/docs/developers/prove-it/">
              <T en="Prove it yourself" zh="自己验证" />
            </a>
            <a href="/docs/security/overview/">
              <T en="Security" zh="安全" />
            </a>
          </div>
          <div>
            <h2 className="label">
              <T en="Elsewhere" zh="其他" />
            </h2>
            <a href="https://github.com/ramakrishnanhulk20/sillu" target="_blank" rel="noreferrer">
              GitHub
            </a>
            <a href="https://youtu.be/M_eG-13vwa8" target="_blank" rel="noreferrer">
              <T en="Demo video" zh="演示视频" />
            </a>
            <a href="https://x.com/silluchip" target="_blank" rel="noreferrer">
              X
            </a>
            <a href="https://tapeout.net" target="_blank" rel="noreferrer">
              TapeOut
            </a>
          </div>
        </nav>
      </div>

      <p className="footer-word" aria-hidden="true">
        Sillu
      </p>

      <div className="footer-base label">
        <T en="Live on X Layer mainnet" zh="已在 X Layer 主网上线" />
        <a href={addressUrl(SILLU_CIRCUITS)} target="_blank" rel="noreferrer">
          <T en={`Sillu processor · ${short(SILLU_CIRCUITS)}`} zh={`Sillu 处理器 · ${short(SILLU_CIRCUITS)}`} />
        </a>
        <T en="Built on TapeOut" zh="基于 TapeOut 构建" />
      </div>
    </footer>
  );
}
