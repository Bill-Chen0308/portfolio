"""
ai.py ── 跟 AI 大腦「講電話」的地方
================================================
整個檔案只做一件事：把「人設 + 對話紀錄」送給 AI，把回覆拿回來。
支援三種服務：
  - gemini：Google Gemini（有免費額度，推薦初學者）
  - openai：OpenAI 或任何相容 OpenAI 格式的服務
  - azure ：Azure OpenAI（公司帳號常見；要填 endpoint + 部署名稱）
"""

import os
import requests
from dotenv import load_dotenv

load_dotenv()  # 讀取 .env 檔案裡的設定

# 執行中的設定（可以從網頁介面臨時修改，不會寫回檔案）
SETTINGS = {
    "provider": os.getenv("AI_PROVIDER", "gemini").lower(),
    "gemini_key": os.getenv("GEMINI_API_KEY", "").strip(),
    "gemini_model": os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
    "openai_key": os.getenv("OPENAI_API_KEY", "").strip(),
    "openai_base": os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
    "openai_model": os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
    "azure_key": os.getenv("AZURE_OPENAI_API_KEY", "").strip(),
    "azure_endpoint": "",   # 下面用 normalize 處理
    "azure_deployment": os.getenv("AZURE_OPENAI_DEPLOYMENT", "").strip(),
    "azure_version": os.getenv("AZURE_OPENAI_API_VERSION", "2024-10-21"),
}

PLACEHOLDER = "在這裡貼上你的金鑰"


def normalize_azure_endpoint(url: str) -> str:
    """
    Azure 給的網址有好幾種長相，聊天 API 只需要「主機」那一段：
      https://xxx.openai.azure.com/                       → OK
      https://xxx.services.ai.azure.com/api/projects/yyy  → 只留 https://xxx.services.ai.azure.com
      https://xxx.cognitiveservices.azure.com/openai/...  → 只留 https://xxx.cognitiveservices.azure.com
    """
    from urllib.parse import urlparse
    url = url.strip()
    if not url:
        return ""
    if "://" not in url:
        url = "https://" + url
    u = urlparse(url)
    return f"{u.scheme}://{u.netloc}"


SETTINGS["azure_endpoint"] = normalize_azure_endpoint(os.getenv("AZURE_OPENAI_ENDPOINT", ""))


def has_key() -> bool:
    """有沒有設定好金鑰？"""
    p = SETTINGS["provider"]
    if p == "openai":
        return bool(SETTINGS["openai_key"])
    if p == "azure":
        return bool(SETTINGS["azure_key"] and SETTINGS["azure_endpoint"] and SETTINGS["azure_deployment"])
    return bool(SETTINGS["gemini_key"]) and SETTINGS["gemini_key"] != PLACEHOLDER


def current_model() -> str:
    p = SETTINGS["provider"]
    if p == "openai":
        return SETTINGS["openai_model"]
    if p == "azure":
        return SETTINGS["azure_deployment"]
    return SETTINGS["gemini_model"]


def guess_provider(key: str) -> str | None:
    """看金鑰長相猜是哪一家（只是提醒用，猜不到就回 None）"""
    if key.startswith("AIza"):
        return "gemini"
    if key.startswith("sk-"):
        return "openai"
    if len(key) in (32, 84) and all(c in "0123456789abcdefABCDEF" for c in key):
        return "azure"
    return None


def ask_ai(system_prompt: str, messages: list[dict]) -> str:
    """
    system_prompt：AI 的人設（工作說明書）
    messages：對話紀錄，格式 [{"role": "user"|"assistant", "content": "..."}]
    回傳：AI 的回覆文字
    """
    if not has_key():
        raise RuntimeError("尚未設定 API 金鑰")

    try:
        if SETTINGS["provider"] == "openai":
            return _ask_openai(system_prompt, messages)
        if SETTINGS["provider"] == "azure":
            return _ask_azure(system_prompt, messages)
        return _ask_gemini(system_prompt, messages)
    except requests.exceptions.ConnectionError:
        raise RuntimeError("連不到 AI 服務：請確認網路，以及（Azure／相容服務的）網址有沒有打錯")
    except requests.exceptions.Timeout:
        raise RuntimeError("AI 服務回應逾時，請稍後再試")


def _explain(resp, service: str) -> str:
    """把服務回傳的一大包錯誤 JSON，濃縮成一句人看得懂的話"""
    try:
        msg = resp.json().get("error", {}).get("message") or resp.text[:200]
    except ValueError:
        msg = resp.text[:200]
    hint = ""
    if resp.status_code in (400, 401, 403) and ("key" in msg.lower() or "auth" in msg.lower()):
        hint = "（金鑰無效，或金鑰與所選的「AI 服務」不是同一家：請到 ⚙️ 設定確認）"
    elif resp.status_code == 404 and service == "azure":
        hint = "（找不到部署：請確認 endpoint 與部署名稱）"
    elif resp.status_code == 429:
        hint = "（請求太頻繁或額度用完，等一下再試）"
    return f"{service} 回傳錯誤 {resp.status_code}：{msg} {hint}".strip()


# ─────────────────────────────────────────────
# Google Gemini
# ─────────────────────────────────────────────
def _ask_gemini(system_prompt: str, messages: list[dict]) -> str:
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{SETTINGS['gemini_model']}:generateContent?key={SETTINGS['gemini_key']}"
    )
    # Gemini 把「assistant」叫做「model」
    contents = [
        {"role": "model" if m["role"] == "assistant" else "user",
         "parts": [{"text": m["content"]}]}
        for m in messages
    ]
    body = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {"temperature": 0.7},
    }
    resp = requests.post(url, json=body, timeout=60)
    if resp.status_code != 200:
        raise RuntimeError(_explain(resp, "Gemini"))
    data = resp.json()
    try:
        return data["candidates"][0]["content"]["parts"][0]["text"]
    except (KeyError, IndexError):
        raise RuntimeError(f"Gemini 回覆格式不如預期：{str(data)[:300]}")


# ─────────────────────────────────────────────
# OpenAI（或相容格式）
# ─────────────────────────────────────────────
def _ask_openai(system_prompt: str, messages: list[dict]) -> str:
    url = f"{SETTINGS['openai_base']}/chat/completions"
    headers = {"Authorization": f"Bearer {SETTINGS['openai_key']}"}
    body = {
        "model": SETTINGS["openai_model"],
        "messages": [{"role": "system", "content": system_prompt}] + messages,
        "temperature": 0.7,
    }
    resp = requests.post(url, json=body, headers=headers, timeout=60)
    if resp.status_code != 200:
        raise RuntimeError(_explain(resp, "OpenAI"))
    return resp.json()["choices"][0]["message"]["content"]


# ─────────────────────────────────────────────
# Azure OpenAI（公司帳號常見）
#   網址長這樣：https://<資源名>.openai.azure.com/openai/deployments/<部署名>/chat/completions?api-version=...
#   金鑰放在 api-key 標頭（跟 OpenAI 的 Bearer 不同）
# ─────────────────────────────────────────────
def _ask_azure(system_prompt: str, messages: list[dict]) -> str:
    url = (f"{SETTINGS['azure_endpoint']}/openai/deployments/{SETTINGS['azure_deployment']}"
           f"/chat/completions?api-version={SETTINGS['azure_version']}")
    headers = {"api-key": SETTINGS["azure_key"]}
    body = {
        "messages": [{"role": "system", "content": system_prompt}] + messages,
    }
    resp = requests.post(url, json=body, headers=headers, timeout=60)
    if resp.status_code != 200:
        raise RuntimeError(_explain(resp, "azure"))
    return resp.json()["choices"][0]["message"]["content"]
