"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { GradeResult, Correction } from "@/lib/grading";
import { CORRECTION_TYPE_LABEL } from "@/lib/grading";
import {
  EssayRecord,
  appendEssayRecord,
  loadEssayHistory,
  removeEssayRecord,
  logActivityToday,
  addCustomWord,
  loadCustomWords,
} from "@/lib/storage";
import {
  Camera,
  FileText,
  Upload,
  Loader2,
  AlertCircle,
  PenTool,
  Sparkles,
  ChevronDown,
  ChevronUp,
  History,
  Trash2,
  X,
  CheckCircle2,
  TrendingUp,
  BookPlus,
  Check,
  PartyPopper,
  ImagePlus,
} from "lucide-react";

type InputMode = "photo" | "text";
type TaskType = "task1" | "task2";

interface ImagePayload {
  data: string;
  mediaType: string;
  previewUrl: string;
}

/** 將照片縮到長邊 ≤ 1600px 並轉成 JPEG：避免超過 API 的 5MB 圖片限制，也加快上傳 */
async function compressImage(file: File): Promise<ImagePayload> {
  const bitmap = await createImageBitmap(file);
  const MAX = 1600;
  const scale = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return { data: dataUrl.split(",")[1], mediaType: "image/jpeg", previewUrl: dataUrl };
}

/**
 * 把一筆修正縮到「真正有差異」的最小範圍：
 * 去掉 original / corrected 兩端相同的字，只留中間不同的核心。
 * 例：original="it help the society" corrected="it helps society"
 *   → prefix="it " del="help the" ins="helps" suffix=" society"
 */
function minimalDiff(original: string, corrected: string) {
  const ow = original.split(/(\s+)/); // 保留空白作為 token，方便原樣重組
  const cw = corrected.split(/(\s+)/);
  let start = 0;
  while (start < ow.length && start < cw.length && ow[start] === cw[start]) start++;
  let endO = ow.length, endC = cw.length;
  while (endO > start && endC > start && ow[endO - 1] === cw[endC - 1]) {
    endO--;
    endC--;
  }
  let del = ow.slice(start, endO).join("");
  let ins = cw.slice(start, endC).join("");
  let prefix = ow.slice(0, start).join("");

  // 兩邊都只剩單一個字、且一方是另一方的開頭（例：However → However,  /  help → helps）
  // 再縮到字元層級，只標出真正新增或刪除的字尾
  if (del && ins && !/\s/.test(del) && !/\s/.test(ins)) {
    if (ins.startsWith(del)) {
      prefix += del;
      ins = ins.slice(del.length);
      del = "";
    } else if (del.startsWith(ins)) {
      prefix += ins;
      del = del.slice(ins.length);
      ins = "";
    }
  }

  return { prefix, del, ins, suffix: ow.slice(endO).join("") };
}

type Segment =
  | { kind: "text"; text: string }
  | { kind: "mark"; index: number; correction: Correction; del: string; ins: string };

/** 把 corrections 套用到原文，切成「純文字」與「最小標記」片段 */
function buildSegments(text: string, corrections: Correction[]) {
  const segments: Segment[] = [];
  const unmatched: number[] = [];
  let cursor = 0;
  corrections.forEach((c, i) => {
    if (!c.original) {
      unmatched.push(i);
      return;
    }
    let idx = text.indexOf(c.original, cursor);
    if (idx === -1) idx = text.indexOf(c.original); // 順序不符時退而求其次
    if (idx === -1 || idx < cursor) {
      unmatched.push(i);
      return;
    }
    const d = minimalDiff(c.original, c.corrected);
    const before = text.slice(cursor, idx) + d.prefix;
    if (before) segments.push({ kind: "text", text: before });
    segments.push({ kind: "mark", index: i, correction: c, del: d.del, ins: d.ins });
    if (d.suffix) segments.push({ kind: "text", text: d.suffix });
    cursor = idx + c.original.length;
  });
  if (cursor < text.length) segments.push({ kind: "text", text: text.slice(cursor) });
  return { segments, unmatched };
}

const bandColor = (b: number) =>
  b >= 7
    ? "text-emerald-700 bg-emerald-50 border-emerald-200"
    : b >= 6
      ? "text-amber-700 bg-amber-50 border-amber-200"
      : "text-red-700 bg-red-50 border-red-200";

export default function EssayGrader() {
  const [inputMode, setInputMode] = useState<InputMode>("photo");
  const [taskType, setTaskType] = useState<TaskType>("task2");
  const [question, setQuestion] = useState("");
  const [questionImage, setQuestionImage] = useState<ImagePayload | null>(null);
  const [essayText, setEssayText] = useState("");
  const [image, setImage] = useState<ImagePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<EssayRecord | null>(null);
  const [history, setHistory] = useState<EssayRecord[]>([]);
  const [showRewrite, setShowRewrite] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [addedVocab, setAddedVocab] = useState<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const qFileRef = useRef<HTMLInputElement>(null);
  const qCameraRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setHistory(loadEssayHistory());
    setAddedVocab(new Set(loadCustomWords().map((w) => w.word.toLowerCase())));
  }, []);

  // 批改中的計時器（讓使用者知道還在跑）
  useEffect(() => {
    if (!loading) return;
    setElapsed(0);
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [loading]);

  const readImage = async (file: File | undefined, setter: (p: ImagePayload) => void) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("請選擇圖片檔案。");
      return;
    }
    setError(null);
    try {
      setter(await compressImage(file));
    } catch {
      setError("讀取圖片失敗，請換一張再試。");
    }
  };

  const clearImage = () => {
    setImage(null);
    if (fileRef.current) fileRef.current.value = "";
    if (cameraRef.current) cameraRef.current.value = "";
  };

  const wordCount = essayText.trim() ? essayText.trim().split(/\s+/).length : 0;
  const canSubmit = inputMode === "photo" ? !!image : wordCount >= 20;

  const handleSubmit = async () => {
    if (!canSubmit || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskType,
          question,
          questionImage: questionImage
            ? { data: questionImage.data, mediaType: questionImage.mediaType }
            : undefined,
          text: inputMode === "text" ? essayText : undefined,
          image:
            inputMode === "photo" && image
              ? { data: image.data, mediaType: image.mediaType }
              : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `伺服器回應 ${res.status}`);
      const record = appendEssayRecord({
        date: new Date().toISOString(),
        taskType,
        question: question.trim(),
        result: json.result as GradeResult,
      });
      logActivityToday();
      setHistory(loadEssayHistory());
      setCurrent(record);
      setShowRewrite(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "批改失敗，請稍後再試。");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = (id: string) => {
    removeEssayRecord(id);
    setHistory(loadEssayHistory());
    if (current?.id === id) setCurrent(null);
  };

  const handleAddVocab = (v: NonNullable<GradeResult["recommendedVocab"]>[number]) => {
    const key = v.term.toLowerCase();
    if (addedVocab.has(key)) return;
    addCustomWord({
      word: v.term,
      partOfSpeech: v.partOfSpeech,
      definition: v.meaning,
      exampleEn: v.example,
      exampleZh: v.tip,
    });
    setAddedVocab((s) => new Set(s).add(key));
  };

  const { segments, unmatched } = useMemo(
    () =>
      current
        ? buildSegments(current.result.transcription, current.result.corrections)
        : { segments: [] as Segment[], unmatched: [] as number[] },
    [current]
  );

  /* ---------- 結果畫面 ---------- */
  if (current) {
    const r = current.result;
    const vocab = r.recommendedVocab ?? [];
    const criteria = [
      {
        key: "taskResponse",
        label: current.taskType === "task1" ? "Task Achievement" : "Task Response",
        short: current.taskType === "task1" ? "TA" : "TR",
      },
      { key: "coherence", label: "Coherence & Cohesion", short: "CC" },
      { key: "lexical", label: "Lexical Resource", short: "LR" },
      { key: "grammar", label: "Grammatical Range & Accuracy", short: "GRA" },
    ] as const;

    return (
      <div className="space-y-6 animate-pop-in">
        {/* 分數總覽 */}
        <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-6 text-white shadow-md">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-emerald-100 text-xs font-semibold tracking-wide">
                {current.taskType === "task1" ? "WRITING TASK 1" : "WRITING TASK 2"}・{r.wordCount} words・
                {new Date(current.date).toLocaleString("zh-TW", {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
              <p className="text-5xl font-black tracking-tight mt-1">
                {r.overallBand.toFixed(1)}
                <span className="text-lg font-semibold text-emerald-200 ml-2">/ 9.0</span>
              </p>
              <p className="text-emerald-50 text-sm mt-1 font-medium">
                {r.overallBand >= 7
                  ? "已達 Band 7 目標！"
                  : `距離 Band 7 還差 ${(7 - r.overallBand).toFixed(1)} 分`}
              </p>
            </div>
            <button
              onClick={() => setCurrent(null)}
              className="px-4 py-2 bg-white/15 hover:bg-white/25 rounded-xl text-sm font-bold transition cursor-pointer"
            >
              批改另一篇
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-5">
            {criteria.map((c) => (
              <div key={c.key} className="bg-white/12 backdrop-blur rounded-xl px-3 py-2.5">
                <p className="text-[10px] font-bold text-emerald-100 uppercase tracking-wider">{c.short}</p>
                <p className="text-2xl font-black">{r.criteria[c.key].band.toFixed(1)}</p>
                <p className="text-[10px] text-emerald-100/80 leading-tight">{c.label}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 鼓勵 */}
        {r.encouragement && (
          <div className="bg-gradient-to-r from-amber-50 to-pink-50 border border-amber-200 rounded-2xl p-5 flex items-start gap-3 shadow-sm">
            <div className="w-10 h-10 shrink-0 rounded-full bg-amber-100 flex items-center justify-center">
              <PartyPopper className="w-5 h-5 text-amber-600" />
            </div>
            <p className="text-[15.5px] font-bold text-amber-900 leading-relaxed">{r.encouragement}</p>
          </div>
        )}

        {/* 總評 */}
        <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm">
          <h3 className="font-bold text-emerald-900 text-sm flex items-center gap-2 mb-2">
            <Sparkles className="w-4 h-4 text-amber-500" />
            考官總評
          </h3>
          {current.question && (
            <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 mb-3">
              <span className="font-bold text-slate-600">題目：</span>
              {current.question}
            </p>
          )}
          <p className="text-[15px] text-slate-700 leading-relaxed">{r.summary}</p>
        </div>

        {/* 批改稿：紅筆標記 */}
        <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="font-bold text-emerald-900 text-sm flex items-center gap-2">
              <PenTool className="w-4 h-4 text-red-500" />
              批改稿（共 {r.corrections.length} 處修正）
            </h3>
            <p className="text-[11px] text-slate-400">
              <del className="text-red-400">劃掉</del> 為要改的字，
              <span className="text-red-700 font-bold bg-red-50 px-1 rounded">紅字</span> 為修正或新增；上標數字對應下方說明
            </p>
          </div>
          <div className="font-serif text-[15.5px] leading-[1.9] text-slate-800 whitespace-pre-wrap bg-[#fffdf7] border border-amber-100 rounded-xl px-5 py-4">
            {segments.map((seg, i) =>
              seg.kind === "text" ? (
                <React.Fragment key={i}>{seg.text}</React.Fragment>
              ) : (
                <span
                  key={i}
                  title={`${CORRECTION_TYPE_LABEL[seg.correction.type]}：${seg.correction.explanation}`}
                >
                  {seg.del && (
                    <del className="text-red-400 line-through decoration-red-500 decoration-2">{seg.del}</del>
                  )}
                  {seg.ins && (
                    <ins
                      className={`no-underline text-red-700 font-bold bg-red-50 px-1 rounded ${
                        seg.del ? "mx-0.5" : "mx-0.5 border-l-2 border-red-400"
                      }`}
                    >
                      {seg.ins}
                    </ins>
                  )}
                  <sup className="text-[10px] font-bold text-red-600">{seg.index + 1}</sup>
                </span>
              )
            )}
          </div>
          {unmatched.length > 0 && (
            <p className="text-[11px] text-amber-600 mt-2">
              有 {unmatched.length} 處修正無法在原文中精確定位，請參考下方清單。
            </p>
          )}
        </div>

        {/* 修正說明清單 */}
        {r.corrections.length > 0 && (
          <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm">
            <h3 className="font-bold text-emerald-900 text-sm mb-3">修正說明</h3>
            <ol className="space-y-2.5">
              {r.corrections.map((c, i) => {
                const d = minimalDiff(c.original, c.corrected);
                return (
                  <li key={i} className="flex gap-3 text-sm">
                    <span className="w-6 h-6 shrink-0 rounded-full bg-red-100 text-red-700 text-xs font-bold flex items-center justify-center">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-serif">
                        {d.del ? <del className="text-red-400">{d.del}</del> : <span className="text-slate-400 text-xs">（新增）</span>}
                        <span className="mx-1.5 text-slate-400">→</span>
                        {d.ins ? <span className="text-red-700 font-bold">{d.ins}</span> : <span className="text-slate-400 text-xs">（刪除）</span>}
                        <span className="ml-2 text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-full align-middle font-sans">
                          {CORRECTION_TYPE_LABEL[c.type]}
                        </span>
                      </p>
                      <p className="text-slate-600 text-[13px] mt-0.5">{c.explanation}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {/* 推薦單字／片語 */}
        {vocab.length > 0 && (
          <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm">
            <h3 className="font-bold text-emerald-900 text-sm flex items-center gap-2 mb-1">
              <BookPlus className="w-4 h-4 text-emerald-600" />
              推薦單字／片語 — 擴充你的技能包
            </h3>
            <p className="text-xs text-slate-400 mb-3">這幾個字這篇作文用得上，按「加入」會存進「我的字庫」，之後測驗也會考到。</p>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {vocab.map((v, i) => {
                const added = addedVocab.has(v.term.toLowerCase());
                return (
                  <li key={i} className="border border-emerald-100 rounded-xl p-4 bg-emerald-50/30 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-lg font-extrabold text-emerald-950">{v.term}</span>
                        <span className="ml-2 text-xs font-mono text-emerald-600">{v.partOfSpeech}</span>
                        <p className="text-sm text-slate-700 font-medium">{v.meaning}</p>
                      </div>
                      <button
                        onClick={() => handleAddVocab(v)}
                        disabled={added}
                        className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer disabled:cursor-default ${
                          added
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-emerald-600 hover:bg-emerald-700 text-white"
                        }`}
                      >
                        {added ? <Check className="w-3.5 h-3.5" /> : <BookPlus className="w-3.5 h-3.5" />}
                        {added ? "已加入" : "加入"}
                      </button>
                    </div>
                    <p className="text-[13px] text-slate-600 italic font-serif">{v.example}</p>
                    <p className="text-xs text-emerald-700">{v.tip}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* 四項評分細評 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {criteria.map((c) => (
            <div key={c.key} className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <h4 className="font-bold text-emerald-900 text-sm">{c.label}</h4>
                <span
                  className={`text-sm font-black px-2.5 py-0.5 rounded-full border ${bandColor(
                    r.criteria[c.key].band
                  )}`}
                >
                  {r.criteria[c.key].band.toFixed(1)}
                </span>
              </div>
              <p className="text-[13.5px] text-slate-600 leading-relaxed">{r.criteria[c.key].comment}</p>
            </div>
          ))}
        </div>

        {/* 優點與改進 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5">
            <h4 className="font-bold text-emerald-800 text-sm flex items-center gap-2 mb-2">
              <CheckCircle2 className="w-4 h-4" />
              做得好的地方
            </h4>
            <ul className="space-y-1.5 text-[13.5px] text-emerald-900">
              {r.strengths.map((s, i) => (
                <li key={i} className="flex gap-2">
                  <span>•</span>
                  <span>{s}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5">
            <h4 className="font-bold text-amber-800 text-sm flex items-center gap-2 mb-2">
              <TrendingUp className="w-4 h-4" />
              要衝上 7.0，優先改進
            </h4>
            <ol className="space-y-1.5 text-[13.5px] text-amber-900 list-decimal list-inside">
              {r.improvements.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </div>
        </div>

        {/* Band 7 範文 */}
        <div className="bg-white rounded-2xl border border-emerald-100 shadow-sm overflow-hidden">
          <button
            onClick={() => setShowRewrite((s) => !s)}
            className="w-full flex items-center justify-between px-5 py-4 text-left cursor-pointer hover:bg-emerald-50/50 transition"
          >
            <span className="font-bold text-emerald-900 text-sm">
              Band 7 改寫範文（保留你的論點，示範達標寫法）
            </span>
            {showRewrite ? (
              <ChevronUp className="w-4 h-4 text-emerald-600" />
            ) : (
              <ChevronDown className="w-4 h-4 text-emerald-600" />
            )}
          </button>
          {showRewrite && (
            <div className="px-5 pb-5 font-serif text-[15px] leading-[1.9] text-slate-800 whitespace-pre-wrap border-t border-emerald-50 pt-4">
              {r.band7Rewrite}
            </div>
          )}
        </div>
      </div>
    );
  }

  /* ---------- 上傳畫面 ---------- */
  return (
    <div className="space-y-6 animate-pop-in">
      <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-6 text-white shadow-md">
        <div className="flex items-center gap-2.5">
          <PenTool className="w-6 h-6 text-amber-300" />
          <h2 className="text-xl font-extrabold tracking-wide">AI 作文批改</h2>
        </div>
        <p className="text-emerald-50/90 text-sm mt-1.5">
          拍下手寫作文或貼上文字，AI 考官會以 <strong>Band 7.0</strong> 標準逐項評分、紅筆標出錯誤與正確寫法，並附上改寫範文與推薦單字。
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 px-4 py-3 rounded-xl text-sm font-medium border bg-red-50 border-red-200 text-red-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm space-y-4">
        {/* 步驟一：題目 */}
        <div className="space-y-2.5">
          <h3 className="text-sm font-bold text-emerald-900 flex items-center gap-2">
            <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] flex items-center justify-center">1</span>
            作文題目
            <span className="text-xs font-normal text-slate-400">— 有題目才能準確評 Task Response</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-[170px_1fr] gap-3">
            <select
              value={taskType}
              onChange={(e) => setTaskType(e.target.value as TaskType)}
              className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-white cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              <option value="task2">Task 2 論說文</option>
              <option value="task1">Task 1 圖表／信件</option>
            </select>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              rows={2}
              placeholder="貼上或輸入完整題目，例如：Some people believe that... To what extent do you agree or disagree?"
              className="px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 resize-y"
            />
          </div>
          {/* 題目照片：題目含圖表（Task 1）或想直接拍題目卡時使用 */}
          <div className="rounded-xl border border-dashed border-emerald-300 bg-emerald-50/40 p-3.5">
            <div className="flex items-center gap-2 mb-2">
              <ImagePlus className="w-4 h-4 text-emerald-600" />
              <span className="text-sm font-bold text-emerald-900">題目照片</span>
              <span className="text-xs text-slate-500">— 題目有圖表、表格或流程圖時請拍下來，AI 會對照圖表評分</span>
            </div>
            {questionImage ? (
              <div className="relative inline-block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={questionImage.previewUrl}
                  alt="題目照片"
                  className="max-h-56 rounded-lg border border-slate-200 object-contain bg-white"
                />
                <button
                  onClick={() => {
                    setQuestionImage(null);
                    if (qFileRef.current) qFileRef.current.value = "";
                    if (qCameraRef.current) qCameraRef.current.value = "";
                  }}
                  className="absolute -top-2 -right-2 w-7 h-7 bg-white border border-slate-200 hover:border-red-300 hover:text-red-500 text-slate-500 rounded-full flex items-center justify-center shadow cursor-pointer"
                  title="移除題目照片"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2.5">
                <button
                  onClick={() => qCameraRef.current?.click()}
                  className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl transition cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  拍題目
                </button>
                <button
                  onClick={() => qFileRef.current?.click()}
                  className="flex items-center gap-1.5 px-4 py-2 bg-white border-2 border-emerald-200 hover:border-emerald-400 text-emerald-700 text-sm font-bold rounded-xl transition cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  選擇檔案
                </button>
              </div>
            )}
            <input
              ref={qCameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => readImage(e.target.files?.[0], setQuestionImage)}
            />
            <input
              ref={qFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => readImage(e.target.files?.[0], setQuestionImage)}
            />
          </div>
        </div>

        <div className="border-t border-slate-100" />

        {/* 步驟二：作文 */}
        <h3 className="text-sm font-bold text-emerald-900 flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] flex items-center justify-center">2</span>
          作文內容
        </h3>
        <div className="flex bg-slate-100 p-1 rounded-xl w-fit">
          <button
            onClick={() => setInputMode("photo")}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold transition cursor-pointer ${
              inputMode === "photo" ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500 hover:text-emerald-700"
            }`}
          >
            <Camera className="w-4 h-4" />
            拍照／上傳圖片
          </button>
          <button
            onClick={() => setInputMode("text")}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold transition cursor-pointer ${
              inputMode === "text" ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500 hover:text-emerald-700"
            }`}
          >
            <FileText className="w-4 h-4" />
            貼上文字
          </button>
        </div>

        {inputMode === "photo" ? (
          <div className="space-y-3">
            {image ? (
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.previewUrl}
                  alt="作文預覽"
                  className="w-full max-h-[420px] object-contain rounded-xl border border-slate-200 bg-slate-50"
                />
                <button
                  onClick={clearImage}
                  className="absolute top-2 right-2 w-8 h-8 bg-white/90 hover:bg-white border border-slate-200 rounded-full flex items-center justify-center shadow cursor-pointer"
                  title="移除圖片"
                >
                  <X className="w-4 h-4 text-slate-600" />
                </button>
              </div>
            ) : (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  readImage(e.dataTransfer.files?.[0], setImage);
                }}
                className="border-2 border-dashed border-emerald-200 rounded-xl p-8 text-center bg-emerald-50/40"
              >
                <Upload className="w-10 h-10 text-emerald-300 mx-auto mb-2" />
                <p className="text-sm text-slate-600 font-medium">拖曳圖片到這裡，或</p>
                <div className="flex flex-wrap justify-center gap-2.5 mt-3">
                  <button
                    onClick={() => cameraRef.current?.click()}
                    className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl transition cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    拍照
                  </button>
                  <button
                    onClick={() => fileRef.current?.click()}
                    className="flex items-center gap-1.5 px-4 py-2 bg-white border-2 border-emerald-200 hover:border-emerald-400 text-emerald-700 text-sm font-bold rounded-xl transition cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    選擇檔案
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 mt-3">
                  拍攝時請光線充足、正對紙面、字跡清晰；圖片會自動壓縮後上傳
                </p>
              </div>
            )}
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => readImage(e.target.files?.[0], setImage)}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => readImage(e.target.files?.[0], setImage)}
            />
          </div>
        ) : (
          <div>
            <textarea
              value={essayText}
              onChange={(e) => setEssayText(e.target.value)}
              rows={12}
              placeholder="在這裡貼上你的作文（英文）..."
              className="w-full px-4 py-3 border border-slate-200 rounded-xl text-[15px] font-serif leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
            <p className="text-[11px] text-slate-400 mt-1">目前 {wordCount} 字（至少 20 字才能送出）</p>
          </div>
        )}

        <button
          onClick={handleSubmit}
          disabled={!canSubmit || loading}
          className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-extrabold text-lg rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-2"
        >
          {loading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              AI 考官批改中… {elapsed}s
            </>
          ) : (
            <>
              <Sparkles className="w-5 h-5" />
              開始批改
            </>
          )}
        </button>
        {loading && (
          <p className="text-center text-xs text-slate-400">
            考官會先讀取全文、逐項評分再撰寫範文，通常需要 30–90 秒，請勿離開此頁。
          </p>
        )}
      </div>

      {/* 歷史紀錄 */}
      {history.length > 0 && (
        <div className="bg-white rounded-2xl border border-emerald-100 shadow-sm overflow-hidden">
          <button
            onClick={() => setShowHistory((s) => !s)}
            className="w-full flex items-center justify-between px-5 py-4 text-left cursor-pointer hover:bg-emerald-50/50 transition"
          >
            <span className="font-bold text-emerald-900 text-sm flex items-center gap-2">
              <History className="w-4 h-4" />
              批改紀錄（{history.length}）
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
                  <span className={`text-sm font-black px-2.5 py-1 rounded-lg border ${bandColor(h.result.overallBand)}`}>
                    {h.result.overallBand.toFixed(1)}
                  </span>
                  <button onClick={() => setCurrent(h)} className="flex-1 min-w-0 text-left cursor-pointer group">
                    <p className="text-sm font-semibold text-slate-700 truncate group-hover:text-emerald-700">
                      {h.question || `${h.taskType === "task1" ? "Task 1" : "Task 2"}（未填題目）`}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {new Date(h.date).toLocaleString("zh-TW", {
                        year: "numeric",
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      ・{h.result.wordCount} 字・{h.result.corrections.length} 處修正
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
