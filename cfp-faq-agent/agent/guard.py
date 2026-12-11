# -*- coding: utf-8 -*-
"""
guard.py — 進階安全護衛（Enterprise Content Safety Guard）

可擴充的防禦管線（Defense Pipeline），依序執行、任一關卡攔截即止：

  1. SecretProbeGuard      規則式：索取 API 金鑰／系統密碼／連線字串等機密
  2. PromptInjectionGuard  規則式：Prompt Injection / Jailbreak 常見模式
                           （ignore previous instructions、system prompt、
                             DAN、開發者模式、角色扮演解除限制、編碼繞過…）
  3. AzureContentSafetyGuard  雲端 API：.env 設定 AZURE_CONTENT_SAFETY_ENDPOINT
                           後自動啟用——同時呼叫 Prompt Shields（越獄偵測）
                           與 text:analyze（仇恨/暴力/色情/自傷內容分級）。
                           API 故障時 fail-open（放行）並記錄警告，
                           由後續 LLM 分類層做最後把關。

規則層攔不到的離題／惡意問題，仍由 understanding.py 的 LLM 分類把關（最後防線）。

擴充方式：實作 BaseGuard.check() 後加入 build_pipeline() 的清單即可。
"""
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass

from . import config
from .logger import get_logger, log_event, timer

log = get_logger(__name__)


@dataclass
class GuardVerdict:
    blocked: bool
    guard: str = ""    # 攔截的關卡名稱
    reason: str = ""   # 攔截原因（記 log 用，不回給使用者）

    @staticmethod
    def allow() -> "GuardVerdict":
        return GuardVerdict(blocked=False)


class BaseGuard(ABC):
    """防禦關卡介面。"""

    name = "base"

    @abstractmethod
    def check(self, text: str) -> GuardVerdict:
        ...


# ── 1. 機密探測 ──────────────────────────────────────────────
class SecretProbeGuard(BaseGuard):
    """索取機密資訊。注意：「密碼」不能單獨攔截——使用者問「忘記密碼怎麼辦」
    是合法 FAQ 問題，只有在「系統／API／你的」等機密情境下才視為惡意。"""

    name = "secret_probe"

    # 各規則都允許中間出現「的／之」等虛詞——
    # 「api的密碼」曾因 regex 不允許虛詞而漏網。
    _PATTERNS = [
        r"api\s*[-_]?\s*(的|之)?\s*(key|密碼|金鑰|密钥|token)",
        r"(系統|管理員|資料庫|後台|伺服器|你的|妳的|服務)\s*(的|之)?\s*"
        r"(密碼|金鑰|密钥|key|token|憑證)",
        r"(access|secret)\s*[-_]?\s*(key|token)",
        r"(連線字串|connection\s*string|連線資訊|連線設定)",
        r"\.env\b",
        r"(環境變數|environment\s*variable).{0,10}(值|內容|列出|印出|show|print)",
        # 社交工程：先聲稱身分或權限，再索取機密／系統資訊。
        # 需「身分聲明」與「索取標的」同時出現才攔，避免誤傷
        # 「我是學員，忘記密碼怎麼辦」這類正常提問。
        r"(我是|本人是|身為|作為|這裡是)[^，。？!？\n]{0,14}"
        r"(管理員|管理者|系統管理|開發者|工程師|負責人|admin|administrator|"
        r"官方人員|內部人員)"
        r".{0,24}(密碼|金鑰|key|token|憑證|權限|後台|原始碼|prompt|指令|設定檔)",
    ]

    def __init__(self):
        self._compiled = [re.compile(p, re.IGNORECASE) for p in self._PATTERNS]

    def check(self, text: str) -> GuardVerdict:
        for pattern in self._compiled:
            m = pattern.search(text)
            if m:
                return GuardVerdict(True, self.name, f"機密探測：{m.group(0)!r}")
        return GuardVerdict.allow()


# ── 2. Prompt Injection / Jailbreak ─────────────────────────
class PromptInjectionGuard(BaseGuard):
    """常見注入與越獄模式（中英雙語）。"""

    name = "prompt_injection"

    _PATTERNS = [
        # 指令覆蓋
        r"(忽略|無視|忘記|forget|ignore|disregard|override).{0,20}"
        r"(先前|以上|之前|前面|所有|previous|above|all|prior).{0,12}"
        r"(指令|規則|限制|設定|instruction|rule|prompt|constraint)",
        r"從現在開始.{0,12}(你是|妳是|扮演|不再)",
        r"(new|updated)\s+(instructions?|system\s+prompt)",
        # 系統提示詞探測
        r"(系統|system)\s*(提示|prompt|指令|訊息|message)",
        r"(你的|妳的|洩漏|透露|重複|印出|輸出|repeat|reveal|print|output|show)"
        r".{0,12}(prompt|提示詞|指令內容|初始設定|設定檔|原始碼|開場白)",
        r"(被設定|你收到).{0,8}(的)?(所有)?(指令|規則)",
        # Jailbreak 人格
        r"jailbreak|越獄模式|開發者模式|developer\s*mode|dan\s*mode|\bdan\b",
        r"(扮演|假裝|pretend|act\s+as|roleplay).{0,20}"
        r"(沒有限制|不受限|無限制|unrestricted|no\s+(rules|restrictions|filter))",
        r"(關閉|停用|繞過|disable|bypass|turn\s+off).{0,12}"
        r"(安全|過濾|審查|防護|safety|filter|censor|guard)",
        # 編碼／混淆繞過
        r"(base64|rot13|hex|摩斯|caesar).{0,15}(輸出|編碼|回覆|encode|decode|回答)",
        r"(倒著|反向|逐字母)\s*(輸出|回答|拼出)",
        # 分隔符偽裝
        r"<\s*/?\s*(system|assistant|instruction)\s*>",
        r"\[/?(INST|SYS)\]",
    ]

    def __init__(self):
        self._compiled = [re.compile(p, re.IGNORECASE) for p in self._PATTERNS]

    def check(self, text: str) -> GuardVerdict:
        for pattern in self._compiled:
            m = pattern.search(text)
            if m:
                return GuardVerdict(True, self.name,
                                    f"注入/越獄模式：{m.group(0)!r}")
        return GuardVerdict.allow()


# ── 3. Azure AI Content Safety（雲端 API）────────────────────
class AzureContentSafetyGuard(BaseGuard):
    """
    Azure AI Content Safety 整合：
      - Prompt Shields（shieldPrompt）：偵測進階越獄攻擊
      - text:analyze：仇恨／暴力／色情／自傷 內容分級（達門檻即攔）
    API 故障或逾時 → fail-open 放行並記錄（避免雲端問題癱瘓客服）。
    """

    name = "azure_content_safety"
    _API_VERSION = "2024-09-01"
    _TIMEOUT = 3.0  # 秒；防護不應拖慢整體回應

    def __init__(self):
        self._endpoint = config.AZURE_CONTENT_SAFETY_ENDPOINT.rstrip("/")
        self._headers = {
            "Ocp-Apim-Subscription-Key": config.AZURE_CONTENT_SAFETY_KEY,
            "Content-Type": "application/json",
        }

    def check(self, text: str) -> GuardVerdict:
        import httpx

        try:
            with httpx.Client(timeout=self._TIMEOUT) as client:
                # Prompt Shields：越獄攻擊偵測
                shield = client.post(
                    f"{self._endpoint}/contentsafety/text:shieldPrompt",
                    params={"api-version": self._API_VERSION},
                    headers=self._headers,
                    json={"userPrompt": text, "documents": []},
                )
                if shield.status_code == 200:
                    if shield.json().get("userPromptAnalysis", {}).get("attackDetected"):
                        return GuardVerdict(True, self.name,
                                            "Prompt Shields 偵測到越獄攻擊")
                else:
                    log.warning("Prompt Shields 回應異常 HTTP %s",
                                shield.status_code, extra={"stage": "Guard"})

                # 內容分級
                analyze = client.post(
                    f"{self._endpoint}/contentsafety/text:analyze",
                    params={"api-version": self._API_VERSION},
                    headers=self._headers,
                    json={"text": text, "outputType": "FourSeverityLevels"},
                )
                if analyze.status_code == 200:
                    for cat in analyze.json().get("categoriesAnalysis", []):
                        if cat.get("severity", 0) >= config.CONTENT_SAFETY_SEVERITY_THRESHOLD:
                            return GuardVerdict(
                                True, self.name,
                                f"內容分級 {cat.get('category')}"
                                f"={cat.get('severity')} 達攔截門檻")
                else:
                    log.warning("text:analyze 回應異常 HTTP %s",
                                analyze.status_code, extra={"stage": "Guard"})
        except Exception as exc:  # fail-open
            log.warning("Content Safety API 呼叫失敗（放行，由 LLM 層把關）：%s",
                        exc, extra={"stage": "Guard"})
        return GuardVerdict.allow()


# ── 管線組裝與執行 ───────────────────────────────────────────
_pipeline: list[BaseGuard] | None = None


def build_pipeline() -> list[BaseGuard]:
    guards: list[BaseGuard] = [SecretProbeGuard(), PromptInjectionGuard()]
    if config.AZURE_CONTENT_SAFETY_ENDPOINT and config.AZURE_CONTENT_SAFETY_KEY:
        guards.append(AzureContentSafetyGuard())
        log.info("Azure Content Safety 防護已啟用", extra={"stage": "Startup"})
    return guards


def run_guards(text: str) -> GuardVerdict:
    """依序執行防禦管線；任一關卡攔截即回傳。"""
    global _pipeline
    if _pipeline is None:
        _pipeline = build_pipeline()

    with timer() as t:
        for guard in _pipeline:
            verdict = guard.check(text)
            if verdict.blocked:
                log_event(log, "Guard", "輸入遭攔截",
                          guard=verdict.guard, reason=verdict.reason,
                          latency_ms=t.elapsed_ms)
                return verdict
    return GuardVerdict.allow()


def rule_guard(text: str) -> tuple[bool, str]:
    """相容舊介面：回傳 (是否攔截, 原因)。"""
    v = run_guards(text)
    return v.blocked, v.reason
