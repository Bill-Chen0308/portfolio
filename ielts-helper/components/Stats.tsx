"use client";

import React from "react";
import { QuizRecord } from "@/lib/storage";
import {
  Flame,
  Trophy,
  Target,
  Bookmark,
  BookX,
  History,
  ListChecks,
  PenLine,
  Shuffle,
  Headphones,
  Layers,
} from "lucide-react";

interface StatsProps {
  history: QuizRecord[];
  favoritesCount: number;
  wrongCount: number;
  streak: number;
  totalWords: number;
}

const MODE_LABEL: Record<QuizRecord["mode"], { text: string; icon: React.ReactNode }> = {
  choice: { text: "選擇題", icon: <ListChecks className="w-3.5 h-3.5" /> },
  cloze: { text: "例句挖空", icon: <PenLine className="w-3.5 h-3.5" /> },
  mixed: { text: "混合", icon: <Shuffle className="w-3.5 h-3.5" /> },
  dictation: { text: "聽寫", icon: <Headphones className="w-3.5 h-3.5" /> },
  flashcard: { text: "單字卡", icon: <Layers className="w-3.5 h-3.5" /> },
};

const SOURCE_LABEL: Record<QuizRecord["source"], string> = {
  all: "全部單字",
  favorites: "收藏單字",
  wrong: "錯題本",
};

function StatCard({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="bg-white rounded-2xl border border-emerald-100 p-4 shadow-sm space-y-1">
      <div className="flex items-center gap-2 text-emerald-600 text-xs font-bold">
        {icon}
        {label}
      </div>
      <p className="text-2xl font-black text-emerald-950">{value}</p>
      {sub && <p className="text-[11px] text-slate-400">{sub}</p>}
    </div>
  );
}

export default function Stats({
  history,
  favoritesCount,
  wrongCount,
  streak,
  totalWords,
}: StatsProps) {
  const totalQuizzes = history.length;
  const avg =
    totalQuizzes === 0
      ? 0
      : Math.round(
          (history.reduce((s, r) => s + r.score / r.total, 0) / totalQuizzes) * 100
        );
  const best =
    totalQuizzes === 0
      ? 0
      : Math.max(...history.map((r) => Math.round((r.score / r.total) * 100)));

  const recent = [...history].slice(-10).reverse();
  const chartData = [...history].slice(-10);

  return (
    <div className="space-y-6 animate-pop-in">
      {/* 統計卡片 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          icon={<Flame className="w-4 h-4" />}
          label="連續學習"
          value={`${streak} 天`}
          sub="每天打開或做測驗就會累積"
        />
        <StatCard
          icon={<Trophy className="w-4 h-4" />}
          label="測驗次數"
          value={`${totalQuizzes} 回`}
          sub={totalQuizzes > 0 ? `最佳成績 ${best} 分` : "還沒開始測驗"}
        />
        <StatCard
          icon={<Target className="w-4 h-4" />}
          label="平均正確率"
          value={`${avg}%`}
          sub={`字庫共 ${totalWords.toLocaleString()} 字`}
        />
        <StatCard
          icon={<Bookmark className="w-4 h-4" />}
          label="收藏 / 錯題"
          value={`${favoritesCount} / ${wrongCount}`}
          sub="收藏單字數 / 錯題本字數"
        />
      </div>

      {/* 近 10 回成績長條圖 */}
      <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm">
        <h3 className="font-bold text-emerald-900 text-sm mb-4">近 10 回測驗成績</h3>
        {chartData.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-8">
            完成第一回測驗後，這裡會出現你的成績走勢。
          </p>
        ) : (
          <div className="flex items-end gap-2 h-36">
            {chartData.map((r, i) => {
              const pct = Math.round((r.score / r.total) * 100);
              return (
                <div key={i} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                  <span className="text-[10px] font-bold text-emerald-700">{pct}</span>
                  <div
                    className={`w-full max-w-10 rounded-t-lg transition-all ${
                      pct >= 70 ? "bg-emerald-500" : pct >= 50 ? "bg-emerald-300" : "bg-amber-300"
                    }`}
                    style={{ height: `${Math.max(pct, 4)}%` }}
                    title={`${r.score}/${r.total}`}
                  />
                  <span className="text-[9px] text-slate-400 truncate w-full text-center">
                    {new Date(r.date).toLocaleDateString("zh-TW", {
                      month: "numeric",
                      day: "numeric",
                    })}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 測驗歷史列表 */}
      <div className="bg-white rounded-2xl border border-emerald-100 p-5 shadow-sm">
        <h3 className="font-bold text-emerald-900 text-sm mb-3 flex items-center gap-2">
          <History className="w-4 h-4" />
          測驗紀錄（最近 10 筆）
        </h3>
        {recent.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-6">尚無測驗紀錄。</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {recent.map((r, i) => {
              const pct = Math.round((r.score / r.total) * 100);
              return (
                <li key={i} className="py-2.5 flex items-center gap-3">
                  <span
                    className={`w-12 text-center text-sm font-black rounded-lg py-1 ${
                      pct >= 70
                        ? "bg-emerald-50 text-emerald-700"
                        : pct >= 50
                          ? "bg-emerald-50/50 text-emerald-600"
                          : "bg-amber-50 text-amber-600"
                    }`}
                  >
                    {r.score}/{r.total}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                      {MODE_LABEL[r.mode].icon}
                      {MODE_LABEL[r.mode].text}
                      <span className="text-xs font-normal text-slate-400">
                        ・{SOURCE_LABEL[r.source]}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {new Date(r.date).toLocaleString("zh-TW", {
                        year: "numeric",
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {r.wrongIds.length > 0 && `・答錯 ${r.wrongIds.length} 字`}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {wrongCount > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center gap-3">
          <BookX className="w-5 h-5 text-amber-500 shrink-0" />
          <p className="text-sm text-amber-800">
            錯題本目前有 <strong>{wrongCount}</strong> 個單字——到「錯題本」頁籤複習，或在測驗中心選「錯題本」來源重新挑戰，答對就會自動移出！
          </p>
        </div>
      )}
    </div>
  );
}
