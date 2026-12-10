"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Icon } from "./icons";
import { api } from "@/lib/client-api";
import { GRADE_OPTIONS, GRADE_STAGES } from "@/lib/grades";

export function GradeOnboardingDialog({
  open,
  onSaved,
  onSkip,
}: {
  open: boolean;
  onSaved: (gradeLevel: number) => void;
  onSkip: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setSelected(null);
      setError(null);
      setBusy(false);
      dialog.showModal();
      // 聚焦弹窗本身，避免原生聚焦把第一个年级显示成“已选中”。
      dialog.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (!busy) onSkip();
    };
    dialog.addEventListener("cancel", handleCancel);
    return () => dialog.removeEventListener("cancel", handleCancel);
  }, [busy, onSkip]);

  async function save() {
    if (selected === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/me/profile", {
        method: "PATCH",
        body: JSON.stringify({ gradeLevel: selected }),
      });
      onSaved(selected);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="grade-dialog"
      ref={dialogRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={`${titleId}-desc`}
    >
      <div className="grade-dialog-head">
        <span className="title-icon" aria-hidden="true">
          <Icon name="cap" size={18} />
        </span>
        <div>
          <h2 className="grade-dialog-title" id={titleId}>
            先选一下你的年级
          </h2>
          <p className="grade-dialog-lede" id={`${titleId}-desc`}>
            我们会据此匹配对应的教材、题库和练习内容。之后可以随时在「账号与设置」里修改。
          </p>
        </div>
      </div>

      <fieldset className="grade-fieldset">
        <legend className="sr-only">选择学习年级</legend>
        {GRADE_STAGES.map((stage) => (
          <div className="grade-stage" key={stage}>
            <span className="grade-stage-label">{stage}</span>
            <div className="grade-options">
              {GRADE_OPTIONS.filter((option) => option.stage === stage).map(
                (option) => {
                  const active = selected === option.level;
                  return (
                    <label
                      className={`grade-option${active ? " is-selected" : ""}`}
                      key={option.level}
                    >
                      <input
                        className="sr-only"
                        type="radio"
                        name="grade-level"
                        value={option.level}
                        checked={active}
                        onChange={() => setSelected(option.level)}
                      />
                      <span>{option.label}</span>
                    </label>
                  );
                },
              )}
            </div>
          </div>
        ))}
      </fieldset>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="grade-dialog-actions">
        <button
          className="btn"
          type="button"
          disabled={selected === null || busy}
          onClick={() => void save()}
        >
          {busy ? "保存中…" : "保存并开始学习"}
        </button>
        <button
          className="btn btn-ghost"
          type="button"
          disabled={busy}
          onClick={onSkip}
        >
          暂时跳过
        </button>
      </div>
    </dialog>
  );
}
