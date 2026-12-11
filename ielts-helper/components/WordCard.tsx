"use client";

import React, { useState } from "react";
import {
  Volume2,
  Bookmark,
  RefreshCw,
  Quote,
  Repeat2,
  ChevronDown,
  ChevronUp,
  Check,
  X,
} from "lucide-react";
import { splitSenses, formatSenses, Sense } from "@/lib/senses";

export interface WordItem {
  id: string;
  word: string;
  pureWord?: string;
  partOfSpeech?: string;
  definition?: string;
  displayHeader?: string;
  exampleEn?: string;
  exampleZh?: string;
  tag?: string;
  /** 聽力高頻字的主題分類 */
  topic?: string;
  /** 同義字群，雅思同義替換用 */
  synonyms?: string[];
  /** 該同義字群的中文概念 */
  synonymGroup?: string;
}

interface WordCardProps {
  item: WordItem;
  isInitialFavorited: boolean;
  onToggleFavorite: (id: string, isFav: boolean, senseIdx?: number[]) => void;
  /** 已收藏的義項索引；undefined 代表收藏全部義項 */
  favoritedSenses?: number[];
  onReplaceWord?: (id: string) => void;
  /** 依單字查字庫，用來顯示同義字的釋義與例句 */
  lookupWord?: (word: string) => WordItem | undefined;
  /** 查任一 id 是否已收藏（同義字逐字收藏用） */
  isFavorite?: (id: string) => boolean;
  /** 查任一 id 已收藏的義項（同義字逐字收藏用） */
  favoriteSensesOf?: (id: string) => number[] | undefined;
}

/**
 * 在句子中找出單字／片語的位置，優先取「完整單字邊界」的那一個，
 * 避免像 as 比對到 was、for 比對到 foreign。
 */
export function findWordIndex(sentence: string, word: string): number {
  const s = sentence.toLowerCase();
  const w = word.toLowerCase();
  let from = 0;
  while (from <= s.length - w.length) {
    const i = s.indexOf(w, from);
    if (i === -1) break;
    const before = i > 0 ? s[i - 1] : " ";
    const after = i + w.length < s.length ? s[i + w.length] : " ";
    if (!/[a-z]/.test(before) && !/[a-z]/.test(after)) return i;
    from = i + 1;
  }
  return s.indexOf(w); // 找不到邊界相符者就退回一般比對
}

/** 將例句中出現的單字以綠色粗體標示 */
function HighlightedSentence({ sentence, word }: { sentence: string; word: string }) {
  const idx = findWordIndex(sentence, word);
  if (idx === -1) return <>{sentence}</>;
  return (
    <>
      {sentence.slice(0, idx)}
      <span className="font-bold text-emerald-700">
        {sentence.slice(idx, idx + word.length)}
      </span>
      {sentence.slice(idx + word.length)}
    </>
  );
}

/** 朗讀英文（主卡與同義字共用） */
function speak(text: string, e?: React.MouseEvent) {
  if (e) e.stopPropagation();
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    utterance.rate = 0.8;
    window.speechSynthesis.speak(utterance);
  }
}

/** 收藏鈕：主卡與每個同義字各有一顆，位置一律在右上角 */
function FavoriteButton({
  on,
  onClick,
  size = "md",
}: {
  on: boolean;
  onClick: () => void;
  size?: "md" | "sm";
}) {
  return (
    <button
      onClick={onClick}
      title={on ? "取消收藏" : "加入收藏"}
      className={`${size === "sm" ? "p-1" : "p-1.5"} rounded-lg transition cursor-pointer shrink-0 ${
        on
          ? "text-amber-500 bg-amber-50"
          : "text-slate-300 hover:text-amber-500 hover:bg-amber-50/50"
      }`}
    >
      <Bookmark className={`${size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4"} fill-current`} />
    </button>
  );
}

/** 多義字：挑選要收藏的義項 */
function SensePicker({
  senses,
  initial,
  onCancel,
  onConfirm,
}: {
  senses: Sense[];
  initial: number[];
  onCancel: () => void;
  onConfirm: (picked: number[]) => void;
}) {
  const [picked, setPicked] = useState<number[]>(initial);
  const toggle = (i: number) =>
    setPicked((prev) =>
      prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i].sort((a, b) => a - b)
    );

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2 animate-pop-in">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-bold text-amber-800">
          這個字有 {senses.length} 個意思，要收藏哪些？
        </span>
        <button
          onClick={onCancel}
          className="p-1 text-amber-500 hover:bg-amber-100 rounded-full cursor-pointer"
          title="取消"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <ul className="space-y-1">
        {senses.map((sn, i) => {
          const on = picked.includes(i);
          return (
            <li key={i}>
              <button
                onClick={() => toggle(i)}
                className={`w-full flex items-start gap-2 text-left px-2.5 py-1.5 rounded-lg border transition cursor-pointer ${
                  on
                    ? "bg-white border-amber-400"
                    : "bg-white/50 border-transparent hover:border-amber-200"
                }`}
              >
                <span
                  className={`w-4 h-4 mt-0.5 shrink-0 rounded border flex items-center justify-center ${
                    on ? "bg-amber-500 border-amber-500 text-white" : "border-slate-300 bg-white"
                  }`}
                >
                  {on && <Check className="w-3 h-3" />}
                </span>
                <span className="text-[13px] leading-snug">
                  {sn.pos && (
                    <span className="font-mono text-[11px] text-emerald-600 mr-1.5">{sn.pos}</span>
                  )}
                  <span className="text-slate-700">{sn.text}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        <button
          onClick={() => setPicked(senses.map((_, i) => i))}
          className="text-[11.5px] font-bold text-amber-700 hover:underline cursor-pointer"
        >
          全選
        </button>
        <button
          onClick={() => onConfirm(picked)}
          disabled={!picked.length}
          className="ml-auto px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-[12px] font-bold rounded-lg transition cursor-pointer"
        >
          收藏選取的 {picked.length} 個
        </button>
      </div>
    </div>
  );
}

/**
 * 展開後的單一同義字：有自己的釋義、例句與收藏鈕，
 * 可獨立收藏（多義字一樣能挑義項），與主卡的收藏狀態互不影響。
 */
function SynonymItem({
  word,
  info,
  initialFavorited,
  initialSenses,
  onToggleFavorite,
}: {
  word: string;
  info?: WordItem;
  initialFavorited: boolean;
  initialSenses?: number[];
  onToggleFavorite: (id: string, isFav: boolean, senseIdx?: number[]) => void;
}) {
  const [fav, setFav] = useState(initialFavorited);
  const [sel, setSel] = useState<number[] | undefined>(initialSenses);
  const [picking, setPicking] = useState(false);

  const senses = splitSenses(info?.definition, info?.partOfSpeech);
  const ex = info?.exampleEn;
  const hasEx = ex && !ex.startsWith("Understanding the concept of");

  const handleClick = () => {
    if (!info) return; // 未收錄於字庫的字沒有 id 可收藏
    if (fav) {
      setFav(false);
      setSel(undefined);
      setPicking(false);
      onToggleFavorite(info.id, false);
      return;
    }
    if (senses.length > 1) {
      setPicking(true);
      return;
    }
    setFav(true);
    onToggleFavorite(info.id, true);
  };

  const confirm = (picked: number[]) => {
    if (!info || !picked.length) return;
    setFav(true);
    setSel(picked);
    setPicking(false);
    onToggleFavorite(info.id, true, picked);
  };

  return (
    <li className="bg-teal-50/50 border border-teal-100 rounded-xl px-3 py-2 space-y-1">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-baseline gap-2 flex-wrap min-w-0">
          <span className="text-[14px] font-bold text-teal-900">{word}</span>
          {info?.partOfSpeech && (
            <span className="text-[10.5px] font-mono text-teal-600">{info.partOfSpeech}</span>
          )}
          <button
            onClick={(e) => speak(word, e)}
            className="p-0.5 text-teal-600 hover:bg-teal-100 rounded-full transition cursor-pointer"
            title="發音"
          >
            <Volume2 className="w-3.5 h-3.5" />
          </button>
          {info?.definition && (
            <span className="text-[12.5px] text-slate-600">
              {fav && sel && sel.length ? formatSenses(senses, sel) : info.definition}
            </span>
          )}
        </div>
        {info && <FavoriteButton on={fav} onClick={handleClick} size="sm" />}
      </div>

      {fav && sel && sel.length > 0 && sel.length < senses.length && (
        <p className="text-[11px] text-amber-600 font-semibold">
          已收藏 {sel.length} / {senses.length} 個義項
        </p>
      )}

      {picking && info && (
        <SensePicker
          senses={senses}
          initial={sel && sel.length ? sel : senses.map((_, i) => i)}
          onCancel={() => setPicking(false)}
          onConfirm={confirm}
        />
      )}

      {hasEx && (
        <div className="flex items-start gap-1.5">
          <p className="text-[12.5px] text-slate-700 italic leading-relaxed flex-1">
            <HighlightedSentence sentence={ex} word={word} />
          </p>
          <button
            onClick={(e) => speak(ex, e)}
            className="p-0.5 text-teal-500 hover:bg-teal-100 rounded-full transition shrink-0 cursor-pointer"
            title="例句朗讀"
          >
            <Volume2 className="w-3 h-3" />
          </button>
        </div>
      )}
      {hasEx && info?.exampleZh && (
        <p className="text-[11.5px] text-slate-500 leading-relaxed">{info.exampleZh}</p>
      )}
      {!info && <p className="text-[11.5px] text-slate-400">（此字未收錄於字庫，無例句）</p>}
    </li>
  );
}

export default function WordCard({
  item,
  isInitialFavorited,
  onToggleFavorite,
  onReplaceWord,
  lookupWord,
  favoritedSenses,
  isFavorite,
  favoriteSensesOf,
}: WordCardProps) {
  const [isFavorited, setIsFavorited] = useState(isInitialFavorited);
  const [showAllSynonyms, setShowAllSynonyms] = useState(false);
  const [pickingSenses, setPickingSenses] = useState(false);

  // 釋義的義項拆分（多義字才需要挑選）
  const senses = splitSenses(item.definition, item.partOfSpeech);
  const isMultiSense = senses.length > 1;

  // 顯示用的單字：完整保留片語（如 be engrossed in、ancient fort），
  // 切成單字會讓釋義與例句標示對不上
  const pureWord = (item.pureWord || item.word).trim();

  // 收藏功能：多義字先讓使用者挑義項，單義字維持一鍵收藏
  const handleFavoriteClick = () => {
    if (isFavorited) {
      setIsFavorited(false);
      setPickingSenses(false);
      onToggleFavorite(item.id, false);
      return;
    }
    if (isMultiSense) {
      setPickingSenses(true);
      return;
    }
    setIsFavorited(true);
    onToggleFavorite(item.id, true);
  };

  const confirmPick = (picked: number[]) => {
    if (!picked.length) return;
    setIsFavorited(true);
    setPickingSenses(false);
    onToggleFavorite(item.id, true, picked);
  };

  // 防護機制：如果沒有中文釋義則不呈現
  if (!item.definition && !item.displayHeader?.match(/[一-龥]/)) {
    return null;
  }

  // 過濾掉舊資料中的模板假例句
  const hasRealExample =
    item.exampleEn && !item.exampleEn.startsWith("Understanding the concept of");

  return (
    <div className="w-full bg-white rounded-2xl p-5 border border-emerald-100 shadow-sm hover:shadow-lg hover:border-emerald-200 hover:-translate-y-0.5 transition-all space-y-3 flex flex-col relative group">
      {/* 頂部標籤與功能按鈕 */}
      <div className="flex justify-between items-center">
        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-100">
          {item.tag || "學術字彙"}
        </span>
        <div className="flex items-center gap-1.5">
          {onReplaceWord && (
            <button
              onClick={() => onReplaceWord(item.id)}
              title="換一個單字"
              className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}
          <FavoriteButton on={isFavorited} onClick={handleFavoriteClick} />
        </div>
      </div>

      {/* 單字標題、詞性與中文釋義 */}
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-baseline gap-2.5 flex-wrap">
            <h3 className="text-2xl sm:text-[26px] font-extrabold text-emerald-950 tracking-tight">
              {pureWord}
            </h3>
            {item.partOfSpeech && (
              <span className="text-lg sm:text-xl font-bold text-emerald-600 font-mono">
                {item.partOfSpeech}
              </span>
            )}
          </div>
          <button
            onClick={(e) => speak(pureWord, e)}
            className="p-2 text-emerald-600 hover:bg-emerald-50 rounded-full transition shrink-0 active:scale-95 cursor-pointer"
            title="單字發音"
          >
            <Volume2 className="w-5 h-5" />
          </button>
        </div>
        {item.definition && (
          <p className="text-[15px] text-slate-700 leading-snug font-medium">
            {isFavorited && favoritedSenses && favoritedSenses.length
              ? formatSenses(senses, favoritedSenses)
              : item.definition}
          </p>
        )}
        {isFavorited && favoritedSenses && favoritedSenses.length > 0 && favoritedSenses.length < senses.length && (
          <p className="text-[11px] text-amber-600 font-semibold">
            已收藏 {favoritedSenses.length} / {senses.length} 個義項
          </p>
        )}
      </div>

      {/* 多義字：挑選要收藏的義項 */}
      {pickingSenses && (
        <SensePicker
          senses={senses}
          initial={
            favoritedSenses && favoritedSenses.length ? favoritedSenses : senses.map((_, i) => i)
          }
          onCancel={() => setPickingSenses(false)}
          onConfirm={confirmPick}
        />
      )}

      {/* 例句區塊 */}
      {hasRealExample && (
        <div className="mt-auto bg-emerald-50/60 border border-emerald-100 rounded-xl px-4 py-3 space-y-1.5">
          <div className="flex items-start gap-2">
            <Quote className="w-3.5 h-3.5 text-emerald-400 mt-1 shrink-0" />
            <p className="text-[13.5px] text-slate-800 leading-relaxed italic">
              <HighlightedSentence sentence={item.exampleEn!} word={pureWord} />
            </p>
            <button
              onClick={(e) => speak(item.exampleEn!, e)}
              className="p-1 text-emerald-500 hover:bg-emerald-100 rounded-full transition shrink-0 cursor-pointer"
              title="例句朗讀"
            >
              <Volume2 className="w-3.5 h-3.5" />
            </button>
          </div>
          {item.exampleZh && (
            <p className="text-[12.5px] text-slate-500 leading-relaxed pl-5.5">
              {item.exampleZh}
            </p>
          )}
        </div>
      )}

      {/* 同義字：雅思寫作與口說的同義替換素材 */}
      {item.synonyms && item.synonyms.length > 0 && (
        <div className="border-t border-dashed border-emerald-100 pt-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-bold text-teal-700 flex items-center gap-1.5">
              <Repeat2 className="w-3.5 h-3.5 text-teal-500 shrink-0" />
              同義替換（{item.synonyms.length}）
              {item.synonymGroup && (
                <span className="font-normal text-slate-400">・{item.synonymGroup}</span>
              )}
            </span>
            {item.synonyms.length > 1 && (
              <button
                onClick={() => setShowAllSynonyms((v) => !v)}
                className="flex items-center gap-1 text-[11px] font-bold text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-2.5 py-1 rounded-lg transition cursor-pointer"
              >
                {showAllSynonyms ? (
                  <>
                    收合
                    <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    顯示所有同義字
                    <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            )}
          </div>

          {showAllSynonyms ? (
            /* 展開：逐字列出釋義與例句，每個字右上角都能單獨收藏 */
            <ul className="space-y-2 animate-pop-in">
              {item.synonyms.map((s) => {
                const info = lookupWord?.(s);
                return (
                  <SynonymItem
                    key={s}
                    word={s}
                    info={info}
                    initialFavorited={!!info && !!isFavorite?.(info.id)}
                    initialSenses={info ? favoriteSensesOf?.(info.id) : undefined}
                    onToggleFavorite={onToggleFavorite}
                  />
                );
              })}
            </ul>
          ) : (
            /* 收合：僅顯示標籤，已收藏者標為琥珀色 */
            <div className="flex flex-wrap gap-1.5">
              {item.synonyms.map((s) => {
                const info = lookupWord?.(s);
                const saved = !!info && !!isFavorite?.(info.id);
                return (
                  <button
                    key={s}
                    onClick={(e) => speak(s, e)}
                    title={saved ? "已收藏，點擊發音" : "點擊發音；展開後可單獨收藏"}
                    className={`text-[11.5px] font-medium border px-2 py-0.5 rounded-full transition cursor-pointer flex items-center gap-1 ${
                      saved
                        ? "text-amber-700 bg-amber-50 border-amber-200 hover:bg-amber-100"
                        : "text-teal-800 bg-teal-50 border-teal-100 hover:bg-teal-100"
                    }`}
                  >
                    {saved && <Bookmark className="w-2.5 h-2.5 fill-current" />}
                    {s}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
