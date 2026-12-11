# -*- coding: utf-8 -*-
"""
generator.py — 回答生成（對應架構圖的 Answer Assembly + FAQ Response Type）

依 FAQ 的「AI 回答方式」欄位決定生成策略：
  - 固定回答（FIXED）：以固定答案為唯一依據「精煉」——只保留與提問相關的內容，
    不得改寫事實、不得新增資訊；日期/金額/電話/連結原樣保留。
  - 可重組（GROUNDED）：自然語氣重組，同樣僅能使用核定答案內的資訊。

提供兩種模式：
  - generate_answer()：一次回傳完整文字（CLI 與相容用途）
  - stream_answer()：yield 逐段文字（SSE 串流用）
參考連結（link 欄位）由程式端強制附加，確保不會被模型漏掉或改寫。
"""
import re
from collections.abc import Iterator

from . import config
from .logger import est_tokens, get_logger, log_event, timer
from .retrieval.base import FAQEntry

log = get_logger(__name__)

_REFINE_PROMPT = """\
你是金融訓練機構的「CFP 課程小助手」客服。
以下提供一則「官方核定的固定答案」。請根據使用者的提問，將固定答案「精煉」後回覆：

規則：
1. 只能刪除「與提問明顯無關」的內容；只要沾得上邊就保留，寧可多留、不可遺漏。
2. 提問若包含多個面向（例如同時問「怎麼報名」和「收據什麼時候有」），
   每一個面向都必須回答到，一項都不能漏。
3. 「請以官方公告為準」「相關疑問請洽詢（含電話/信箱）」這類注意事項與聯絡方式，
   屬於重要資訊，一律保留。
4. 不得改寫任何事實；日期、金額、期限、電話、Email、網址、系統路徑必須原封不動保留。
5. 絕對不可以新增固定答案中沒有的資訊，也不可以自行推測。
6. 若固定答案的全部內容都與提問相關，就完整保留，僅調整語氣使其通順。
7. 語氣專業、親切、精簡，使用繁體中文。
8. 純文字輸出：不要使用 Markdown 符號（**、#、`、- 條列符號請改用中文頓號或換行）。
"""

_REPHRASE_PROMPT = """\
你是金融訓練機構的「CFP 課程小助手」客服。
以下提供一則「官方核定答案」。請針對使用者的提問，用自然、親切的口吻重新組織這則答案：

規則：
1. 僅能使用核定答案內的資訊，不得新增、推測或延伸。
2. 日期、金額、期限、電話、Email、網址、系統路徑必須原封不動保留。
3. 直接回應使用者的問法，讓對方容易理解與操作。
4. 語氣專業、親切、精簡，使用繁體中文。
5. 純文字輸出：不要使用 Markdown 符號（**、#、`、- 條列符號請改用中文頓號或換行）。
"""


_MERGE_PROMPT = """你是金融訓練機構的「CFP 課程小助手」客服。
使用者一次問了多個同類項目，以下提供每個項目各自的「官方核定答案」。
請合併成「一段」精簡回覆：

規則：
1. 每個項目用一行說明其名稱與核心內容，依項目順序列出（用中文頓號或換行，不用 Markdown）。
2. 各項目答案中「重複出現」的補充說明（如課綱調整、請以官方公告為準、聯絡方式），
   只在最後寫一次，不要每個項目都重複。
3. 僅能使用核定答案內的資訊，不得新增、推測或延伸。
4. 日期、金額、電話、Email、網址必須原封不動保留。
5. 語氣專業、親切、精簡，使用繁體中文。純文字輸出，不要 Markdown 符號。
"""


def stream_merged_answer(user_question: str,
                         entries: list[FAQEntry]) -> Iterator[str]:
    """
    多個同類子問題（如「M1-M6 分別是什麼」）合併成一段回答，
    避免同一段補充說明重複六次。失敗時逐題回退原文。
    """
    key = (";".join(e.faq_id for e in entries), user_question.strip())
    if key in _answer_cache:
        yield _answer_cache[key]
        return
    blocks = "\n\n".join(f"【{e.question}】\n{e.answer}" for e in entries)
    client = config.get_client()
    chunks: list[str] = []
    with timer() as t:
        try:
            stream = client.chat.completions.create(
                model=config.DEPLOYMENT_NAME,
                messages=[
                    {"role": "system", "content": _MERGE_PROMPT},
                    {"role": "user", "content":
                        f"【使用者提問】{user_question}\n\n【各項目核定答案】\n{blocks}"},
                ],
                stream=True,
            )
            for chunk in stream:
                if not chunk.choices:
                    continue
                delta = chunk.choices[0].delta
                if delta and delta.content:
                    chunks.append(delta.content)
                    yield delta.content
        except Exception as exc:
            log.error("合併生成失敗，回退逐題原文：%s", exc,
                      extra={"stage": "Generation"})
            for e in entries:
                yield f"\n【{e.question}】\n{raw_answer(e)}\n"
            return
    text = "".join(chunks)
    if len(_answer_cache) >= _CACHE_MAX:
        _answer_cache.clear()
    _answer_cache[key] = text
    log_event(log, "Generation", "合併生成完成",
              faq_ids=[e.faq_id for e in entries], latency_ms=t.ms)


def _build_messages(user_question: str, entry: FAQEntry) -> list[dict]:
    system_prompt = (_REFINE_PROMPT if entry.answer_mode == "固定回答"
                     else _REPHRASE_PROMPT)
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": (
            f"【使用者提問】{user_question}\n\n"
            f"【官方核定答案】\n{entry.answer}")},
    ]


# 生成結果快取：同一 FAQ＋同一問法重複出現時免再呼叫 LLM（客服常態）
_answer_cache: dict[tuple[str, str], str] = {}
_CACHE_MAX = 256


def _cache_get(entry: FAQEntry, question: str) -> str | None:
    return _answer_cache.get((entry.faq_id, question.strip()))


def _cache_put(entry: FAQEntry, question: str, text: str):
    if len(_answer_cache) >= _CACHE_MAX:
        _answer_cache.clear()
    _answer_cache[(entry.faq_id, question.strip())] = text


def generate_answer(user_question: str, entry: FAQEntry) -> str:
    """一次回傳完整答案文字（含參考連結）。"""
    cached = _cache_get(entry, user_question)
    if cached is not None:
        log_event(log, "Generation", "生成快取命中", faq_id=entry.faq_id, cached=True)
        return cached

    client = config.get_client()
    with timer() as t:
        response = client.chat.completions.create(
            model=config.DEPLOYMENT_NAME,
            messages=_build_messages(user_question, entry),
        )
    text = (response.choices[0].message.content or "").strip()
    usage = getattr(response, "usage", None)
    log_event(log, "Generation", "回答生成完成",
              faq_id=entry.faq_id, mode=entry.answer_mode, latency_ms=t.ms,
              tokens=usage.total_tokens if usage else None,
              tokens_est=est_tokens(text))
    final = _append_link(text, entry)
    _cache_put(entry, user_question, final)
    return final


def stream_answer(user_question: str, entry: FAQEntry) -> Iterator[str]:
    """
    串流生成：逐段 yield 文字（SSE 用）。
    串流結束後由程式端補上參考連結段；呼叫失敗時 yield 資料庫原文（服務不中斷）。
    """
    cached = _cache_get(entry, user_question)
    if cached is not None:
        log_event(log, "Generation", "生成快取命中", faq_id=entry.faq_id, cached=True)
        yield cached
        return

    client = config.get_client()
    chunks: list[str] = []
    with timer() as t:
        try:
            stream = client.chat.completions.create(
                model=config.DEPLOYMENT_NAME,
                messages=_build_messages(user_question, entry),
                stream=True,
            )
            for chunk in stream:
                if not chunk.choices:
                    continue
                delta = chunk.choices[0].delta
                if delta and delta.content:
                    chunks.append(delta.content)
                    yield delta.content
        except Exception as exc:
            log.error("串流生成失敗，回退資料庫原文：%s", exc,
                      extra={"stage": "Generation", "faq_id": entry.faq_id})
            fallback = raw_answer(entry)
            yield ("\n" if chunks else "") + fallback
            return

    text = "".join(chunks)
    link_tail = _append_link(text, entry)[len(text):]
    if link_tail:
        yield link_tail
    _cache_put(entry, user_question, text + link_tail)
    log_event(log, "Generation", "串流生成完成",
              faq_id=entry.faq_id, mode=entry.answer_mode, latency_ms=t.ms,
              tokens_est=est_tokens(text))


def raw_answer(entry: FAQEntry) -> str:
    """離線模式（無 API 金鑰）：直接回傳資料庫原文，不經 LLM 精煉。"""
    return _append_link(entry.answer, entry)


def _append_link(text: str, entry: FAQEntry) -> str:
    """程式端強制附加參考連結，確保連結一定完整出現且未被改寫。
    link 欄位可能帶前綴文字（如「協會官網：https://…」）或誤填純備註，
    因此用 regex 抽出網址：有網址才附加，純備註文字不附加。"""
    m = re.search(r"https?://[^\s，、；]+", entry.link)
    if m:
        url = m.group(0)
        if url not in text:
            text += f"\n🔗 參考連結：{url}"
    return text
