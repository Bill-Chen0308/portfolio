"use client";

import React, { useState, useEffect, useMemo } from "react";
import WordCard, { WordItem } from "@/components/WordCard";
import Quiz from "@/components/Quiz";
import Stats from "@/components/Stats";
import CustomWords from "@/components/CustomWords";
import EssayGrader from "@/components/EssayGrader";
import MockExam from "@/components/MockExam";
import {
  loadFavorites,
  saveFavorites,
  loadQuizHistory,
  loadWrongWords,
  removeWrongWord,
  logActivityToday,
  currentStreak,
  loadCustomWords,
  loadFavoriteSenses,
  setFavoriteSenses,
  clearFavoriteSenses,
  QuizRecord,
  CustomWord,
  FavoriteSenses,
} from "@/lib/storage";
import {
  Sparkles,
  BookOpen,
  BookmarkCheck,
  RefreshCw,
  GraduationCap,
  BarChart3,
  BookX,
  Search,
  X,
  Leaf,
  FilePlus2,
  PenTool,
  ClipboardList,
} from "lucide-react";

// 公開版的 words.json 只是 20 字的示範資料（自行撰寫），完整字庫來自第三方教材故未公開。
// 欄位格式見 README「資料來源與授權說明」。
import rawWords from "./words.json";

const builtInWords: WordItem[] = rawWords as WordItem[];

// 💡 今日語錄
const MOTIVATIONAL_QUOTES = [
  "每天進步一點點，Band 7 就在前面",
  "今天背的字，就是考場上的底氣",
  "Keep going — consistency beats intensity.",
];

type Tab = "all" | "favorites" | "wrong" | "quiz" | "exam" | "essay" | "stats" | "custom";

/** 單字學習要從哪個字庫抽題（對應 words.json 的 tag 欄位） */
type WordSource = "mix" | "學術字彙" | "主題高頻字" | "同義替換";

const SOURCE_OPTIONS: { key: WordSource; label: string; hint: string }[] = [
  { key: "mix", label: "混合", hint: "從全部字庫隨機抽" },
  { key: "學術字彙", label: "學術字彙", hint: "基礎字庫（偏學術難字）" },
  { key: "主題高頻字", label: "主題高頻字", hint: "聽力高頻字，依主題分類" },
  { key: "同義替換", label: "同義替換", hint: "同義替換字群" },
];

const SOURCE_KEY = "ielts_word_source";

const TABS: { key: Tab; label: string; icon: React.ReactNode }[] = [
  { key: "all", label: "單字學習", icon: <BookOpen className="w-4 h-4" /> },
  { key: "favorites", label: "收藏清單", icon: <BookmarkCheck className="w-4 h-4" /> },
  { key: "wrong", label: "錯題本", icon: <BookX className="w-4 h-4" /> },
  { key: "quiz", label: "測驗中心", icon: <GraduationCap className="w-4 h-4" /> },
  { key: "exam", label: "模擬考", icon: <ClipboardList className="w-4 h-4" /> },
  { key: "essay", label: "作文批改", icon: <PenTool className="w-4 h-4" /> },
  { key: "stats", label: "學習統計", icon: <BarChart3 className="w-4 h-4" /> },
  { key: "custom", label: "我的字庫", icon: <FilePlus2 className="w-4 h-4" /> },
];

export default function Home() {
  const [favorites, setFavorites] = useState<string[]>([]);
  const [favSenses, setFavSenses] = useState<FavoriteSenses>({});
  const [wrongIds, setWrongIds] = useState<string[]>([]);
  const [quizHistory, setQuizHistory] = useState<QuizRecord[]>([]);
  const [customWords, setCustomWords] = useState<CustomWord[]>([]);
  const [streak, setStreak] = useState(0);
  const [quote, setQuote] = useState<string>("");
  const [activeTab, setActiveTab] = useState<Tab>("all");
  const [isLoaded, setIsLoaded] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState("");

  // 💡 當前展示的 10 個單字 ID 陣列
  const [displayedIds, setDisplayedIds] = useState<string[]>([]);
  const [wordSource, setWordSource] = useState<WordSource>("mix");

  // 從 localStorage 重新載入測驗相關資料（測驗結束後由 Quiz 呼叫）
  const reloadProgress = () => {
    setWrongIds(loadWrongWords());
    setQuizHistory(loadQuizHistory());
    setStreak(currentStreak());
  };

  const reloadCustomWords = () => setCustomWords(loadCustomWords());

  /** 依選定來源篩出可抽題的字（自訂單字歸在「混合」裡一起出現） */
  const sourcePool = useMemo(() => {
    const pool =
      wordSource === "mix"
        ? [...builtInWords, ...(customWords as WordItem[])]
        : builtInWords.filter((w) => w.tag === wordSource);
    return pool;
  }, [wordSource, customWords]);

  const drawTen = (pool: WordItem[]) => {
    const shuffled = [...pool].sort(() => 0.5 - Math.random());
    setDisplayedIds(shuffled.slice(0, 10).map((w) => w.id));
  };

  // 內建字庫 + 使用者自訂單字
  const allWords: WordItem[] = useMemo(
    () => [...builtInWords, ...(customWords as WordItem[])],
    [customWords]
  );

  // 1. 初始化
  useEffect(() => {
    setFavorites(loadFavorites());
    setFavSenses(loadFavoriteSenses());
    logActivityToday(); // 今日打卡
    reloadProgress();
    reloadCustomWords();

    const randomQuote =
      MOTIVATIONAL_QUOTES[Math.floor(Math.random() * MOTIVATIONAL_QUOTES.length)];
    setQuote(randomQuote);

    // 讀回上次選的字庫來源
    let src: WordSource = "mix";
    try {
      const saved = localStorage.getItem(SOURCE_KEY) as WordSource | null;
      if (saved && SOURCE_OPTIONS.some((o) => o.key === saved)) src = saved;
    } catch {
      /* 忽略讀取失敗 */
    }
    setWordSource(src);

    const initPool =
      src === "mix" ? builtInWords : builtInWords.filter((w) => w.tag === src);
    if (initPool.length > 0) {
      const shuffled = [...initPool].sort(() => 0.5 - Math.random());
      setDisplayedIds(shuffled.slice(0, 10).map((w) => w.id));
    }

    setIsLoaded(true);
  }, []);

  // 2. 收藏切換（同步寫入 localStorage）
  const handleToggleFavorite = (id: string, isFav: boolean, senseIdx?: number[]) => {
    setFavorites((prev) => {
      const updated = isFav
        ? prev.includes(id)
          ? prev
          : [...prev, id]
        : prev.filter((item) => item !== id);
      saveFavorites(updated);
      return updated;
    });
    // 多義字：記住使用者挑選的義項；取消收藏時一併清除
    if (isFav && senseIdx && senseIdx.length) {
      setFavoriteSenses(id, senseIdx);
      setFavSenses((prev) => ({ ...prev, [id]: senseIdx }));
    } else if (!isFav) {
      clearFavoriteSenses(id);
      setFavSenses((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  // 💡 單一卡片「換一字」邏輯
  const handleReplaceWord = (oldId: string) => {
    const availableWords = sourcePool.filter((w) => !displayedIds.includes(w.id));
    if (availableWords.length === 0) return;
    const randomNewWord =
      availableWords[Math.floor(Math.random() * availableWords.length)];
    setDisplayedIds((prev) =>
      prev.map((id) => (id === oldId ? randomNewWord.id : id))
    );
  };

  // 💡 一鍵刷新全部 10 個單字
  const handleRefreshAllTen = () => drawTen(sourcePool);

  /** 切換字庫來源：記住選擇並立刻換一批 */
  const handleSourceChange = (src: WordSource) => {
    setWordSource(src);
    try {
      localStorage.setItem(SOURCE_KEY, src);
    } catch {
      /* 忽略寫入失敗 */
    }
    const pool =
      src === "mix"
        ? [...builtInWords, ...(customWords as WordItem[])]
        : builtInWords.filter((w) => w.tag === src);
    drawTen(pool);
  };

  // 以單字查字庫（同義字卡片要顯示釋義與例句）
  const wordIndex = useMemo(
    () => new Map(allWords.map((w) => [w.word.toLowerCase(), w])),
    [allWords]
  );
  const lookupWord = (w: string) => wordIndex.get(w.toLowerCase());
  // 同義字列表中每個字都能獨立收藏，需要能查任一 id 的收藏狀態
  const isFavorite = (id: string) => favorites.includes(id);
  const favoriteSensesOf = (id: string) => favSenses[id];

  // 搜尋結果（比對單字拼寫與中文釋義）
  const searchResults = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return [];
    return allWords
      .filter(
        (w) =>
          w.word.toLowerCase().includes(term) ||
          (w.definition || "").toLowerCase().includes(term)
      )
      .slice(0, 24);
  }, [searchTerm, allWords]);

  const currentTenWords = displayedIds
    .map((id) => allWords.find((w) => w.id === id))
    .filter((w): w is WordItem => w !== undefined);

  const favoritedWords = allWords.filter((w) => favorites.includes(w.id));
  const wrongWords = allWords.filter((w) => wrongIds.includes(w.id));

  if (!isLoaded) {
    return (
      <main className="min-h-screen bg-emerald-50/50 flex items-center justify-center">
        <div className="text-slate-400 font-medium text-sm flex items-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-emerald-500" />
          正在初始化雅思學習空間...
        </div>
      </main>
    );
  }

  const isSearching = searchTerm.trim().length > 0;

  return (
    <main className="min-h-screen bg-gradient-to-b from-emerald-50 via-[#f6faf7] to-white pb-16">
      {/* 頂部主視覺 */}
      <div className="bg-gradient-to-br from-emerald-700 via-emerald-600 to-teal-600 text-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-10 pb-8 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 bg-white/15 backdrop-blur rounded-2xl flex items-center justify-center">
                <Leaf className="w-6 h-6 text-emerald-100" />
              </div>
              <div>
                <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
                  雅思小幫手
                </h1>
                <p className="text-emerald-100/90 text-xs sm:text-sm font-medium">
                  IELTS 單字 × 測驗 × 模擬考 × AI 作文批改
                </p>
              </div>
            </div>
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-white/15 backdrop-blur rounded-full text-sm font-semibold">
              <Sparkles className="w-4 h-4 text-amber-300" />
              「{quote || MOTIVATIONAL_QUOTES[0]}」
            </div>
          </div>

          {/* 搜尋框 */}
          <div className="relative max-w-xl">
            <Search className="w-4.5 h-4.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-emerald-200" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                if (e.target.value.trim()) setActiveTab("all");
              }}
              placeholder={`搜尋單字或中文釋義（共 ${allWords.length.toLocaleString()} 字）...`}
              className="w-full pl-10 pr-10 py-2.5 bg-white/15 backdrop-blur placeholder-emerald-100/70 text-white rounded-xl border border-white/20 focus:bg-white focus:text-slate-800 focus:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-300 transition text-sm font-medium"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-emerald-200 hover:text-white cursor-pointer"
                title="清除搜尋"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 -mt-0 space-y-6">
        {/* 頁籤列 */}
        <div className="sticky top-0 z-10 bg-[#f6faf7]/90 backdrop-blur pt-4 pb-2 -mx-4 px-4 sm:-mx-6 sm:px-6">
          <div className="flex bg-white p-1.5 rounded-2xl shadow-sm border border-emerald-100 overflow-x-auto">
            {TABS.map((tab) => {
              const badge =
                tab.key === "favorites"
                  ? favorites.length
                  : tab.key === "wrong"
                    ? wrongIds.length
                    : tab.key === "custom"
                      ? customWords.length
                      : null;
              return (
                <button
                  key={tab.key}
                  onClick={() => {
                    setActiveTab(tab.key);
                    setSearchTerm("");
                  }}
                  className={`flex items-center justify-center gap-1.5 flex-1 min-w-fit px-3 py-2.5 rounded-xl text-sm font-bold transition cursor-pointer whitespace-nowrap ${
                    activeTab === tab.key
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "text-slate-500 hover:text-emerald-700 hover:bg-emerald-50"
                  }`}
                >
                  {tab.icon}
                  {tab.label}
                  {badge !== null && badge > 0 && (
                    <span
                      className={`text-[10px] font-bold rounded-full px-1.5 py-px ${
                        activeTab === tab.key
                          ? "bg-white/25 text-white"
                          : "bg-emerald-100 text-emerald-700"
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* ---------- 單字學習（含搜尋結果） ---------- */}
        {activeTab === "all" && (
          <section className="space-y-4">
            {isSearching ? (
              <>
                <p className="text-sm text-slate-500 font-medium">
                  「{searchTerm.trim()}」的搜尋結果：{searchResults.length} 筆
                  {searchResults.length === 24 && "（僅顯示前 24 筆）"}
                </p>
                {searchResults.length === 0 ? (
                  <div className="text-center py-16 bg-white rounded-2xl border border-dashed border-emerald-200">
                    <p className="text-slate-400 font-medium text-sm">
                      找不到符合的單字，換個關鍵字試試？
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {searchResults.map((word) => (
                      <WordCard
                        key={word.id}
                        item={word}
                        isInitialFavorited={favorites.includes(word.id)}
                        onToggleFavorite={handleToggleFavorite}
                        lookupWord={lookupWord}
                        favoritedSenses={favSenses[word.id]}
                        isFavorite={isFavorite}
                        favoriteSensesOf={favoriteSensesOf}
                      />
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                {/* 字庫來源切換 */}
                <div className="bg-white rounded-2xl border border-emerald-100 p-3 shadow-sm">
                  <p className="text-[11px] font-bold text-slate-500 mb-2 px-1">
                    要背哪個字庫？
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {SOURCE_OPTIONS.map((o) => {
                      const count =
                        o.key === "mix"
                          ? builtInWords.length + customWords.length
                          : builtInWords.filter((w) => w.tag === o.key).length;
                      const active = wordSource === o.key;
                      return (
                        <button
                          key={o.key}
                          onClick={() => handleSourceChange(o.key)}
                          title={o.hint}
                          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-bold transition cursor-pointer border-2 ${
                            active
                              ? "bg-emerald-600 border-emerald-600 text-white shadow-sm"
                              : "bg-white border-slate-200 text-slate-600 hover:border-emerald-300 hover:text-emerald-700"
                          }`}
                        >
                          {o.label}
                          <span
                            className={`text-[10.5px] font-semibold rounded-full px-1.5 py-px ${
                              active ? "bg-white/25 text-white" : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {count.toLocaleString()}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-2 px-1">
                    {SOURCE_OPTIONS.find((o) => o.key === wordSource)?.hint}
                    　（搜尋不受此設定影響，一律查全部字庫）
                  </p>
                </div>

                <div className="flex items-center justify-between">
                  <h2 className="font-extrabold text-emerald-900 text-lg">
                    今日精選 10 字
                  </h2>
                  <button
                    onClick={handleRefreshAllTen}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-200 rounded-xl text-xs font-bold text-emerald-700 hover:bg-emerald-50 hover:border-emerald-400 transition shadow-sm cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    換一批（10 字）
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {currentTenWords.map((word) => (
                    <WordCard
                      key={word.id}
                      item={word}
                      isInitialFavorited={favorites.includes(word.id)}
                      onToggleFavorite={handleToggleFavorite}
                        lookupWord={lookupWord}
                        favoritedSenses={favSenses[word.id]}
                        isFavorite={isFavorite}
                        favoriteSensesOf={favoriteSensesOf}
                      onReplaceWord={handleReplaceWord}
                    />
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* ---------- 收藏清單 ---------- */}
        {activeTab === "favorites" && (
          <section>
            {favoritedWords.length === 0 ? (
              <div className="text-center py-16 bg-white rounded-2xl border border-dashed border-emerald-200 space-y-3">
                <BookmarkCheck className="w-12 h-12 text-emerald-200 mx-auto" />
                <p className="text-slate-500 font-medium text-sm">
                  目前還沒有收藏任何單字喔！按卡片上的書籤鈕即可收藏。
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {favoritedWords.map((word) => (
                  <WordCard
                    key={word.id}
                    item={word}
                    isInitialFavorited={true}
                    onToggleFavorite={handleToggleFavorite}
                        lookupWord={lookupWord}
                        favoritedSenses={favSenses[word.id]}
                        isFavorite={isFavorite}
                        favoriteSensesOf={favoriteSensesOf}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* ---------- 錯題本 ---------- */}
        {activeTab === "wrong" && (
          <section className="space-y-4">
            {wrongWords.length === 0 ? (
              <div className="text-center py-16 bg-white rounded-2xl border border-dashed border-emerald-200 space-y-3">
                <BookX className="w-12 h-12 text-emerald-200 mx-auto" />
                <p className="text-slate-500 font-medium text-sm">
                  錯題本是空的——測驗答錯的單字會自動收進這裡。
                </p>
                <button
                  onClick={() => setActiveTab("quiz")}
                  className="text-emerald-600 font-bold text-sm hover:underline cursor-pointer"
                >
                  去做一回測驗 →
                </button>
              </div>
            ) : (
              <>
                <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-amber-800 font-medium">
                    共 {wrongWords.length} 個待複習單字。在測驗中心選「錯題本」來源重新挑戰，答對會自動移出！
                  </p>
                  <button
                    onClick={() => setActiveTab("quiz")}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition cursor-pointer"
                  >
                    挑戰錯題測驗
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {wrongWords.map((word) => (
                    <div key={word.id} className="relative">
                      <WordCard
                        item={word}
                        isInitialFavorited={favorites.includes(word.id)}
                        onToggleFavorite={handleToggleFavorite}
                        lookupWord={lookupWord}
                        favoritedSenses={favSenses[word.id]}
                        isFavorite={isFavorite}
                        favoriteSensesOf={favoriteSensesOf}
                      />
                      <button
                        onClick={() => {
                          removeWrongWord(word.id);
                          setWrongIds((prev) => prev.filter((id) => id !== word.id));
                        }}
                        className="absolute -top-2 -right-2 w-6 h-6 bg-white border border-slate-200 hover:border-red-300 hover:text-red-500 text-slate-400 rounded-full flex items-center justify-center shadow-sm transition cursor-pointer"
                        title="我已學會，從錯題本移除"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* ---------- 測驗中心 ---------- */}
        {activeTab === "quiz" && (
          <Quiz
            allWords={allWords}
            favoriteIds={favorites}
            wrongIds={wrongIds}
            onDataChanged={reloadProgress}
          />
        )}

        {/* ---------- 模擬考 ---------- */}
        {activeTab === "exam" && <MockExam />}

        {/* ---------- 作文批改 ---------- */}
        {activeTab === "essay" && <EssayGrader />}

        {/* ---------- 學習統計 ---------- */}
        {activeTab === "stats" && (
          <Stats
            history={quizHistory}
            favoritesCount={favorites.length}
            wrongCount={wrongIds.length}
            streak={streak}
            totalWords={allWords.length}
          />
        )}

        {/* ---------- 我的字庫（自訂單字） ---------- */}
        {activeTab === "custom" && (
          <CustomWords
            customWords={customWords}
            builtInCount={builtInWords.length}
            onChanged={reloadCustomWords}
          />
        )}
      </div>
    </main>
  );
}
