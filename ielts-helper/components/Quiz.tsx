"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { WordItem, findWordIndex } from "@/components/WordCard";
import {
  appendQuizRecord,
  addWrongWords,
  removeWrongWords,
  logActivityToday,
  QuizRecord,
} from "@/lib/storage";
import {
  CheckCircle2,
  XCircle,
  Trophy,
  ListChecks,
  PenLine,
  Shuffle,
  ChevronRight,
  RotateCcw,
  Volume2,
  BookOpenCheck,
  Headphones,
  Eye,
  ClipboardCheck,
  Layers,
  ThumbsUp,
  HelpCircle,
} from "lucide-react";

type QuizMode = "cloze" | "choice" | "mixed" | "dictation" | "flashcard";
type QuizSource = "all" | "favorites" | "wrong";

interface Question {
  type: "choice" | "cloze";
  word: WordItem;
  /** 題幹：choice 為單字本身；cloze 為挖空後例句 */
  prompt: string;
  /** 選項文字（choice 為中文釋義、cloze 為英文單字） */
  options: string[];
  answerIndex: number;
}

interface QuizProps {
  allWords: WordItem[];
  favoriteIds: string[];
  wrongIds: string[];
  /** 測驗結束、錯題本變動後通知父層重新載入 */
  onDataChanged: () => void;
}

const QUIZ_SIZE = 10;
const OPTION_LABELS = ["A", "B", "C", "D"];

/**
 * 測驗用的單字：完整保留片語（如 return ticket、be engrossed in）。
 * 若只取第一個字，挖空題會變成「Your ______ statement」而答案卻是 personal。
 */
const pureWordOf = (w: WordItem) => (w.pureWord || w.word).trim();

const hasRealExample = (w: WordItem) =>
  !!w.exampleEn &&
  !w.exampleEn.startsWith("Understanding the concept of") &&
  findWordIndex(w.exampleEn, pureWordOf(w)) !== -1;

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 朗讀英文（回傳 Promise 以便串接） */
function speakAsync(text: string, rate = 0.8): Promise<void> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = rate;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
  });
}

/** 從題庫挑選與 target 不同、釋義不重複的干擾項（優先同詞性） */
function pickDistractors(target: WordItem, pool: WordItem[], count: number): WordItem[] {
  const samePos = shuffle(
    pool.filter(
      (w) =>
        w.id !== target.id &&
        w.definition !== target.definition &&
        w.partOfSpeech === target.partOfSpeech
    )
  );
  const others = shuffle(
    pool.filter(
      (w) =>
        w.id !== target.id &&
        w.definition !== target.definition &&
        w.partOfSpeech !== target.partOfSpeech
    )
  );
  const picked: WordItem[] = [];
  const seen = new Set<string>([target.definition || ""]);
  for (const w of [...samePos, ...others]) {
    if (picked.length >= count) break;
    if (seen.has(w.definition || "")) continue;
    seen.add(w.definition || "");
    picked.push(w);
  }
  return picked;
}

function makeChoiceQuestion(word: WordItem, distractorPool: WordItem[]): Question | null {
  const distractors = pickDistractors(word, distractorPool, 3);
  if (distractors.length < 3 || !word.definition) return null;
  const options = shuffle([word, ...distractors]);
  return {
    type: "choice",
    word,
    prompt: pureWordOf(word),
    options: options.map((w) => w.definition || ""),
    answerIndex: options.findIndex((w) => w.id === word.id),
  };
}

function makeClozeQuestion(word: WordItem, distractorPool: WordItem[]): Question | null {
  if (!hasRealExample(word)) return null;
  const pure = pureWordOf(word);
  const sentence = word.exampleEn!;
  const idx = findWordIndex(sentence, pure);
  if (idx === -1) return null;
  const blanked =
    sentence.slice(0, idx) + "______" + sentence.slice(idx + pure.length);
  const distractors = pickDistractors(word, distractorPool, 3);
  if (distractors.length < 3) return null;
  const options = shuffle([word, ...distractors]);
  return {
    type: "cloze",
    word,
    prompt: blanked,
    options: options.map((w) => pureWordOf(w)),
    answerIndex: options.findIndex((w) => w.id === word.id),
  };
}

function buildQuiz(
  mode: Exclude<QuizMode, "dictation" | "flashcard">,
  pool: WordItem[],
  distractorPool: WordItem[]
): Question[] {
  const candidates = shuffle(
    mode === "cloze" ? pool.filter(hasRealExample) : pool
  );
  const questions: Question[] = [];
  for (const word of candidates) {
    if (questions.length >= QUIZ_SIZE) break;
    let type: "choice" | "cloze";
    if (mode === "mixed") {
      type =
        hasRealExample(word) && Math.random() < 0.5 ? "cloze" : "choice";
    } else {
      type = mode;
    }
    const q =
      type === "cloze"
        ? makeClozeQuestion(word, distractorPool) ??
          makeChoiceQuestion(word, distractorPool)
        : makeChoiceQuestion(word, distractorPool);
    if (q) questions.push(q);
  }
  return questions;
}

export default function Quiz({ allWords, favoriteIds, wrongIds, onDataChanged }: QuizProps) {
  const [stage, setStage] = useState<"setup" | "playing" | "dictating" | "reviewing" | "flashing" | "result">("setup");
  const [mode, setMode] = useState<QuizMode>("cloze");
  const [source, setSource] = useState<QuizSource>("all");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [answers, setAnswers] = useState<boolean[]>([]);
  const [wrongThisRound, setWrongThisRound] = useState<WordItem[]>([]);

  // 聽寫模式狀態
  const [dictWords, setDictWords] = useState<WordItem[]>([]);
  const [dictIdx, setDictIdx] = useState(0);
  const [dictPlays, setDictPlays] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [dictMarks, setDictMarks] = useState<(boolean | null)[]>([]);
  const speakTokenRef = useRef(0);

  // 單字卡模式狀態
  const [flashWords, setFlashWords] = useState<WordItem[]>([]);
  const [flashIdx, setFlashIdx] = useState(0);
  const [flashRevealed, setFlashRevealed] = useState(false);
  const [flashMarks, setFlashMarks] = useState<boolean[]>([]);

  const favoriteWords = useMemo(
    () => allWords.filter((w) => favoriteIds.includes(w.id)),
    [allWords, favoriteIds]
  );
  const wrongWords = useMemo(
    () => allWords.filter((w) => wrongIds.includes(w.id)),
    [allWords, wrongIds]
  );

  const poolFor = (s: QuizSource) =>
    s === "all" ? allWords : s === "favorites" ? favoriteWords : wrongWords;

  const clozeReady = useMemo(
    () => allWords.filter(hasRealExample).length >= 4,
    [allWords]
  );

  const sourceOptions: { key: QuizSource; label: string; count: number; hint: string }[] = [
    { key: "all", label: "全部單字", count: allWords.length, hint: "從完整字庫出題" },
    { key: "favorites", label: "收藏單字", count: favoriteWords.length, hint: "只考你收藏的字" },
    { key: "wrong", label: "錯題本", count: wrongWords.length, hint: "複習之前答錯的字" },
  ];

  const modeOptions: { key: QuizMode; label: string; icon: React.ReactNode; desc: string; disabled?: boolean }[] = [
    { key: "cloze", label: "例句挖空", icon: <PenLine className="w-5 h-5" />, desc: "英文句子挖空，從四個單字選出正確答案", disabled: !clozeReady },
    { key: "dictation", label: "聽寫測驗", icon: <Headphones className="w-5 h-5" />, desc: "AI 唸單字、你寫在紙上，最後對答案訂正" },
    { key: "flashcard", label: "單字卡自測", icon: <Layers className="w-5 h-5" />, desc: "一次一個單字：按記得或不記得後翻出中文對照，記錯可補加錯題本" },
    { key: "choice", label: "單字選擇題", icon: <ListChecks className="w-5 h-5" />, desc: "看英文單字，選出正確中文釋義" },
    { key: "mixed", label: "混合模式", icon: <Shuffle className="w-5 h-5" />, desc: "挖空與選擇題隨機出現", disabled: !clozeReady },
  ];

  const selectedPool = poolFor(source);
  const singleWordMode = mode === "dictation" || mode === "flashcard";
  const poolTooSmall = selectedPool.length < (singleWordMode ? 1 : 4);

  /* ---------- 聽寫：朗讀目前的字（唸兩次，中間停頓） ---------- */
  const playDictWord = async (word: WordItem) => {
    const token = ++speakTokenRef.current;
    window.speechSynthesis?.cancel();
    setSpeaking(true);
    await speakAsync(pureWordOf(word), 0.75);
    if (token !== speakTokenRef.current) return;
    await new Promise((r) => setTimeout(r, 900));
    if (token !== speakTokenRef.current) return;
    await speakAsync(pureWordOf(word), 0.75);
    if (token === speakTokenRef.current) setSpeaking(false);
    setDictPlays((n) => n + 1);
  };

  // 進入每一題時自動朗讀
  useEffect(() => {
    if (stage !== "dictating" || dictWords.length === 0) return;
    setDictPlays(0);
    const timer = setTimeout(() => playDictWord(dictWords[dictIdx]), 400);
    return () => {
      clearTimeout(timer);
      speakTokenRef.current++;
      window.speechSynthesis?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, dictIdx, dictWords]);

  const handleStart = () => {
    if (mode === "flashcard") {
      const words = shuffle(selectedPool).slice(0, QUIZ_SIZE);
      if (words.length === 0) return;
      setFlashWords(words);
      setFlashIdx(0);
      setFlashRevealed(false);
      setFlashMarks([]);
      setWrongThisRound([]);
      setStage("flashing");
      return;
    }
    if (mode === "dictation") {
      const words = shuffle(selectedPool).slice(0, QUIZ_SIZE);
      if (words.length === 0) return;
      setDictWords(words);
      setDictIdx(0);
      setDictMarks(Array(words.length).fill(null));
      setWrongThisRound([]);
      setStage("dictating");
      return;
    }
    const qs = buildQuiz(mode, selectedPool, allWords);
    if (qs.length === 0) return;
    setQuestions(qs);
    setCurrentIdx(0);
    setSelected(null);
    setAnswers([]);
    setWrongThisRound([]);
    setStage("playing");
  };

  const handleSelect = (idx: number) => {
    if (selected !== null) return; // 已作答
    setSelected(idx);
    const q = questions[currentIdx];
    const correct = idx === q.answerIndex;
    setAnswers((prev) => [...prev, correct]);
    if (!correct) {
      setWrongThisRound((prev) => [...prev, q.word]);
    }
  };

  const recordAndFinish = (
    quizMode: QuizMode,
    total: number,
    wrongList: WordItem[],
    correctIds: string[]
  ) => {
    const record: QuizRecord = {
      date: new Date().toISOString(),
      mode: quizMode,
      source,
      score: total - wrongList.length,
      total,
      wrongIds: wrongList.map((w) => w.id),
    };
    appendQuizRecord(record);
    logActivityToday();
    // 答錯的加入錯題本；錯題本模式下答對的移出
    if (wrongList.length > 0) addWrongWords(wrongList.map((w) => w.id));
    if (source === "wrong" && correctIds.length > 0) removeWrongWords(correctIds);
    onDataChanged();
    setWrongThisRound(wrongList);
    setStage("result");
  };

  const finishQuiz = (wrongList: WordItem[]) => {
    const correctIds = questions
      .filter((q) => !wrongList.some((w) => w.id === q.word.id))
      .map((q) => q.word.id);
    recordAndFinish(mode, questions.length, wrongList, correctIds);
  };

  const handleNext = () => {
    if (currentIdx + 1 >= questions.length) {
      finishQuiz(wrongThisRound);
    } else {
      setCurrentIdx((i) => i + 1);
      setSelected(null);
    }
  };

  const finishFlashcards = (marks: boolean[]) => {
    const wrongList = flashWords.filter((_, i) => !marks[i]);
    const correctIds = flashWords.filter((_, i) => marks[i]).map((w) => w.id);
    recordAndFinish("flashcard", flashWords.length, wrongList, correctIds);
  };

  const advanceFlash = (marks: boolean[]) => {
    if (flashIdx + 1 >= flashWords.length) {
      finishFlashcards(marks);
    } else {
      setFlashIdx((i) => i + 1);
      setFlashRevealed(false);
    }
  };

  /** 單字卡：不論記得或不記得都先翻出答案；記得(pass=true) 不進錯題本 */
  const handleFlashMark = (pass: boolean) => {
    setFlashMarks((m) => [...m, pass]);
    setFlashRevealed(true);
  };

  /** 翻出答案後發現其實記錯了 → 改標為不記得（會進錯題本） */
  const markCurrentAsWrong = () => {
    setFlashMarks((m) => m.map((v, i) => (i === flashIdx ? false : v)));
  };

  const finishDictation = () => {
    const wrongList = dictWords.filter((_, i) => dictMarks[i] !== true);
    const correctIds = dictWords.filter((_, i) => dictMarks[i] === true).map((w) => w.id);
    recordAndFinish("dictation", dictWords.length, wrongList, correctIds);
  };

  const speak = (text: string) => {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-US";
      u.rate = 0.8;
      window.speechSynthesis.speak(u);
    }
  };

  /* ---------- 設定畫面 ---------- */
  if (stage === "setup") {
    return (
      <div className="space-y-6 animate-pop-in">
        <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-6 text-white shadow-md">
          <div className="flex items-center gap-2.5">
            <Trophy className="w-6 h-6 text-amber-300" />
            <h2 className="text-xl font-extrabold tracking-wide">單字測驗中心</h2>
          </div>
          <p className="text-emerald-50/90 text-sm mt-1.5">
            每回合 {QUIZ_SIZE} 題，作答後立即看解答，成績會自動記錄到「學習統計」。
          </p>
        </div>

        {/* 題型選擇 */}
        <div>
          <h3 className="text-sm font-bold text-emerald-900 mb-2.5">選擇題型</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {modeOptions.map((m) => (
              <button
                key={m.key}
                disabled={m.disabled}
                onClick={() => setMode(m.key)}
                className={`text-left p-4 rounded-xl border-2 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  mode === m.key
                    ? "border-emerald-500 bg-emerald-50 shadow-sm"
                    : "border-slate-200 bg-white hover:border-emerald-300"
                }`}
              >
                <div
                  className={`flex items-center gap-2 font-bold ${
                    mode === m.key ? "text-emerald-700" : "text-slate-700"
                  }`}
                >
                  {m.icon}
                  {m.label}
                </div>
                <p className="text-xs text-slate-500 mt-1.5">{m.desc}</p>
                {m.disabled && (
                  <p className="text-[11px] text-amber-600 mt-1">例句資料不足，暫無法使用</p>
                )}
              </button>
            ))}
          </div>
        </div>

        {mode === "dictation" && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800 flex gap-2.5">
            <ClipboardCheck className="w-5 h-5 shrink-0 text-amber-500" />
            <div>
              <strong>聽寫流程：</strong>請先準備紙筆。每個單字會朗讀兩次，聽完寫在紙上後按「下一個」；{QUIZ_SIZE} 個字唸完後會公布答案，
              請對照自己的紙本逐題勾選「寫對／寫錯」，寫錯的字會自動收進錯題本。
            </div>
          </div>
        )}

        {/* 題庫來源 */}
        <div>
          <h3 className="text-sm font-bold text-emerald-900 mb-2.5">題庫來源</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {sourceOptions.map((s) => {
              const disabled = s.count < (singleWordMode ? 1 : 4);
              return (
                <button
                  key={s.key}
                  disabled={disabled}
                  onClick={() => setSource(s.key)}
                  className={`text-left p-4 rounded-xl border-2 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    source === s.key
                      ? "border-emerald-500 bg-emerald-50 shadow-sm"
                      : "border-slate-200 bg-white hover:border-emerald-300"
                  }`}
                >
                  <div
                    className={`font-bold flex items-center justify-between ${
                      source === s.key ? "text-emerald-700" : "text-slate-700"
                    }`}
                  >
                    {s.label}
                    <span className="text-xs font-semibold bg-white border border-slate-200 rounded-full px-2 py-0.5 text-slate-500">
                      {s.count} 字
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1.5">
                    {disabled
                      ? singleWordMode
                        ? "沒有單字可出題"
                        : "至少需要 4 個單字才能出題"
                      : s.hint}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <button
          onClick={handleStart}
          disabled={poolTooSmall}
          className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-extrabold text-lg rounded-xl shadow-md hover:shadow-lg transition cursor-pointer flex items-center justify-center gap-2"
        >
          開始測驗
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>
    );
  }

  /* ---------- 單字卡自測 ---------- */
  if (stage === "flashing") {
    const w = flashWords[flashIdx];
    const passCount = flashMarks.filter(Boolean).length;
    const isLast = flashIdx + 1 >= flashWords.length;
    const currentPassed = flashMarks[flashIdx] === true;
    return (
      <div className="space-y-5 animate-pop-in" key={`f-${flashIdx}`}>
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs font-semibold text-slate-500">
            <span>
              第 {flashIdx + 1} / {flashWords.length} 張
              <span className="ml-2 text-emerald-600">單字卡</span>
            </span>
            <span>已記得：{passCount}</span>
          </div>
          <div className="h-2 bg-emerald-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-300"
              style={{ width: `${((flashIdx + (flashRevealed ? 1 : 0)) / flashWords.length) * 100}%` }}
            />
          </div>
        </div>

        {/* 卡片 */}
        <div
          className={`bg-white rounded-2xl border-2 shadow-sm p-8 text-center min-h-[260px] flex flex-col items-center justify-center gap-3 transition ${
            !flashRevealed
              ? "border-emerald-100"
              : currentPassed
                ? "border-emerald-300 bg-emerald-50/40"
                : "border-red-200 bg-red-50/30"
          }`}
        >
          <div className="flex items-center gap-3">
            <h3 className="text-4xl sm:text-5xl font-extrabold text-emerald-950 tracking-tight">
              {pureWordOf(w)}
            </h3>
            <button
              onClick={() => speak(pureWordOf(w))}
              className="p-2 text-emerald-600 hover:bg-emerald-50 rounded-full transition cursor-pointer"
              title="發音"
            >
              <Volume2 className="w-6 h-6" />
            </button>
          </div>
          {w.partOfSpeech && (
            <span className="text-base font-semibold text-emerald-600 font-mono">{w.partOfSpeech}</span>
          )}

          {flashRevealed ? (
            <div className="mt-2 space-y-2 animate-pop-in w-full">
              <p className={`text-xl font-bold ${currentPassed ? "text-emerald-700" : "text-red-700"}`}>
                {w.definition}
              </p>
              {hasRealExample(w) && (
                <div
                  className={`text-sm text-slate-600 bg-white/70 border rounded-xl px-4 py-3 text-left ${
                    currentPassed ? "border-emerald-100" : "border-red-100"
                  }`}
                >
                  <p className="italic">{w.exampleEn}</p>
                  {w.exampleZh && <p className="text-slate-500 text-xs mt-1">{w.exampleZh}</p>}
                </div>
              )}
              {currentPassed ? (
                <p className="text-xs text-emerald-600 font-semibold">對照一下——真的記對了嗎？</p>
              ) : (
                <p className="text-xs text-red-500 font-semibold">已加入錯題本，記下來再往下！</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-400 mt-2">你記得這個字的意思嗎？</p>
          )}
        </div>

        {/* 兩個按鈕 / 翻開後 */}
        {flashRevealed ? (
          <div className="space-y-2.5">
            {currentPassed && (
              <button
                onClick={markCurrentAsWrong}
                className="w-full py-3 bg-white border-2 border-amber-300 hover:border-amber-400 hover:bg-amber-50 text-amber-700 font-bold rounded-xl transition cursor-pointer flex items-center justify-center gap-2"
              >
                <BookOpenCheck className="w-5 h-5" />
                其實記錯了，加入錯題本
              </button>
            )}
            <button
              onClick={() => advanceFlash(flashMarks)}
              className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-lg rounded-xl transition cursor-pointer flex items-center justify-center gap-2"
            >
              {isLast ? "查看成績" : "下一張"}
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => handleFlashMark(false)}
              className="py-4 bg-white border-2 border-red-200 hover:border-red-400 hover:bg-red-50 text-red-600 font-extrabold text-lg rounded-xl transition cursor-pointer flex items-center justify-center gap-2"
            >
              <HelpCircle className="w-5 h-5" />
              不記得
            </button>
            <button
              onClick={() => handleFlashMark(true)}
              className="py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-lg rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-2"
            >
              <ThumbsUp className="w-5 h-5" />
              記得，Pass
            </button>
          </div>
        )}
      </div>
    );
  }

  /* ---------- 聽寫：朗讀階段 ---------- */
  if (stage === "dictating") {
    const w = dictWords[dictIdx];
    const isLast = dictIdx + 1 >= dictWords.length;
    return (
      <div className="space-y-5 animate-pop-in" key={`d-${dictIdx}`}>
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs font-semibold text-slate-500">
            <span>
              第 {dictIdx + 1} / {dictWords.length} 題
              <span className="ml-2 text-emerald-600">聽寫</span>
            </span>
            <span>已播放 {dictPlays} 次</span>
          </div>
          <div className="h-2 bg-emerald-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-300"
              style={{ width: `${((dictIdx + 1) / dictWords.length) * 100}%` }}
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-100 shadow-sm p-8 text-center space-y-5">
          <p className="text-sm font-semibold text-slate-500">請仔細聽，把聽到的單字寫在紙上</p>
          <button
            onClick={() => playDictWord(w)}
            className={`mx-auto w-28 h-28 rounded-full flex items-center justify-center transition cursor-pointer shadow-lg ${
              speaking
                ? "bg-emerald-500 text-white animate-pulse"
                : "bg-emerald-600 hover:bg-emerald-700 text-white hover:scale-105"
            }`}
            title="再聽一次"
          >
            <Volume2 className="w-12 h-12" />
          </button>
          <p className="text-xs text-slate-400">
            {speaking ? "朗讀中…" : "點擊喇叭可重複播放，不限次數"}
          </p>
          {w.partOfSpeech && (
            <p className="text-sm text-slate-500">
              提示：詞性 <span className="font-mono font-semibold text-emerald-600">{w.partOfSpeech}</span>
            </p>
          )}
        </div>

        <button
          onClick={() => {
            speakTokenRef.current++;
            window.speechSynthesis?.cancel();
            if (isLast) {
              setStage("reviewing");
            } else {
              setDictIdx((i) => i + 1);
            }
          }}
          className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition cursor-pointer flex items-center justify-center gap-2"
        >
          {isLast ? (
            <>
              <Eye className="w-5 h-5" />
              全部寫完，公布答案
            </>
          ) : (
            <>
              下一個
              <ChevronRight className="w-5 h-5" />
            </>
          )}
        </button>
      </div>
    );
  }

  /* ---------- 聽寫：對答案訂正 ---------- */
  if (stage === "reviewing") {
    const marked = dictMarks.filter((m) => m !== null).length;
    const allMarked = marked === dictWords.length;
    const correctCount = dictMarks.filter((m) => m === true).length;
    return (
      <div className="space-y-5 animate-pop-in">
        <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-5 text-white shadow-md">
          <h2 className="text-lg font-extrabold flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-amber-300" />
            對答案訂正
          </h2>
          <p className="text-emerald-50/90 text-sm mt-1">
            對照你的紙本，逐題勾選寫對或寫錯（拼字必須完全正確才算對）。已勾 {marked} / {dictWords.length}
          </p>
        </div>

        <ol className="space-y-2.5">
          {dictWords.map((w, i) => {
            const mark = dictMarks[i];
            return (
              <li
                key={w.id}
                className={`bg-white rounded-xl border-2 p-4 flex flex-wrap items-center gap-3 transition ${
                  mark === true
                    ? "border-emerald-400 bg-emerald-50/50"
                    : mark === false
                      ? "border-red-300 bg-red-50/50"
                      : "border-slate-200"
                }`}
              >
                <span className="w-7 h-7 shrink-0 rounded-full bg-slate-100 text-slate-500 text-sm font-bold flex items-center justify-center">
                  {i + 1}
                </span>
                <div className="flex-1 min-w-[160px]">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-xl font-extrabold text-emerald-950 tracking-tight">{pureWordOf(w)}</span>
                    {w.partOfSpeech && (
                      <span className="text-xs font-mono text-emerald-600">{w.partOfSpeech}</span>
                    )}
                    <button
                      onClick={() => speak(pureWordOf(w))}
                      className="p-1 text-emerald-600 hover:bg-emerald-50 rounded-full cursor-pointer"
                      title="再聽一次"
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-sm text-slate-600">{w.definition}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setDictMarks((m) => m.map((v, j) => (j === i ? true : v)))}
                    className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-bold border-2 transition cursor-pointer ${
                      mark === true
                        ? "bg-emerald-500 border-emerald-500 text-white"
                        : "bg-white border-slate-200 text-slate-500 hover:border-emerald-400 hover:text-emerald-700"
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    寫對
                  </button>
                  <button
                    onClick={() => setDictMarks((m) => m.map((v, j) => (j === i ? false : v)))}
                    className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-bold border-2 transition cursor-pointer ${
                      mark === false
                        ? "bg-red-400 border-red-400 text-white"
                        : "bg-white border-slate-200 text-slate-500 hover:border-red-300 hover:text-red-600"
                    }`}
                  >
                    <XCircle className="w-4 h-4" />
                    寫錯
                  </button>
                </div>
              </li>
            );
          })}
        </ol>

        <button
          onClick={finishDictation}
          disabled={!allMarked}
          className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-extrabold text-lg rounded-xl shadow-md transition cursor-pointer"
        >
          {allMarked ? `完成訂正（${correctCount} / ${dictWords.length} 正確）` : "請先勾選所有題目"}
        </button>
      </div>
    );
  }

  /* ---------- 作答畫面（選擇 / 挖空） ---------- */
  if (stage === "playing") {
    const q = questions[currentIdx];
    const progress = ((currentIdx + (selected !== null ? 1 : 0)) / questions.length) * 100;
    const currentScore = answers.filter(Boolean).length;

    return (
      <div className="space-y-5 animate-pop-in" key={currentIdx}>
        {/* 進度列 */}
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs font-semibold text-slate-500">
            <span>
              第 {currentIdx + 1} / {questions.length} 題
              <span className="ml-2 text-emerald-600">
                {q.type === "choice" ? "選擇題" : "例句挖空"}
              </span>
            </span>
            <span>目前得分：{currentScore}</span>
          </div>
          <div className="h-2 bg-emerald-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-full transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        {/* 題目卡 */}
        <div className="bg-white rounded-2xl border border-emerald-100 shadow-sm p-6 space-y-1">
          {q.type === "choice" ? (
            <>
              <p className="text-xs font-semibold text-slate-400">請選出正確的中文釋義</p>
              <div className="flex items-center gap-3">
                <h3 className="text-3xl font-extrabold text-emerald-950 tracking-tight">
                  {q.prompt}
                </h3>
                {q.word.partOfSpeech && (
                  <span className="text-base font-semibold text-emerald-600 font-mono">
                    {q.word.partOfSpeech}
                  </span>
                )}
                <button
                  onClick={() => speak(q.prompt)}
                  className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-full transition cursor-pointer"
                  title="發音"
                >
                  <Volume2 className="w-5 h-5" />
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs font-semibold text-slate-400">
                請選出最適合填入空格的單字
                {q.word.partOfSpeech && (
                  <span className="ml-2 text-emerald-600 font-mono">{q.word.partOfSpeech}</span>
                )}
              </p>
              <p className="text-lg text-slate-800 leading-relaxed font-medium italic">
                {q.prompt}
              </p>
              {selected !== null && q.word.exampleZh && (
                <p className="text-sm text-slate-500 pt-1">{q.word.exampleZh}</p>
              )}
            </>
          )}
        </div>

        {/* 選項 */}
        <div className="grid grid-cols-1 gap-2.5">
          {q.options.map((opt, idx) => {
            const isAnswer = idx === q.answerIndex;
            const isPicked = idx === selected;
            let style =
              "border-slate-200 bg-white hover:border-emerald-400 hover:bg-emerald-50/50";
            if (selected !== null) {
              if (isAnswer) style = "border-emerald-500 bg-emerald-50";
              else if (isPicked) style = "border-red-400 bg-red-50";
              else style = "border-slate-200 bg-white opacity-60";
            }
            return (
              <button
                key={idx}
                onClick={() => handleSelect(idx)}
                disabled={selected !== null}
                className={`flex items-center gap-3 text-left px-4 py-3.5 rounded-xl border-2 transition cursor-pointer disabled:cursor-default ${style}`}
              >
                <span
                  className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-sm font-bold ${
                    selected !== null && isAnswer
                      ? "bg-emerald-500 text-white"
                      : selected !== null && isPicked
                        ? "bg-red-400 text-white"
                        : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {OPTION_LABELS[idx]}
                </span>
                <span className="text-[15px] font-medium text-slate-800 leading-snug">
                  {opt}
                </span>
                {selected !== null && isAnswer && (
                  <CheckCircle2 className="w-5 h-5 text-emerald-500 ml-auto shrink-0" />
                )}
                {selected !== null && isPicked && !isAnswer && (
                  <XCircle className="w-5 h-5 text-red-400 ml-auto shrink-0" />
                )}
              </button>
            );
          })}
        </div>

        {/* 作答後解析與下一題 */}
        {selected !== null && (
          <div className="space-y-3 animate-pop-in">
            <div
              className={`rounded-xl px-4 py-3 text-sm font-medium border ${
                selected === q.answerIndex
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-red-50 border-red-200 text-red-700"
              }`}
            >
              {selected === q.answerIndex ? "答對了！" : "答錯了，已加入錯題本。"}
              <span className="block mt-1 text-slate-600">
                <strong className="text-emerald-900">{pureWordOf(q.word)}</strong>
                {q.word.partOfSpeech ? ` ${q.word.partOfSpeech}` : ""} — {q.word.definition}
              </span>
            </div>
            <button
              onClick={handleNext}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition cursor-pointer flex items-center justify-center gap-2"
            >
              {currentIdx + 1 >= questions.length ? "查看成績" : "下一題"}
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>
    );
  }

  /* ---------- 結果畫面 ---------- */
  const total =
    mode === "dictation" ? dictWords.length : mode === "flashcard" ? flashWords.length : questions.length;
  const score = total - wrongThisRound.length;
  const pct = total === 0 ? 0 : Math.round((score / total) * 100);
  const verdict =
    pct >= 90
      ? "太強了！保持這個水準！"
      : pct >= 70
        ? "表現不錯，再接再厲！"
        : pct >= 50
          ? "有進步空間，錯題本等你複習！"
          : "別氣餒，多刷幾輪就會進步！";

  return (
    <div className="space-y-6 animate-pop-in">
      <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-8 text-white text-center shadow-md space-y-2">
        <Trophy className="w-10 h-10 text-amber-300 mx-auto" />
        <p className="text-emerald-100 text-sm font-semibold">
          本回合成績{mode === "dictation" ? "（聽寫）" : mode === "flashcard" ? "（單字卡）" : ""}
        </p>
        <p className="text-5xl font-black tracking-tight">
          {score}
          <span className="text-2xl font-bold text-emerald-200"> / {total}</span>
        </p>
        <p className="text-emerald-50 font-medium">{verdict}</p>
      </div>

      {wrongThisRound.length > 0 && (
        <div className="bg-white rounded-2xl border border-red-100 p-5 space-y-3">
          <h3 className="font-bold text-red-600 flex items-center gap-2">
            <BookOpenCheck className="w-5 h-5" />
            本回合{mode === "dictation" ? "寫錯" : mode === "flashcard" ? "不記得" : "答錯"}的單字（已存入錯題本）
          </h3>
          <ul className="space-y-2.5">
            {wrongThisRound.map((w) => (
              <li key={w.id} className="border-b border-slate-100 pb-2.5 last:border-0 last:pb-0">
                <div className="flex items-baseline gap-2">
                  <strong className="text-emerald-950">{pureWordOf(w)}</strong>
                  <span className="text-xs text-emerald-600 font-mono">{w.partOfSpeech}</span>
                  <button
                    onClick={() => speak(pureWordOf(w))}
                    className="p-0.5 text-emerald-600 hover:bg-emerald-50 rounded-full cursor-pointer"
                    title="發音"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-sm text-slate-600">{w.definition}</p>
                {hasRealExample(w) && (
                  <p className="text-xs text-slate-400 italic mt-0.5">{w.exampleEn}</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <button
          onClick={handleStart}
          className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition cursor-pointer flex items-center justify-center gap-2"
        >
          <RotateCcw className="w-4 h-4" />
          再測一回
        </button>
        <button
          onClick={() => setStage("setup")}
          className="flex-1 py-3 bg-white border-2 border-emerald-200 hover:border-emerald-400 text-emerald-700 font-bold rounded-xl transition cursor-pointer"
        >
          回測驗設定
        </button>
      </div>
    </div>
  );
}
