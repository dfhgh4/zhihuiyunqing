"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

const SUBJECTS = [
  { id: "math", name: "数学" },
  { id: "chinese", name: "语文" },
  { id: "english", name: "英语" },
  { id: "physics", name: "物理" },
  { id: "chemistry", name: "化学" },
  { id: "biology", name: "生物" },
  { id: "history", name: "历史" },
  { id: "geography", name: "地理" },
  { id: "morals", name: "道德与法治" },
  { id: "science", name: "科学" },
];

type Kp = { id: string; name: string };

export default function DiagnosisStartPage() {
  const router = useRouter();
  const [subjectId, setSubjectId] = useState("math");
  const [kps, setKps] = useState<Kp[]>([]);
  const [target1, setTarget1] = useState("");
  const [target2, setTarget2] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadKps = useCallback(async (subject: string) => {
    setLoading(true);
    setError(null);
    setTarget1("");
    setTarget2("");
    try {
      const source = subject === "math" ? "taxonomy" : "imported";
      const data = await api<{ knowledgePoints: Kp[] }>(
        `/api/knowledge-points?subject=${encodeURIComponent(subject)}&source=${source}`,
      );
      setKps(data.knowledgePoints);
    } catch (err) {
      setKps([]);
      setError(err instanceof Error ? err.message : "加载知识点失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKps(subjectId);
  }, [loadKps, subjectId]);

  async function start() {
    if (!target1) {
      setError("请先选择 1 个目标知识点");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const targets = target2 && target2 !== target1 ? [target1, target2] : [target1];
      const session = await api<{ session: { id: string } }>(
        "/api/diagnostic-sessions",
        {
          method: "POST",
          body: JSON.stringify({ subjectId, targetKpIds: targets }),
        },
      );
      router.push(`/diagnosis/session/${session.session.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建诊断失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <header className="study-head">
        <div>
          <h1 className="study-title">单元诊断</h1>
          <p className="study-lede">
            一次锁定 1–2 个目标知识点，最多 12 题；答错时沿已审核的先修关系补测，最多回溯 2 层。
          </p>
        </div>
        <span className="tag">6–12 题 · 可中途退出</span>
      </header>

      <div className="study-grid">
        <section className="panel study-panel" aria-label="创建诊断会话">
          <div className="panel-head">
            <h2 className="panel-title">选择目标</h2>
            <span className="tag">1–2 个知识点</span>
          </div>

          {error && (
            <ErrorState message={error} onRetry={() => loadKps(subjectId)} />
          )}

          <div className="study-fields">
            <label className="field">
              <span className="label">学科</span>
              <select
                className="input"
                value={subjectId}
                onChange={(event) => setSubjectId(event.target.value)}
              >
                {SUBJECTS.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </select>
            </label>

            {loading ? (
              <LoadingState label="正在加载知识点…" lines={3} />
            ) : (
              <>
                <label className="field">
                  <span className="label">目标知识点 1</span>
                  <select
                    className="input"
                    value={target1}
                    onChange={(event) => setTarget1(event.target.value)}
                  >
                    <option value="">请选择</option>
                    {kps.map((kp) => (
                      <option key={kp.id} value={kp.id}>
                        {kp.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="label">目标知识点 2（可选）</span>
                  <select
                    className="input"
                    value={target2}
                    onChange={(event) => setTarget2(event.target.value)}
                  >
                    <option value="">不添加</option>
                    {kps
                      .filter((kp) => kp.id !== target1)
                      .map((kp) => (
                        <option key={kp.id} value={kp.id}>
                          {kp.name}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
          </div>

          <div className="study-note">
            同一学科已有进行中的诊断时，会直接回到上次进度，不重复计分。
          </div>

          <div className="study-actions">
            <button className="btn" onClick={start} disabled={busy || !target1} type="button">
              {busy ? "正在创建…" : "开始诊断"}
            </button>
          </div>
        </section>

        <aside className="study-side">
          <section className="panel study-panel">
            <div className="panel-head">
              <h2 className="panel-title">会发生什么</h2>
            </div>
            <div className="study-steps">
              <div className="study-step">
                <span className="today-step-no">1</span>
                <div className="study-step-main">
                  <strong>作答 6–12 题</strong>
                  <span>先按自己的判断作答，诊断期间不展示解析。</span>
                </div>
              </div>
              <div className="study-step">
                <span className="today-step-no">2</span>
                <div className="study-step-main">
                  <strong>看证据链</strong>
                  <span>目标知识点 + 前置关系；证据不足时先补测。</span>
                </div>
              </div>
              <div className="study-step">
                <span className="today-step-no">3</span>
                <div className="study-step-main">
                  <strong>只补一个缺口</strong>
                  <span>报告给出一个下一步，不堆任务。</span>
                </div>
              </div>
            </div>
          </section>

          <section className="panel study-panel">
            <div className="panel-head">
              <h2 className="panel-title">需要时</h2>
            </div>
            <div className="study-resource-list">
              <Link className="today-resource" href="/path">
                返回学习路径
              </Link>
              <Link className="today-resource" href="/practice">
                去题库练习
              </Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
