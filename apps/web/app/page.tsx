import Link from "next/link";

import { Icon } from "@/components/icons";

export default function HomePage() {
  return (
    <div>
      <section className="home-hero">
        <div>
          <h1 className="hero-title">
            错题不是终点，
            <br />
            是缺口的入口。
          </h1>
          <p className="hero-lede">
            七年级上册数学。先判分，再沿先修链找到真正卡住的那一步；证据不足时，先补测，不猜根因。
          </p>
          <div className="hero-actions">
            <Link className="btn" href="/path">
              开始诊断
              <Icon name="arrow-right" size={16} />
            </Link>
            <Link className="btn btn-ghost" href="/onboarding">
              做 5 道校准题
            </Link>
          </div>
          <div className="hero-foot">
            <div className="hero-fact">
              <strong>102</strong>
              <span>七上先修边</span>
            </div>
            <div className="hero-fact">
              <strong>18</strong>
              <span>跨年级先修</span>
            </div>
            <div className="hero-fact">
              <strong>12</strong>
              <span>带图题暂不召回</span>
            </div>
          </div>
        </div>

        <aside className="hero-slip" aria-label="诊断批注示例">
          <div className="slip-head">
            <span>诊断示例 / 2026.11.17</span>
            <span>七上 · 有理数</span>
          </div>
          <div className="slip-body">
            <p className="slip-question">计算：(-3) + 5 = ____</p>
            <div className="slip-answer-row">
              <span className="slip-answer">
                <span className="wrong-answer">8</span>
              </span>
              <span className="tag tag-red">作答错误</span>
            </div>
            <p className="slip-note">
              不是把绝对值相加。异号两数相加，取绝对值较大的符号，再用较大绝对值减较小绝对值。
            </p>
          </div>
          <div className="slip-thread">
            <div className="slip-node">
              <span className="slip-dot" />
              <div>
                <div className="slip-node-name">有理数的加法法则</div>
                <div className="slip-node-meta">目标知识点 · 当前错题</div>
              </div>
            </div>
            <div className="slip-node is-gap">
              <span className="slip-dot" />
              <div>
                <div className="slip-node-name">绝对值的概念</div>
                <div className="slip-node-meta">掌握度未知 · 建议补测</div>
              </div>
            </div>
            <div className="slip-node">
              <span className="slip-dot" />
              <div>
                <div className="slip-node-name">正数与负数的概念</div>
                <div className="slip-node-meta">已掌握 · 可作为证据</div>
              </div>
            </div>
          </div>
          <span className="slip-stamp">证据不足 → 先补测</span>
        </aside>
      </section>

      <section className="mechanism" aria-label="诊断机制">
        <h2 className="sr-only">诊断机制</h2>
        <div className="mechanism-step">
          <span className="step-index">01</span>
          <div>
            <h3>先判分，不凭感觉</h3>
            <p>客观题确定性判分，答对就是答对；未判分的记录不进入掌握度。</p>
          </div>
        </div>
        <div className="mechanism-step">
          <span className="step-index">02</span>
          <div>
            <h3>沿先修链找缺口</h3>
            <p>从目标知识点向上最多 5 层，按 hard / soft 边排序候选根因。</p>
          </div>
        </div>
        <div className="mechanism-step">
          <span className="step-index">03</span>
          <div>
            <h3>补测后才下结论</h3>
            <p>证据不足返回“无法判断”，不强行给根因，也不虚构置信度。</p>
          </div>
        </div>
      </section>

      <section>
        <h2>题库基线</h2>
        <p className="page-lede">
          当前导入七上数学真实数据；先修链可以穿透到小学知识点，所以补的是“缺的那一步”，不是重复刷题。
        </p>
        <div className="baseline">
          <div className="baseline-item">
            <div className="baseline-value">61</div>
            <div className="baseline-label">七年级上册知识点</div>
          </div>
          <div className="baseline-item">
            <div className="baseline-value">266</div>
            <div className="baseline-label">可自动判分题（上游 268，排除 2 道自评题）</div>
          </div>
          <div className="baseline-item">
            <div className="baseline-value">1,459</div>
            <div className="baseline-label">全学段先修边；七上相关 102 条</div>
          </div>
        </div>
        <p className="hint hint-spaced">
          题库来源：cn-math-taxonomy，commit 402572c；当前为个人自用版，数据按工作区隔离。
        </p>
      </section>
    </div>
  );
}
