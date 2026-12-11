"use client";

import React, { useState } from "react";
import {
  CustomWord,
  addCustomWord,
  removeCustomWord,
  importCustomWords,
} from "@/lib/storage";
import { Plus, Trash2, Upload, Check, AlertCircle, FilePlus2 } from "lucide-react";

interface CustomWordsProps {
  customWords: CustomWord[];
  builtInCount: number;
  onChanged: () => void;
}

const POS_OPTIONS = ["n.", "v.", "adj.", "adv.", "prep.", "conj.", "phr."];

export default function CustomWords({
  customWords,
  builtInCount,
  onChanged,
}: CustomWordsProps) {
  const [word, setWord] = useState("");
  const [pos, setPos] = useState("n.");
  const [definition, setDefinition] = useState("");
  const [exampleEn, setExampleEn] = useState("");
  const [exampleZh, setExampleZh] = useState("");
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");

  const notify = (type: "ok" | "err", text: string) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 4000);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = word.trim();
    if (!trimmed || !definition.trim()) {
      notify("err", "單字與中文釋義為必填。");
      return;
    }
    // 例句若有填，必須包含該單字才能用於挖空測驗
    if (exampleEn.trim() && !exampleEn.toLowerCase().includes(trimmed.toLowerCase())) {
      notify("err", `例句必須包含單字「${trimmed}」，才能用於挖空測驗。`);
      return;
    }
    addCustomWord({
      word: trimmed,
      partOfSpeech: pos,
      definition: definition.trim(),
      exampleEn: exampleEn.trim(),
      exampleZh: exampleZh.trim(),
    });
    setWord("");
    setDefinition("");
    setExampleEn("");
    setExampleZh("");
    onChanged();
    notify("ok", `已新增「${trimmed}」，立即可用於學習與測驗。`);
  };

  const handleImport = () => {
    try {
      const parsed = JSON.parse(importText);
      if (!Array.isArray(parsed)) throw new Error("必須是陣列");
      const count = importCustomWords(parsed);
      setImportText("");
      setShowImport(false);
      onChanged();
      notify("ok", `成功匯入 ${count} 個單字（重複的字已自動略過）。`);
    } catch {
      notify("err", "JSON 格式有誤，請確認是陣列且每筆含 word 與 definition。");
    }
  };

  const handleDelete = (id: string, w: string) => {
    removeCustomWord(id);
    onChanged();
    notify("ok", `已刪除「${w}」。`);
  };

  return (
    <div className="space-y-6 animate-pop-in">
      <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-6 text-white shadow-md">
        <div className="flex items-center gap-2.5">
          <FilePlus2 className="w-6 h-6 text-amber-300" />
          <h2 className="text-xl font-extrabold tracking-wide">擴充我的字庫</h2>
        </div>
        <p className="text-emerald-50/90 text-sm mt-1.5">
          內建字庫 {builtInCount.toLocaleString()} 字，你已自訂 {customWords.length} 字。
          自訂單字會一起出現在學習卡片、搜尋與測驗中。
        </p>
      </div>

      {message && (
        <div
          className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-medium border ${
            message.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}
        >
          {message.type === "ok" ? (
            <Check className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          {message.text}
        </div>
      )}

      {/* 新增表單 */}
      <form
        onSubmit={handleAdd}
        className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm space-y-3"
      >
        <h3 className="font-bold text-emerald-900 text-sm">新增單字</h3>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_100px] gap-3">
          <input
            value={word}
            onChange={(e) => setWord(e.target.value)}
            placeholder="英文單字（必填）"
            className="px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:border-emerald-400"
          />
          <select
            value={pos}
            onChange={(e) => setPos(e.target.value)}
            className="px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-white cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-400"
          >
            {POS_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <input
          value={definition}
          onChange={(e) => setDefinition(e.target.value)}
          placeholder="中文釋義（必填）"
          className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:border-emerald-400"
        />
        <input
          value={exampleEn}
          onChange={(e) => setExampleEn(e.target.value)}
          placeholder="英文例句（選填，須包含該單字才能出挖空題）"
          className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:border-emerald-400"
        />
        <input
          value={exampleZh}
          onChange={(e) => setExampleZh(e.target.value)}
          placeholder="例句中譯（選填）"
          className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:border-emerald-400"
        />
        <div className="flex flex-wrap gap-2.5">
          <button
            type="submit"
            className="flex items-center gap-1.5 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            新增
          </button>
          <button
            type="button"
            onClick={() => setShowImport((s) => !s)}
            className="flex items-center gap-1.5 px-5 py-2.5 bg-white border-2 border-emerald-200 hover:border-emerald-400 text-emerald-700 font-bold text-sm rounded-xl transition cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            批次匯入 JSON
          </button>
        </div>
      </form>

      {/* 批次匯入 */}
      {showImport && (
        <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm space-y-3 animate-pop-in">
          <h3 className="font-bold text-emerald-900 text-sm">批次匯入</h3>
          <p className="text-xs text-slate-500 leading-relaxed">
            貼上 JSON 陣列，每筆至少要有 <code className="bg-slate-100 px-1 rounded">word</code> 與{" "}
            <code className="bg-slate-100 px-1 rounded">definition</code>，可選填{" "}
            <code className="bg-slate-100 px-1 rounded">partOfSpeech</code>、
            <code className="bg-slate-100 px-1 rounded">exampleEn</code>、
            <code className="bg-slate-100 px-1 rounded">exampleZh</code>。
          </p>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={7}
            placeholder={`[\n  {\n    "word": "mitigate",\n    "partOfSpeech": "v.",\n    "definition": "減輕；緩和",\n    "exampleEn": "Planting trees can mitigate the effects of climate change.",\n    "exampleZh": "植樹可以減輕氣候變遷的影響。"\n  }\n]`}
            className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
          <button
            onClick={handleImport}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl transition cursor-pointer"
          >
            匯入
          </button>
        </div>
      )}

      {/* 自訂單字清單 */}
      <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm">
        <h3 className="font-bold text-emerald-900 text-sm mb-3">
          我的自訂單字（{customWords.length}）
        </h3>
        {customWords.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-6">
            還沒有自訂單字。用上面的表單新增，或批次匯入一整批。
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {customWords.map((w) => (
              <li key={w.id} className="py-3 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-emerald-950">
                    {w.word}
                    {w.partOfSpeech && (
                      <span className="ml-2 text-xs font-mono text-emerald-600">
                        {w.partOfSpeech}
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-slate-600">{w.definition}</p>
                  {w.exampleEn && (
                    <p className="text-xs text-slate-400 italic mt-0.5">{w.exampleEn}</p>
                  )}
                </div>
                <button
                  onClick={() => handleDelete(w.id, w.word)}
                  className="p-2 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition cursor-pointer shrink-0"
                  title="刪除"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
