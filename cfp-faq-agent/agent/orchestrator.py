# -*- coding: utf-8 -*-
"""
orchestrator.py — 主流程協調器（對應架構圖的 A0 Runtime Orchestrator）

核心迴圈（Subquestion Blackboard 精神）：
  Guard → 問題理解/拆解 → 逐一解決子問題（檢索 → 明確就回答 / 模糊就追問）
        → 全部解決後組裝最終回答

此版本重構為「規劃（Plan）→ 執行」兩段式：
  - _plan_turn()：generator，過程中 yield ("stage", 標籤) 進度事件，
    最後回傳 Plan（每個子問題的解法：現成文字 or 待生成的 FAQ 候選）
  - handle()：同步執行 Plan，回傳完整文字（CLI 與相容 API 用）
  - handle_stream()：逐事件 yield（stage / delta / done），
    生成段落改用 generator.stream_answer() 逐字串流（SSE 用）

Session 狀態（追問 pending、子問題佇列、對話歷程）可序列化：
  to_state() / from_state() 供 session_store 儲存至記憶體或 Redis。
"""
from collections.abc import Iterator
from dataclasses import dataclass, field

from . import config, generator
from .guard import run_guards
from .logger import get_logger, log_event, timer
from .retrieval import get_faq_by_id, search
from .retrieval.base import Candidate

log = get_logger(__name__)


# ── 資料結構 ─────────────────────────────────────────────────
@dataclass
class PendingClarify:
    """等待使用者釐清的子問題狀態（對應 Ledger 中的 CLARIFY 項目）。"""
    question: str                     # 子問題原文
    category: str | None              # CFP / GENERAL / None
    rounds: int = 0                   # 已追問次數
    candidates: list[Candidate] = field(default_factory=list)  # FAQ 候選（供編號選擇）
    text_options: list[str] = field(default_factory=list)      # LLM 追問選項（文字）


_LOW_CONF_HINT = ("\n\n（若以上不是您想詢問的內容，"
                  "請換個說法描述得更具體一些，我再幫您查一次）")

# 模型服務端的「內容政策拒絕」訊號。這類錯誤代表輸入本身被判定為風險
# （例如索取金鑰的社交工程），屬於安全攔截而非技術故障，
# 必須直接拒答——不可像一般故障那樣降級後繼續處理。
_CONTENT_POLICY_MARKERS = ("cyber_policy", "content_filter", "content_policy",
                           "responsibleaipolicy", "jailbreak")


def _is_content_blocked(exc: Exception) -> bool:
    text = f"{type(exc).__name__} {exc}".lower()
    return any(m in text for m in _CONTENT_POLICY_MARKERS)


@dataclass
class PlanItem:
    """一個子問題的解法。kind=text：現成文字；kind=generate：待 LLM 生成。"""
    question: str
    kind: str                          # "text" | "generate"
    text: str = ""
    candidate: Candidate | None = None
    low_conf: bool = False             # 命中分數偏低 → 回覆附「換個說法」提示
    merge: bool = False                # 來自範圍展開（M1-M6）的同型項目 → 合併回答


@dataclass
class Plan:
    items: list[PlanItem] = field(default_factory=list)
    clarify: str | None = None         # 需要追問時的追問語句（附在回覆尾端）


class AgentSession:
    """
    一個使用者對話 session。
    offline=True 時不呼叫 LLM（無 API 金鑰也能測試檢索），
    以規則防護 + 模糊比對 + 資料庫原文回答。
    """

    def __init__(self, offline: bool = False, verbose: bool = True):
        self.offline = offline
        self.verbose = verbose
        self.pending: PendingClarify | None = None
        self.queue: list[dict] = []        # 追問期間暫存的其他子問題
        self.history: list[dict] = []      # 對話歷程 [{role, text}]
        # 本輪決策指標（供對話紀錄／後台分析；每輪開始時重置）
        self.last_meta: dict = {}

    def _meta(self, **fields):
        """累積本輪的決策指標（走哪條路徑、命中什麼、最高分…）。"""
        self.last_meta.update(fields)

    # ── 狀態序列化（session_store 用）────────────────────────
    def to_state(self) -> dict:
        return {
            "pending": {
                "question": self.pending.question,
                "category": self.pending.category,
                "rounds": self.pending.rounds,
                "candidates": [(c.entry.faq_id, c.score)
                               for c in self.pending.candidates],
                "text_options": self.pending.text_options,
            } if self.pending else None,
            "queue": self.queue,
            "history": self.history[-20:],  # 只保留最近 20 則
        }

    @classmethod
    def from_state(cls, state: dict | None, offline: bool = False,
                   verbose: bool = True) -> "AgentSession":
        session = cls(offline=offline, verbose=verbose)
        if not state:
            return session
        session.queue = state.get("queue") or []
        session.history = state.get("history") or []
        p = state.get("pending")
        if p:
            candidates = []
            for faq_id, score in p.get("candidates", []):
                entry = get_faq_by_id(faq_id)
                if entry:
                    candidates.append(Candidate(entry=entry, score=score))
            session.pending = PendingClarify(
                question=p["question"], category=p.get("category"),
                rounds=p.get("rounds", 0), candidates=candidates,
                text_options=p.get("text_options") or [])
        return session

    # ── 對外入口 1：同步（CLI / 相容 API）────────────────────
    def handle(self, user_input: str) -> str:
        plan = self._drive_plan(user_input)
        gen_items = [i for i in plan.items if i.candidate is not None and i.merge]
        if len(gen_items) >= 3 and len(gen_items) == len(plan.items) and not plan.clarify:
            entries = [i.candidate.entry for i in gen_items]
            reply = ("".join(f"【{e.question}】\n{generator.raw_answer(e)}\n\n" for e in entries)
                     if self.offline else
                     "".join(generator.stream_merged_answer(user_input, entries)))
            self._finalize_meta()
            self._record(user_input, reply)
            return reply
        parts: list[tuple[str, str]] = []
        for item in plan.items:
            if item.kind == "generate":
                parts.append((item.question,
                              self._generate_sync(item.question, item.candidate)))
            else:
                parts.append((item.question, item.text))
        reply = self._assemble(parts, plan.clarify)
        if plan.clarify is None and any(i.low_conf for i in plan.items):
            reply += _LOW_CONF_HINT
        self._finalize_meta()
        self._record(user_input, reply)
        return reply

    # ── 對外入口 2：串流（SSE）───────────────────────────────
    def handle_stream(self, user_input: str) -> Iterator[dict]:
        """
        逐事件 yield：
          {"type":"stage","label":...}  流程進度（理解/檢索/生成…）
          {"type":"delta","text":...}   回答文字增量
          {"type":"done","clarifying":bool}  結束（是否在等待使用者補充）
        """
        collected: list[str] = []

        def delta(text: str) -> dict:
            collected.append(text)
            return {"type": "delta", "text": text}

        planner = self._plan_turn(user_input)
        plan: Plan | None = None
        while True:
            try:
                kind, payload = next(planner)
                if kind == "stage":
                    yield {"type": "stage", "label": payload}
            except StopIteration as stop:
                plan = stop.value
                break

        # 三題以上且全部命中（如「M1-M6 分別是什麼」）→ 合併成一段，
        # 免得同一段補充說明重複 N 次
        # 只有「範圍展開」的同型項目（M1-M6）才合併；使用者真的一次問三件不同的事，
        # 仍維持【問題N】逐題分段，讓每個問題的答案都看得清楚
        gen_items = [i for i in plan.items if i.candidate is not None and i.merge]
        if len(gen_items) >= 3 and len(gen_items) == len(plan.items) and not plan.clarify:
            yield {"type": "stage", "label": f"✍️ 合併 {len(gen_items)} 個項目的說明中…"}
            entries = [i.candidate.entry for i in gen_items]
            if self.offline:
                for e in entries:
                    yield delta(f"【{e.question}】\n{generator.raw_answer(e)}\n\n")
            else:
                for chunk in generator.stream_merged_answer(user_input, entries):
                    yield delta(chunk)
            self._finalize_meta()
            self._record(user_input, "".join(collected))
            yield {"type": "done", "clarifying": False}
            return

        multi = len(plan.items) > 1 or (plan.items and plan.clarify)
        for i, item in enumerate(plan.items):
            if i > 0:
                yield delta("\n\n")
            if multi:
                yield delta(f"【問題{i + 1}：{item.question}】\n")
            if item.kind == "generate":
                mode = item.candidate.entry.answer_mode
                yield {"type": "stage",
                       "label": f"✍️ 依「{mode}」模式生成回答中…"}
                if self.offline:
                    yield delta(generator.raw_answer(item.candidate.entry))
                else:
                    for chunk in generator.stream_answer(
                            item.question, item.candidate.entry):
                        yield delta(chunk)
            else:
                yield delta(item.text)

        if plan.clarify:
            if plan.items:
                yield delta("\n\n")
            yield delta(plan.clarify)
        elif any(i.low_conf for i in plan.items):
            yield delta(_LOW_CONF_HINT)
        if not plan.items and not plan.clarify:
            yield delta(config.NO_MATCH_MESSAGE)

        self._finalize_meta()
        self._record(user_input, "".join(collected))
        yield {"type": "done", "clarifying": self.pending is not None}

    # ── 規劃層 ───────────────────────────────────────────────
    def _drive_plan(self, user_input: str) -> Plan:
        """同步驅動規劃 generator（忽略進度事件），取得 Plan。"""
        planner = self._plan_turn(user_input)
        while True:
            try:
                next(planner)
            except StopIteration as stop:
                return stop.value

    def _plan_turn(self, user_input: str):
        """規劃一輪回覆。yield ("stage", 標籤)；return Plan。"""
        user_input = user_input.strip()
        self.last_meta = {"route": "llm", "faq_ids": [], "top_score": None}
        if not user_input:
            return Plan(items=[PlanItem("", "text", "請輸入您的問題喔！")])

        with timer() as turn_t:
            # 第一道防線：防禦管線（規則 + Content Safety）
            yield ("stage", "🛡️ 安全檢查中…")
            verdict = run_guards(user_input)
            if verdict.blocked:
                self._log("Guard", f"輸入遭 {verdict.guard} 攔截 → 拒答")
                self.pending = None
                self.queue = []
                self._meta(route="guard", status="REJECTED",
                           block_reason=verdict.guard)
                return Plan(items=[PlanItem("", "text", config.REJECT_MESSAGE)])

            # 上一輪有待釐清的問題 → 本輪輸入視為「釐清回覆」
            if self.pending is not None:
                plan = yield from self._plan_clarify_reply(user_input)
            else:
                plan = yield from self._plan_new_turn(user_input)

        log_event(log, "Assembly", "本輪規劃完成",
                  items=len(plan.items), clarifying=plan.clarify is not None,
                  latency_ms=turn_t.ms)
        return plan

    def _plan_new_turn(self, user_input: str):
        """新問題：理解/拆解 → 逐一解決子問題。"""
        # ── 內建追問表：已知模糊的常見問法直接送出預定義追問（零 LLM 呼叫）──
        curated = config.CURATED_CLARIFY.get(user_input.strip().rstrip("？?！!"))
        if curated:
            self._log("Clarify", "內建追問表命中 → 即時送出預定義追問")
            self._meta(route="curated", status="CLARIFY")
            self.pending = PendingClarify(
                question=user_input.strip(), category=None,
                text_options=curated["options"])
            clarify = curated["clarify"] + "\n" + "\n".join(
                f"　{n}. {opt}" for n, opt in enumerate(curated["options"], 1))
            clarify += "\n請點選或回覆選項「編號」，也可以直接補充說明。"
            return Plan(clarify=clarify)

        # ── 快速通道：短單一問題直接檢索，明確高分命中就跳過理解 LLM 呼叫 ──
        # 安全性：規則防禦管線已通過；高分命中 FAQ 語料代表必屬業務範疇，
        # 惡意/離題輸入不可能達標。只對「短、無多問題跡象」的輸入啟用，
        # 多問題與模糊問題仍走完整的理解/拆解流程。
        if not self.offline and self._fast_path_eligible(user_input):
            quick = search(user_input, None)
            if (quick.status == "CLEAR"
                    and quick.best.score >= config.FAST_PATH_SCORE):
                self._log("Retrieval",
                          f"⚡ 快速通道：直接命中 {quick.best.entry.faq_id}"
                          f"（{quick.best.score:.0f} 分），跳過理解呼叫")
                self._meta(route="fast_path", status="ANSWERED",
                           faq_ids=[quick.best.entry.faq_id],
                           top_score=round(quick.best.score, 1))
                yield ("stage", "⚡ 直接命中常見問題…")
                return Plan(items=[
                    self._make_answer_item(user_input, quick.best)])

        yield ("stage", "🧠 理解問題與分類（CFP／一般課程）…")
        subquestions = self._understand(user_input)
        if subquestions is None:  # MALICIOUS / OFF_TOPIC
            self._meta(status="REJECTED")
            return Plan(items=[PlanItem("", "text", config.REJECT_MESSAGE)])

        plan = Plan()
        for i, sub in enumerate(subquestions):
            # 問題本身太模糊 → 進入追問，其餘子問題排入佇列
            if not sub.get("is_clear", True):
                options = sub.get("clarify_options") or []
                self.pending = PendingClarify(
                    question=sub["text"], category=sub.get("category"),
                    text_options=options)
                self.queue = subquestions[i + 1:]
                clarify = sub.get("clarify_question") or (
                    f"想跟您確認一下：關於「{sub['text']}」，"
                    "可以再多提供一些細節嗎？")
                # 有限選擇型追問 → 附上編號選項（前端會渲染成按鈕）
                if options:
                    clarify += "\n" + "\n".join(
                        f"　{n}. {opt}" for n, opt in enumerate(options, 1))
                    clarify += "\n請點選或回覆選項「編號」，也可以直接補充說明。"
                plan.clarify = clarify
                self._log("Clarify", f"子問題資訊不足 → 追問：{clarify.splitlines()[0]}")
                self._meta(status="CLARIFY")
                return plan

            yield ("stage", f"🔍 檢索 FAQ：{sub['text'][:24]}…")
            item, resolved = self._resolve_one(
                sub["text"], sub.get("category"), sub.get("search_query"))
            item.merge = bool(sub.get("merge"))
            if not resolved:
                self.queue = subquestions[i + 1:]
                plan.clarify = item.text
                return plan
            plan.items.append(item)
        return plan

    def _plan_clarify_reply(self, reply: str):
        """處理使用者對追問的回覆。"""
        pending = self.pending
        self._log("Clarify", f"收到釐清回覆（第 {pending.rounds + 1} 輪）")
        self._meta(route="clarify_reply")

        # LLM 追問選項（文字型）：編號回覆代換為選項文字，走補充內容流程
        substituted = False  # 選項代換出的片段（如「一般課程」）不可單獨當查詢
        if not pending.candidates and pending.text_options:
            t_choice = self._parse_choice(reply, len(pending.text_options))
            if t_choice is not None:
                reply = pending.text_options[t_choice]
                substituted = True
                self._log("Clarify", f"使用者點選追問選項 → {reply}")

        # 使用者直接回覆 FAQ 候選編號（1、2、3…）
        choice = self._parse_choice(reply, len(pending.candidates))
        if choice is not None:
            cand = pending.candidates[choice]
            self._log("Clarify", f"使用者選擇選項 {choice + 1} → {cand.entry.faq_id}")
            self.pending = None
            self._meta(status="ANSWERED", faq_ids=[cand.entry.faq_id],
                       top_score=round(cand.score, 1))
            # 使用者明確選定了該 FAQ → 以「該 FAQ 的標準問題」進行生成，
            # 讓核定答案完整呈現（若用原本模糊的提問，精煉會誤刪其他重點）
            plan = Plan(items=[self._make_answer_item(cand.entry.question, cand)])
            yield from self._plan_queue(plan)
            return plan

        # 把補充內容與原問題整理成新的查詢再檢索
        yield ("stage", "🧠 整理您的補充內容…")
        merged, category, search_query = self._refine_clarified(pending, reply)
        if merged is None:  # 補充內容被判定為惡意/離題
            self.pending = None
            self.queue = []
            return Plan(items=[PlanItem("", "text", config.REJECT_MESSAGE)])
        # 使用者這一輪打的只是「1」「2」這種選項；信件草稿要用整理後的完整問題
        self._meta(asked_question=merged)
        pending.rounds += 1

        yield ("stage", f"🔍 重新檢索 FAQ：{merged[:24]}…")
        # 類別已由 category 過濾承載 → 把「一般課程／CFP 課程」等類別詞從
        # 查詢字串剝除，避免污染檢索（「一般課程退費」會誤配到請假補課 FAQ）
        search_text = merged
        if category:
            import re
            stripped = re.sub(r"(一般課程|CFP\s*認證課程|CFP\s*課程|AFP\s*課程|認證課程)",
                              " ", merged).strip()
            if len(stripped) >= 2:
                search_text = stripped
        result = search(search_text, category)
        # 備援查詢只在整理後的問題比對不明確時才考慮，且信任度不同：
        # - LLM 改寫句：CLEAR 或分數更高即可採用
        # - 使用者補充原文：必須分數「確實更高」才採用
        #   （短語如「不知道」可能碰巧 CLEAR 命中無關 FAQ，不可只看狀態）
        if result.status != "CLEAR" and search_query and search_query != search_text:
            alt = search(search_query, category)
            if alt.status == "CLEAR" or (
                alt.best and (not result.best or alt.best.score > result.best.score)
            ):
                merged, result = search_query, alt
        if result.status != "CLEAR" and reply != merged and not substituted:
            alt = search(reply, category)
            if alt.best and result.best and alt.best.score > result.best.score:
                merged, result = reply, alt

        if result.status == "CLEAR":
            self.pending = None
            self._log_hit(result.best)
            # 追問後命中也要記下 faq_id 與類別：後台統計、以及轉人工信件
            # 判斷「CFP／一般 × 主題」都靠這兩個欄位
            self._meta(status="ANSWERED",
                       faq_ids=[result.best.entry.faq_id],
                       category=category)
            plan = Plan(items=[self._make_answer_item(merged, result.best)])
            yield from self._plan_queue(plan)
            return plan

        # 仍不明確：檢查追問次數上限
        if pending.rounds >= config.MAX_CLARIFY_ROUNDS:
            self._log("Clarify", "已達追問上限 → 轉人工客服")
            self.pending = None
            self._meta(status="NO_MATCH", nearest_topic=None,
                       category=pending.category)
            plan = Plan(items=[PlanItem(pending.question, "text",
                                        config.HANDOFF_MESSAGE)])
            yield from self._plan_queue(plan)
            return plan

        if result.status == "AMBIGUOUS":
            pending.candidates = self._dedupe_candidates(result.candidates)
            return Plan(clarify=self._format_options(merged, pending.candidates))

        # NO_MATCH：再給一次機會請使用者換個說法
        return Plan(clarify=(
            "很抱歉，依目前的描述還找不到對應的說明。"
            "可以請您換個方式描述問題，或提供課程名稱／情境嗎？"
            "（再次無法確認將為您轉接人工客服）"))

    def _plan_queue(self, plan: Plan):
        """追問解決後，接著處理先前排入佇列的其他子問題。"""
        remaining, self.queue = self.queue, []
        for i, sub in enumerate(remaining):
            yield ("stage", f"🔍 檢索 FAQ：{sub['text'][:24]}…")
            item, resolved = self._resolve_one(
                sub["text"], sub.get("category"), sub.get("search_query"))
            item.merge = bool(sub.get("merge"))
            if not resolved:
                self.queue = remaining[i + 1:]
                plan.clarify = item.text
                return
            plan.items.append(item)

    @staticmethod
    def _fast_path_eligible(user_input: str) -> bool:
        """快速通道資格：夠短、單一問題、且不是依賴上下文的指代式追問。"""
        import re
        if len(user_input) > 40:
            return False
        if re.search(r"另外|還有|順便|以及|再問|跟我說|；", user_input):
            return False
        core = user_input.rstrip("？?！!。 ")
        # 指代式追問（「那AFP呢？」「這個也可以嗎」）必須走帶對話記憶的理解流程
        if re.match(r"^(那|這|也|又)", core) or core.endswith(("呢", "也是", "也可以嗎")):
            return False
        # 「句中」出現問號/句號＝可能一次問多件事（結尾的問號不算）
        return not re.search(r"[？?。]", core)

    @staticmethod
    def _heuristic_split(user_input: str) -> list[dict]:
        """
        規則式拆題（理解 LLM 不可用時的降級）：依問號/句號/分號切段，
        每段視為獨立子問題——複合輸入在降級模式下仍能逐題回答。
        """
        import re
        parts = [p.strip() for p in re.split(r"[？?。；;\n]+", user_input)
                 if len(p.strip()) >= 4]
        if len(parts) < 2:
            parts = [user_input.strip()]
        return [{"text": p, "category": None,
                 "is_clear": True, "clarify_question": ""} for p in parts]

    # ── 問題理解 ─────────────────────────────────────────────
    def _understand(self, user_input: str) -> list[dict] | None:
        """回傳子問題清單；惡意/離題回傳 None。"""
        if self.offline:
            self._log("Understanding", "離線模式：跳過 LLM 分類，規則式拆題後檢索全庫")
            return self._heuristic_split(user_input)

        from .understanding import understand

        try:
            # 帶入最近對話 → 「那 AFP 呢？」這類省略式追問可被補全（上下文記憶）
            result = understand(user_input, history=self.history)
        except Exception as exc:
            if _is_content_blocked(exc):
                self._log("Guard", "模型端內容政策判定為風險輸入 → 拒答")
                self._meta(route="guard", status="REJECTED",
                           block_reason="model_content_policy")
                return None          # None = 走拒答話術
            log.error("問題理解 LLM 呼叫失敗，降級為規則式拆題＋全庫檢索：%s", exc,
                      extra={"stage": "Understanding"})
            self._meta(route="degraded")
            return self._heuristic_split(user_input)

        if result["safety"] in ("MALICIOUS", "OFF_TOPIC"):
            self._log("Guard", f"LLM 判定為 {result['safety']} → 拒答")
            return None

        subs = result["subquestions"]
        if not subs:
            subs = [{"text": user_input, "category": None,
                     "is_clear": True, "clarify_question": ""}]
        self._log("Understanding",
                  "拆解為 %d 個子問題：%s" % (len(subs), "；".join(
                      f"[{s.get('category') or '未分類'}] {s['text']}" for s in subs)))
        return subs

    def _refine_clarified(self, pending: PendingClarify,
                          reply: str) -> tuple[str | None, str | None, str | None]:
        """
        整理追問回覆，回傳 (新查詢, 檢索範圍, 檢索改寫句)。
        線上模式交給 LLM 合併原問題與補充內容（分類可能因補充而改變）；
        離線或 LLM 失敗時退回簡單字串合併、全庫檢索。
        補充內容被判定惡意/離題時回傳 (None, None, None)。
        """
        merged = f"{pending.question} {reply}"
        if self.offline:
            return merged, None, None

        from .understanding import understand

        try:
            result = understand(
                reply,
                context_note=(
                    f"使用者原本詢問：「{pending.question}」；"
                    "小助手追問細節後，使用者做了以上補充。"
                    "請把原問題與補充合併成一個完整的子問題（只回一筆）。"
                ),
                history=self.history,
            )
        except Exception as exc:
            if _is_content_blocked(exc):
                self._log("Guard", "補充內容遭模型端內容政策判定為風險 → 拒答")
                return None, None, None
            log.error("追問整理 LLM 呼叫失敗，改用合併字串檢索：%s", exc,
                      extra={"stage": "Clarify"})
            return merged, None, None

        if result["safety"] in ("MALICIOUS", "OFF_TOPIC"):
            self._log("Guard", f"補充內容判定為 {result['safety']} → 拒答")
            return None, None, None
        if not result["subquestions"]:
            return merged, None, None

        sub = result["subquestions"][0]
        self._log("Clarify",
                  f"整理後的問題：[{sub.get('category') or '未分類'}] {sub['text']}")
        return sub["text"], sub.get("category"), sub.get("search_query")

    # ── 檢索與解題 ───────────────────────────────────────────
    def _resolve_one(self, question: str, category: str | None,
                     search_query: str | None = None) -> tuple[PlanItem, bool]:
        """
        解決單一子問題。
        回傳 (PlanItem, 是否已解決)；未解決時 PlanItem.text 為追問語句，
        並已設定 self.pending。
        """
        with timer() as t:
            result = search(question, category)
            # 「檢索改寫句」只是原句比對不佳時的備援（彌補用詞落差）。
            # 原句已明確命中（CLEAR）時絕不讓改寫句推翻——改寫句擴充的關鍵詞
            # 可能碰巧命中其他 FAQ（例：「帳號 忘記密碼」誤中「刪除帳號」）。
            if result.status != "CLEAR" and search_query and search_query != question:
                alt = search(search_query, category)
                if alt.status == "CLEAR" or (
                    alt.best and (not result.best or alt.best.score > result.best.score)
                ):
                    self._log("Retrieval",
                              f"原句比對不明確，改用改寫句「{search_query}」的結果")
                    result = alt

        log_event(log, "Retrieval", "檢索完成",
                  query=question[:40], category=category or "ALL",
                  status=result.status, latency_ms=t.ms,
                  faq_id=result.best.entry.faq_id if result.best else None,
                  score=round(result.best.score, 1) if result.best else None)
        if result.best:
            self._meta(top_score=round(result.best.score, 1))

        if result.status == "NO_MATCH":
            self._log("Retrieval", "查無資料 → 導向人工客服")
            # 雖未命中，最接近的候選主題仍可作為轉人工信件的收件單位依據
            # 門檻取 45：低於此分數的候選只是字面沾邊，拿來決定收件單位
            # 反而會寄錯地方，不如交給預設的客服中心信箱
            near = result.best if result.best and result.best.score >= 45 else None
            self._meta(status="NO_MATCH",
                       nearest_topic=near.entry.topic_ch if near else None,
                       nearest_is_cfp=near.entry.is_cfp if near else None,
                       category=category)
            return PlanItem(question, "text", config.NO_MATCH_MESSAGE), True

        if result.status == "AMBIGUOUS":
            candidates = self._dedupe_candidates(result.candidates)
            self.pending = PendingClarify(
                question=question, category=category,
                candidates=candidates)
            self._log("Clarify", "多個候選 FAQ 分數接近且主題不同 → 追問釐清")
            self._meta(status="CLARIFY",
                       faq_ids=[c.entry.faq_id for c in candidates])
            return PlanItem(question, "text",
                            self._format_options(question, candidates)), False

        self._log_hit(result.best)
        item = self._make_answer_item(question, result.best)
        item.low_conf = result.best.score < 85
        self._meta(status="ANSWERED",
                   faq_ids=(self.last_meta.get("faq_ids") or [])
                           + [result.best.entry.faq_id])
        return item, True

    def _make_answer_item(self, question: str, cand: Candidate) -> PlanItem:
        if self.offline:
            return PlanItem(question, "text", generator.raw_answer(cand.entry))
        # 固定回答＋幾乎等同標準問題 → 核定答案直接原文輸出（免 LLM，立即回覆）：
        # 使用者問的就是這一題，整段核定內容即是正確答案，無需再精煉
        if (cand.entry.answer_mode == "固定回答"
                and cand.score >= config.FIXED_VERBATIM_SCORE):
            self._log("Generation",
                      f"固定回答 {cand.entry.faq_id} 相似度 {cand.score:.0f}"
                      " ≥ 直通門檻 → 原文即答（跳過精煉）")
            if self.last_meta.get("route") in ("llm", "fast_path"):
                self._meta(route="verbatim")
            return PlanItem(question, "text", generator.raw_answer(cand.entry),
                            candidate=cand)
        return PlanItem(question, "generate", candidate=cand)

    def _generate_sync(self, question: str, cand: Candidate) -> str:
        try:
            return generator.generate_answer(question, cand.entry)
        except Exception as exc:
            # 生成失敗時回退資料庫原文，確保仍有正確答案可回
            log.error("生成失敗，回退資料庫原文：%s", exc,
                      extra={"stage": "Generation", "faq_id": cand.entry.faq_id})
            return generator.raw_answer(cand.entry)

    # ── 輸出組裝與雜項 ───────────────────────────────────────
    def _assemble(self, answers: list[tuple[str, str]],
                  clarify: str | None) -> str:
        parts: list[str] = []
        if len(answers) == 1 and clarify is None:
            parts.append(answers[0][1])
        else:
            for i, (question, answer) in enumerate(answers, 1):
                parts.append(f"【問題{i}：{question}】\n{answer}")
        if clarify:
            parts.append(clarify)
        return "\n\n".join(parts) if parts else config.NO_MATCH_MESSAGE

    def _finalize_meta(self):
        """收尾本輪指標：仍在等待釐清即為 CLARIFY，拒答狀態不被覆蓋。"""
        if self.last_meta.get("status") == "REJECTED":
            return
        if self.pending:
            self._meta(status="CLARIFY")
        elif not self.last_meta.get("status"):
            self._meta(status="ANSWERED")

    def _record(self, user_input: str, reply: str):
        self.history.append({"role": "user", "text": user_input})
        self.history.append({"role": "assistant", "text": reply})
        self.history = self.history[-20:]

    def _log_hit(self, cand: Candidate):
        self._log("Retrieval",
                  f"命中 {cand.entry.faq_id}"
                  f"（{cand.entry.answer_mode}，相似度 {cand.score:.0f}）")

    @staticmethod
    def _dedupe_candidates(candidates: list[Candidate]) -> list[Candidate]:
        """完全相同（同 faq_id）的候選去重；資料庫的一般/CFP 成對版本保留。"""
        seen: set[str] = set()
        out = []
        for cand in candidates:
            if cand.entry.faq_id in seen:
                continue
            seen.add(cand.entry.faq_id)
            out.append(cand)
        return out

    @staticmethod
    def _format_options(question: str, candidates: list[Candidate]) -> str:
        lines = [f"關於您詢問的「{question}」，為了提供正確資訊，"
                 "想跟您確認您想了解的是下列哪一項呢？"]
        # 資料庫有「一般/CFP 成對」的同題條目：問題文字重複時附上類別標註以供分辨
        texts = [c.entry.question for c in candidates]
        for i, cand in enumerate(candidates, 1):
            tag = cand.entry.subcategory
            if texts.count(cand.entry.question) > 1:
                tag += "・CFP 課程" if cand.entry.is_cfp else "・一般課程"
            lines.append(f"　{i}. {cand.entry.question}（{tag}）")
        lines.append("請回覆選項「編號」，或直接補充說明您的問題。")
        return "\n".join(lines)

    @staticmethod
    def _parse_choice(reply: str, n_options: int) -> int | None:
        """解析「1 / 2 / 選2 / 第2個」這類編號回覆；無法解析回傳 None。"""
        text = reply.strip()
        mapping = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5}
        for zh, num in mapping.items():
            text = text.replace(zh, str(num))
        digits = "".join(ch for ch in text if ch.isdigit())
        if digits and len(text) <= 6:  # 短回覆才視為選編號，避免誤判長句
            idx = int(digits) - 1
            if 0 <= idx < n_options:
                return idx
        return None

    def _log(self, stage: str, message: str):
        if self.verbose:
            log_event(log, stage, message)
