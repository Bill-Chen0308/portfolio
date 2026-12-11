// localStorage 存取工具：收藏、測驗紀錄、錯題本、學習天數、自訂單字、作文批改歷史、模擬考紀錄
// 所有函式皆需在瀏覽器端呼叫（"use client" 元件內）
import type { GradeResult } from "./grading";

export interface QuizRecord {
  date: string; // ISO 字串
  mode: "choice" | "cloze" | "mixed" | "dictation" | "flashcard";
  source: "all" | "favorites" | "wrong";
  score: number;
  total: number;
  wrongIds: string[];
}

const KEYS = {
  favorites: "ielts_favorites",
  quizHistory: "ielts_quiz_history",
  wrongWords: "ielts_wrong_words",
  activityDays: "ielts_activity_days",
  customWords: "ielts_custom_words",
  essayHistory: "ielts_essay_history",
  examHistory: "ielts_exam_history",
  favoriteSenses: "ielts_favorite_senses",
} as const;

/** 使用者自訂單字（與內建字庫同結構，id 以 custom- 開頭以免衝突） */
export interface CustomWord {
  id: string;
  word: string;
  partOfSpeech?: string;
  definition: string;
  exampleEn?: string;
  exampleZh?: string;
  tag?: string;
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.error(`寫入 ${key} 失敗:`, e);
  }
}

// ---- 收藏 ----
export const loadFavorites = () => readJSON<string[]>(KEYS.favorites, []);
export const saveFavorites = (ids: string[]) => writeJSON(KEYS.favorites, ids);

// ---- 收藏的義項選擇 ----
// 多義字收藏時可只收自己要的義項；key 為單字 id，value 為義項索引陣列。
// 沒有紀錄的收藏（含舊資料）視為「收藏全部義項」，因此與既有收藏完全相容。
export type FavoriteSenses = Record<string, number[]>;

export const loadFavoriteSenses = () =>
  readJSON<FavoriteSenses>(KEYS.favoriteSenses, {});

export function setFavoriteSenses(id: string, senseIdx: number[]) {
  const all = loadFavoriteSenses();
  all[id] = senseIdx;
  writeJSON(KEYS.favoriteSenses, all);
}

export function clearFavoriteSenses(id: string) {
  const all = loadFavoriteSenses();
  delete all[id];
  writeJSON(KEYS.favoriteSenses, all);
}

// ---- 測驗紀錄 ----
export const loadQuizHistory = () => readJSON<QuizRecord[]>(KEYS.quizHistory, []);
export function appendQuizRecord(record: QuizRecord) {
  const history = loadQuizHistory();
  history.push(record);
  writeJSON(KEYS.quizHistory, history);
}

// ---- 錯題本（儲存單字 id）----
export const loadWrongWords = () => readJSON<string[]>(KEYS.wrongWords, []);
export function addWrongWords(ids: string[]) {
  const current = new Set(loadWrongWords());
  ids.forEach((id) => current.add(id));
  writeJSON(KEYS.wrongWords, [...current]);
}
export function removeWrongWord(id: string) {
  writeJSON(
    KEYS.wrongWords,
    loadWrongWords().filter((w) => w !== id)
  );
}
export function removeWrongWords(ids: string[]) {
  const toRemove = new Set(ids);
  writeJSON(
    KEYS.wrongWords,
    loadWrongWords().filter((w) => !toRemove.has(w))
  );
}

// ---- 自訂單字 ----
export const loadCustomWords = () => readJSON<CustomWord[]>(KEYS.customWords, []);

export function addCustomWord(w: Omit<CustomWord, "id" | "tag">): CustomWord {
  const words = loadCustomWords();
  const entry: CustomWord = {
    ...w,
    id: `custom-${Date.now()}-${words.length}`,
    tag: "自訂單字",
  };
  words.push(entry);
  writeJSON(KEYS.customWords, words);
  return entry;
}

export function removeCustomWord(id: string) {
  writeJSON(
    KEYS.customWords,
    loadCustomWords().filter((w) => w.id !== id)
  );
}

/** 批次匯入：接受 JSON 陣列，回傳成功匯入的筆數 */
export function importCustomWords(items: Omit<CustomWord, "id" | "tag">[]): number {
  const words = loadCustomWords();
  const existing = new Set(words.map((w) => w.word.toLowerCase()));
  let added = 0;
  items.forEach((item, i) => {
    if (!item.word || !item.definition) return;
    if (existing.has(item.word.toLowerCase())) return;
    existing.add(item.word.toLowerCase());
    words.push({
      ...item,
      id: `custom-${Date.now()}-${words.length + i}`,
      tag: "自訂單字",
    });
    added++;
  });
  writeJSON(KEYS.customWords, words);
  return added;
}

// ---- 學習天數（打卡 + 連續天數）----
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export function logActivityToday() {
  const days = readJSON<string[]>(KEYS.activityDays, []);
  const today = todayStr();
  if (!days.includes(today)) {
    days.push(today);
    writeJSON(KEYS.activityDays, days);
  }
}

export const loadActivityDays = () => readJSON<string[]>(KEYS.activityDays, []);

/** 計算到今天為止的連續學習天數 */
export function currentStreak(): number {
  const days = new Set(loadActivityDays());
  let streak = 0;
  const cursor = new Date();
  // 今天沒打卡則從昨天起算
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
  if (!days.has(fmt(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (days.has(fmt(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

// ---- 作文批改歷史（只存結果，不存圖片；最多保留 20 筆）----

export interface EssayRecord {
  id: string;
  date: string;
  taskType: "task1" | "task2";
  question: string;
  result: GradeResult;
}

export const loadEssayHistory = () => readJSON<EssayRecord[]>(KEYS.essayHistory, []);

export function appendEssayRecord(record: Omit<EssayRecord, "id">): EssayRecord {
  const entry: EssayRecord = { ...record, id: `essay-${Date.now()}` };
  const history = [entry, ...loadEssayHistory()].slice(0, 20);
  writeJSON(KEYS.essayHistory, history);
  return entry;
}

export function removeEssayRecord(id: string) {
  writeJSON(
    KEYS.essayHistory,
    loadEssayHistory().filter((r) => r.id !== id)
  );
}

// ---- 寫作模擬考紀錄（最多保留 20 筆）----

export interface ExamTaskResult {
  taskType: "task1" | "task2";
  questionId: string;
  question: string;
  /** Task 1 的文字化圖表數據（Task 2 為空） */
  data?: string;
  answer: string;
  wordCount: number;
  /** 該篇的批改結果；若批改失敗則為 null */
  result: GradeResult | null;
  error?: string;
}

export interface ExamRecord {
  id: string;
  date: string;
  mode: "full" | "task1" | "task2";
  /** 實際作答總秒數 */
  elapsedSec: number;
  tasks: ExamTaskResult[];
  /** 加權總分：Task 1 占 1/3、Task 2 占 2/3；單項考試即該項分數 */
  overallBand: number | null;
}

export const loadExamHistory = () => readJSON<ExamRecord[]>(KEYS.examHistory, []);

export function appendExamRecord(record: Omit<ExamRecord, "id">): ExamRecord {
  const entry: ExamRecord = { ...record, id: `exam-${Date.now()}` };
  const history = [entry, ...loadExamHistory()].slice(0, 20);
  writeJSON(KEYS.examHistory, history);
  return entry;
}

export function removeExamRecord(id: string) {
  writeJSON(
    KEYS.examHistory,
    loadExamHistory().filter((r) => r.id !== id)
  );
}
