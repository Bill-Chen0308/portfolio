"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { GradeResult } from "@/lib/grading";
import {
  TASK1_QUESTIONS,
  TASK2_QUESTIONS,
  TASK1_INSTRUCTION,
  TASK2_INSTRUCTION,
  type Task1Question,
  type Task2Question,
} from "@/lib/examQuestions";
import {
  ExamRecord,
  ExamTaskResult,
  appendExamRecord,
  loadExamHistory,
  removeExamRecord,
  logActivityToday,
} from "@/lib/storage";
import {
  Timer,
  FileText,
  Play,
  Loader2,
  AlertCircle,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  History,
  Trash2,
  RotateCcw,
  ClipboardList,
  CheckCircle2,
  PauseCircle,
  Flag,
  Shuffle,
} from "lucide-react";

type ExamMode = "full" | "task1" | "task2";
type Stage = "setup" | "exam" | "grading" | "result";

const MINUTES: Record<ExamMode, number> = { full: 60, task1: 20, task2: 40 };

const MODE_INFO: { key: ExamMode; label: string; desc: string; mins: number }[] = [
  { key: "full", label: "完整模擬考", desc: "Task 1 + Task 2，比照真實考試", mins: 60 },
  { key: "task1", label: "只考 Task 1", desc: "圖表／地圖／流程圖描述，150 字以上", mins: 20 },
  { key: "task2", label: "只考 Task 2", desc: "論說文，250 字以上", mins: 40 },
];

const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
const countWords = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const fmtTime = (sec: number) => {
  const m = Math.floor(Math.abs(sec) / 60);
  const s = Math.abs(sec) % 60;
  return `${sec < 0 ? "-" : ""}${m}:${String(s).padStart(2, "0")}`;
};

const bandColor = (b: number) =>
  b >= 7
    ? "text-emerald-700 bg-emerald-50 border-emerald-200"
    : b >= 6
      ? "text-amber-700 bg-amber-50 border-amber-200"
      : "text-red-700 bg-red-50 border-red-200";

/** IELTS 寫作總分：Task 1 占 1/3、Task 2 占 2/3，四捨五入到最近的 0.5 */
function weightedBand(t1: number | null, t2: number | null): number | null {
  if (t1 != null && t2 != null) return Math.round(((t1 + t2 * 2) / 3) * 2) / 2;
  return t1 ?? t2 ?? null;
}

export default function MockExam() {
  const [stage, setStage] = useState<Stage>("setup");
  const [mode, setMode] = useState<ExamMode>("full");
  const [q1, setQ1] = useState<Task1Question | null>(null);
  const [q2, setQ2] = useState<Task2Question | null>(null);
  const [a1, setA1] = useState("");
  const [a2, setA2] = useState("");
  const [part, setPart] = useState<1 | 2>(1);
  const [remain, setRemain] = useState(0);
  const [paused, setPaused] = useState(false);
  const [gradingMsg, setGradingMsg] = useState("");
  const [current, setCurrent] = useState<ExamRecord | null>(null);
  const [history, setHistory] = useState<ExamRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [openTask, setOpenTask] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);
  const startedAt = useRef<number>(0);

  useEffect(() => setHistory(loadExamHistory()), []);

  // 倒數計時：時間到不強制交卷，改為顯示超時，讓使用者自行決定
  useEffect(() => {
    if (stage !== "exam" || paused) return;
    const t = setInterval(() => setRemain((r) => r - 1), 1000);
    return () => clearInterval(t);
  }, [stage, paused]);

  const needTask1 = mode === "full" || mode === "task1";
  const needTask2 = mode === "full" || mode === "task2";

  const drawQuestions = (m: ExamMode) => {
    setQ1(m === "task2" ? null : pick(TASK1_QUESTIONS));
    setQ2(m === "task1" ? null : pick(TASK2_QUESTIONS));
  };

  const handleStart = () => {
    drawQuestions(mode);
    setA1("");
    setA2("");
    setPart(mode === "task2" ? 2 : 1);
    setRemain(MINUTES[mode] * 60);
    setPaused(false);
    setError(null);
    startedAt.current = Date.now();
    setStage("exam");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const gradeOne = async (
    taskType: "task1" | "task2",
    question: string,
    data: string | undefined,
    answer: string,
    questionId: string
  ): Promise<ExamTaskResult> => {
    const base: ExamTaskResult = {
      taskType,
      questionId,
      question,
      data,
      answer,
      wordCount: countWords(answer),
      result: null,
    };
    if (!answer.trim()) return { ...base, error: "未作答" };
    try {
      const res = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskType,
          // Task 1 把文字化數據一併送出，批改時才能判斷有沒有抓到重點
          question: data ? `${question}\n\n${data}` : question,
          text: answer,
        }),
      });
      const json = await res.json();
      if (!res.ok) return { ...base, error: json.error || `伺服器回應 ${res.status}` };
      return { ...base, result: json.result as GradeResult };
    } catch (e) {
      return { ...base, error: e instanceof Error ? e.message : "批改失敗" };
    }
  };

  const handleSubmit = async () => {
    if (stage === "grading") return;
    const elapsedSec = Math.round((Date.now() - startedAt.current) / 1000);
    setStage("grading");
    setError(null);

    const tasks: ExamTaskResult[] = [];
    if (needTask1 && q1) {
      setGradingMsg("正在批改 Task 1…");
      tasks.push(await gradeOne("task1", q1.prompt, q1.data, a1, q1.id));
    }
    if (needTask2 && q2) {
      setGradingMsg("正在批改 Task 2…");
      tasks.push(await gradeOne("task2", q2.question, undefined, a2, q2.id));
    }

    const b1 = tasks.find((t) => t.taskType === "task1")?.result?.overallBand ?? null;
    const b2 = tasks.find((t) => t.taskType === "task2")?.result?.overallBand ?? null;
    const record = appendExamRecord({
      date: new Date().toISOString(),
      mode,
      elapsedSec,
      tasks,
      overallBand: weightedBand(b1, b2),
    });
    logActivityToday();
    setHistory(loadExamHistory());
    setCurrent(record);
    setOpenTask(0);
    if (tasks.every((t) => !t.result)) {
      setError(tasks[0]?.error || "兩篇都批改失敗，作答內容已保留在紀錄中。");
    }
    setStage("result");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleDelete = (id: string) => {
    removeExamRecord(id);
    setHistory(loadExamHistory());
    if (current?.id === id) setCurrent(null);
  };

  const w1 = useMemo(() => countWords(a1), [a1]);
  const w2 = useMemo(() => countWords(a2), [a2]);

  /* ---------- 作答中 ---------- */
  if (stage === "exam") {
    const showingTask1 = part === 1 && needTask1;
    const words = showingTask1 ? w1 : w2;
    const minWords = showingTask1 ? 150 : 250;
    const overtime = remain < 0;

    return (
      <div className="space-y-4 animate-pop-in">
        {/* 計時列 */}
        <div
          className={`sticky top-[78px] z-[9] rounded-2xl px-5 py-3 shadow-md flex flex-wrap items-center justify-between gap-3 ${
            overtime
              ? "bg-red-600 text-white"
              : remain <= 300
                ? "bg-amber-500 text-white"
                : "bg-gradient-to-r from-emerald-600 to-teal-700 text-white"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Timer className="w-5 h-5" />
            <span className="text-2xl font-black tabular-nums tracking-tight">{fmtTime(remain)}</span>
            <span className="text-xs font-semibold opacity-90">
              {overtime ? "已超時" : `／ ${MINUTES[mode]} 分鐘`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-sm font-bold ${words >= minWords ? "" : "opacity-75"}`}>
              {words} 字{words >= minWords ? " ✓" : `／至少 ${minWords}`}
            </span>
            <button
              onClick={() => setPaused((p) => !p)}
              className="flex items-center gap-1 px-3 py-1.5 bg-white/20 hover:bg-white/30 rounded-lg text-xs font-bold transition cursor-pointer"
            >
              <PauseCircle className="w-3.5 h-3.5" />
              {paused ? "繼續" : "暫停"}
            </button>
          </div>
        </div>

        {/* 分頁（完整模擬考才顯示） */}
        {mode === "full" && (
          <div className="flex bg-slate-100 p-1 rounded-xl w-fit">
            {([1, 2] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPart(p)}
                className={`px-4 py-2 rounded-lg text-sm font-bold transition cursor-pointer ${
                  part === p ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500 hover:text-emerald-700"
                }`}
              >
                Task {p}
                <span className="ml-1.5 text-xs font-normal">
                  （{p === 1 ? w1 : w2} 字）
                </span>
              </button>
            ))}
          </div>
        )}

        {/* 題目卡 */}
        <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-white bg-emerald-600 px-2.5 py-1 rounded-full">
              WRITING TASK {showingTask1 ? 1 : 2}
            </span>
            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2.5 py-1 rounded-full">
              {showingTask1 ? q1?.type : q2?.type}
            </span>
            <span className="text-[11px] text-slate-400">
              建議 {showingTask1 ? 20 : 40} 分鐘
            </span>
          </div>
          <p className="text-[11.5px] text-slate-500 leading-relaxed border-l-2 border-slate-200 pl-3">
            {showingTask1 ? TASK1_INSTRUCTION : TASK2_INSTRUCTION}
          </p>
          <p className="text-[16px] font-medium text-slate-800 leading-relaxed">
            {showingTask1 ? q1?.prompt : q2?.question}
          </p>
          {showingTask1 && q1?.data && (
            <pre className="text-[12.5px] text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-4 overflow-x-auto whitespace-pre font-mono leading-relaxed">
              {q1.data}
            </pre>
          )}
        </div>

        {/* 作答區 */}
        <textarea
          value={showingTask1 ? a1 : a2}
          onChange={(e) => (showingTask1 ? setA1(e.target.value) : setA2(e.target.value))}
          rows={16}
          placeholder={`在這裡寫下你的 Task ${showingTask1 ? 1 : 2} 作文（英文）...`}
          className="w-full px-4 py-3 border border-slate-200 rounded-2xl text-[15px] font-serif leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
        />

        <div className="flex flex-col sm:flex-row gap-3">
          {mode === "full" && part === 1 && (
            <button
              onClick={() => {
                setPart(2);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="flex-1 py-3 bg-white border-2 border-emerald-200 hover:border-emerald-400 text-emerald-700 font-bold rounded-xl transition cursor-pointer flex items-center justify-center gap-2"
            >
              前往 Task 2
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
          <button
            onClick={handleSubmit}
            disabled={w1 + w2 === 0}
            className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-extrabold rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-2"
          >
            <Flag className="w-5 h-5" />
            交卷並批改
          </button>
        </div>
        <p className="text-center text-[11px] text-slate-400">
          時間到不會自動交卷，但超時會以紅色提醒；正式考試請務必在時限內完成。
        </p>
      </div>
    );
  }

  /* ---------- 批改中 ---------- */
  if (stage === "grading") {
    return (
      <div className="bg-white rounded-2xl border border-emerald-100 p-10 shadow-sm text-center space-y-3 animate-pop-in">
        <Loader2 className="w-10 h-10 animate-spin text-emerald-600 mx-auto" />
        <p className="font-bold text-emerald-900">{gradingMsg}</p>
        <p className="text-sm text-slate-500">
          {mode === "full" ? "兩篇作文依序批改，約需 1–3 分鐘" : "約需 30–90 秒"}，請勿離開此頁。
        </p>
      </div>
    );
  }

  /* ---------- 成績單 ---------- */
  if (stage === "result" && current) {
    const r = current;
    const labelOf = (t: ExamTaskResult) => (t.taskType === "task1" ? "Task 1" : "Task 2");

    return (
      <div className="space-y-5 animate-pop-in">
        <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-6 text-white shadow-md">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-emerald-100 text-xs font-semibold tracking-wide">
                {r.mode === "full" ? "完整寫作模擬考" : r.mode === "task1" ? "Task 1 模擬考" : "Task 2 模擬考"}
                ・作答 {Math.floor(r.elapsedSec / 60)} 分 {r.elapsedSec % 60} 秒
              </p>
              <p className="text-5xl font-black tracking-tight mt-1">
                {r.overallBand != null ? r.overallBand.toFixed(1) : "—"}
                <span className="text-lg font-semibold text-emerald-200 ml-2">/ 9.0</span>
              </p>
              <p className="text-emerald-50 text-sm mt-1 font-medium">
                {r.overallBand == null
                  ? "未能取得分數"
                  : r.mode === "full"
                    ? "寫作總分（Task 1 占 1/3、Task 2 占 2/3）"
                    : "該項分數"}
              </p>
            </div>
            <button
              onClick={() => {
                setCurrent(null);
                setStage("setup");
              }}
              className="px-4 py-2 bg-white/15 hover:bg-white/25 rounded-xl text-sm font-bold transition cursor-pointer"
            >
              再考一次
            </button>
          </div>
          {r.tasks.length > 1 && (
            <div className="grid grid-cols-2 gap-2.5 mt-5">
              {r.tasks.map((t, i) => (
                <div key={i} className="bg-white/12 backdrop-blur rounded-xl px-3 py-2.5">
                  <p className="text-[10px] font-bold text-emerald-100 uppercase tracking-wider">{labelOf(t)}</p>
                  <p className="text-2xl font-black">
                    {t.result ? t.result.overallBand.toFixed(1) : "—"}
                  </p>
                  <p className="text-[10px] text-emerald-100/80">{t.wordCount} words</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {error && (
          <div className="flex items-start gap-2 px-4 py-3 rounded-xl text-sm font-medium border bg-red-50 border-red-200 text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* 各篇詳解 */}
        {r.tasks.map((t, i) => (
          <div key={i} className="bg-white rounded-2xl border border-emerald-100 shadow-sm overflow-hidden">
            <button
              onClick={() => setOpenTask(openTask === i ? null : i)}
              className="w-full flex items-center justify-between px-5 py-4 text-left cursor-pointer hover:bg-emerald-50/50 transition gap-3"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="text-xs font-bold text-white bg-emerald-600 px-2.5 py-1 rounded-full shrink-0">
                  {labelOf(t)}
                </span>
                <span className="font-semibold text-slate-700 text-sm truncate">{t.question}</span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                {t.result && (
                  <span className={`text-sm font-black px-2.5 py-0.5 rounded-full border ${bandColor(t.result.overallBand)}`}>
                    {t.result.overallBand.toFixed(1)}
                  </span>
                )}
                {openTask === i ? (
                  <ChevronUp className="w-4 h-4 text-emerald-600" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-emerald-600" />
                )}
              </span>
            </button>

            {openTask === i && (
              <div className="px-5 pb-5 border-t border-emerald-50 pt-4 space-y-4">
                {t.error && !t.result && (
                  <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                    批改失敗：{t.error}
                  </p>
                )}

                {t.result && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {(
                        [
                          ["taskResponse", t.taskType === "task1" ? "TA" : "TR"],
                          ["coherence", "CC"],
                          ["lexical", "LR"],
                          ["grammar", "GRA"],
                        ] as const
                      ).map(([key, short]) => (
                        <div key={key} className="bg-emerald-50/60 border border-emerald-100 rounded-xl px-3 py-2">
                          <p className="text-[10px] font-bold text-emerald-700">{short}</p>
                          <p className="text-xl font-black text-emerald-950">
                            {t.result!.criteria[key].band.toFixed(1)}
                          </p>
                        </div>
                      ))}
                    </div>

                    {t.result.encouragement && (
                      <p className="text-sm font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                        {t.result.encouragement}
                      </p>
                    )}

                    <div>
                      <h4 className="font-bold text-emerald-900 text-sm mb-1">考官總評</h4>
                      <p className="text-[14px] text-slate-700 leading-relaxed">{t.result.summary}</p>
                    </div>

                    {t.result.improvements.length > 0 && (
                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                        <h4 className="font-bold text-amber-800 text-sm mb-1.5">優先改進</h4>
                        <ol className="space-y-1 text-[13.5px] text-amber-900 list-decimal list-inside">
                          {t.result.improvements.map((s, j) => (
                            <li key={j}>{s}</li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {t.result.corrections.length > 0 && (
                      <div>
                        <h4 className="font-bold text-emerald-900 text-sm mb-1.5">
                          修正（{t.result.corrections.length} 處）
                        </h4>
                        <ul className="space-y-1.5">
                          {t.result.corrections.slice(0, 12).map((c, j) => (
                            <li key={j} className="text-sm font-serif">
                              <del className="text-red-400">{c.original}</del>
                              <span className="mx-1.5 text-slate-400">→</span>
                              <span className="text-red-700 font-bold">{c.corrected}</span>
                              <span className="ml-2 text-xs text-slate-500 font-sans">{c.explanation}</span>
                            </li>
                          ))}
                        </ul>
                        {t.result.corrections.length > 12 && (
                          <p className="text-xs text-slate-400 mt-1">
                            （僅顯示前 12 處，完整批改稿請使用「作文批改」功能）
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}

                <details className="group">
                  <summary className="cursor-pointer text-sm font-bold text-emerald-700 hover:underline">
                    我的作答（{t.wordCount} 字）
                  </summary>
                  <p className="mt-2 text-[14.5px] font-serif leading-relaxed whitespace-pre-wrap text-slate-700 bg-[#fffdf7] border border-amber-100 rounded-xl px-4 py-3">
                    {t.answer || "（未作答）"}
                  </p>
                </details>
              </div>
            )}
          </div>
        ))}

        <button
          onClick={() => {
            setCurrent(null);
            setStage("setup");
          }}
          className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition cursor-pointer flex items-center justify-center gap-2"
        >
          <RotateCcw className="w-4 h-4" />
          回模擬考首頁
        </button>
      </div>
    );
  }

  /* ---------- 設定頁 ---------- */
  return (
    <div className="space-y-6 animate-pop-in">
      <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-6 text-white shadow-md">
        <div className="flex items-center gap-2.5">
          <ClipboardList className="w-6 h-6 text-amber-300" />
          <h2 className="text-xl font-extrabold tracking-wide">寫作模擬考</h2>
        </div>
        <p className="text-emerald-50/90 text-sm mt-1.5">
          比照真實考試：計時作答、隨機抽題，交卷後由 AI 考官以 Band 7.0 標準批改並計算寫作總分。
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 px-4 py-3 rounded-xl text-sm font-medium border bg-red-50 border-red-200 text-red-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div>
        <h3 className="text-sm font-bold text-emerald-900 mb-2.5">選擇考試範圍</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {MODE_INFO.map((m) => (
            <button
              key={m.key}
              onClick={() => setMode(m.key)}
              className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${
                mode === m.key
                  ? "border-emerald-500 bg-emerald-50 shadow-sm"
                  : "border-slate-200 bg-white hover:border-emerald-300"
              }`}
            >
              <div className={`font-bold flex items-center justify-between ${mode === m.key ? "text-emerald-700" : "text-slate-700"}`}>
                {m.label}
                <span className="text-xs font-semibold bg-white border border-slate-200 rounded-full px-2 py-0.5 text-slate-500">
                  {m.mins} 分
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1.5">{m.desc}</p>
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm space-y-2.5">
        <h3 className="font-bold text-emerald-900 text-sm flex items-center gap-2">
          <FileText className="w-4 h-4" />
          考試說明
        </h3>
        <ul className="text-[13.5px] text-slate-600 space-y-1.5 list-disc list-inside leading-relaxed">
          <li>題目於開始時隨機抽出：Task 1 共 {TASK1_QUESTIONS.length} 題、Task 2 共 {TASK2_QUESTIONS.length} 題。</li>
          <li>Task 1 的圖表數據以文字表格呈現，不需另外看圖即可作答。</li>
          <li>計時器會倒數，時間到<strong>不會</strong>自動交卷，但會變紅色提醒；中途可暫停。</li>
          <li>交卷後兩篇分別批改，總分依官方權重計算（Task 2 權重為 Task 1 的兩倍）。</li>
          <li>需要已設定 Anthropic API 金鑰才能批改；作答內容無論批改成功與否都會保留在紀錄中。</li>
        </ul>
      </div>

      <button
        onClick={handleStart}
        className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-lg rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-2"
      >
        <Play className="w-5 h-5" />
        開始模擬考（{MINUTES[mode]} 分鐘）
      </button>

      {/* 歷史成績 */}
      {history.length > 0 && (
        <div className="bg-white rounded-2xl border border-emerald-100 shadow-sm overflow-hidden">
          <button
            onClick={() => setShowHistory((s) => !s)}
            className="w-full flex items-center justify-between px-5 py-4 text-left cursor-pointer hover:bg-emerald-50/50 transition"
          >
            <span className="font-bold text-emerald-900 text-sm flex items-center gap-2">
              <History className="w-4 h-4" />
              模擬考紀錄（{history.length}）
            </span>
            {showHistory ? (
              <ChevronUp className="w-4 h-4 text-emerald-600" />
            ) : (
              <ChevronDown className="w-4 h-4 text-emerald-600" />
            )}
          </button>
          {showHistory && (
            <ul className="divide-y divide-slate-100 border-t border-emerald-50">
              {history.map((h) => (
                <li key={h.id} className="flex items-center gap-3 px-5 py-3">
                  <span
                    className={`text-sm font-black px-2.5 py-1 rounded-lg border ${
                      h.overallBand != null ? bandColor(h.overallBand) : "text-slate-400 bg-slate-50 border-slate-200"
                    }`}
                  >
                    {h.overallBand != null ? h.overallBand.toFixed(1) : "—"}
                  </span>
                  <button
                    onClick={() => {
                      setCurrent(h);
                      setOpenTask(0);
                      setStage("result");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="flex-1 min-w-0 text-left cursor-pointer group"
                  >
                    <p className="text-sm font-semibold text-slate-700 group-hover:text-emerald-700">
                      {h.mode === "full" ? "完整模擬考" : h.mode === "task1" ? "Task 1" : "Task 2"}
                      <span className="ml-2 text-xs font-normal text-slate-400">
                        {h.tasks.map((t) => `${t.wordCount} 字`).join("・")}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {new Date(h.date).toLocaleString("zh-TW", {
                        year: "numeric",
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      ・作答 {Math.floor(h.elapsedSec / 60)} 分
                    </p>
                  </button>
                  <button
                    onClick={() => handleDelete(h.id)}
                    className="p-2 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition cursor-pointer"
                    title="刪除"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
