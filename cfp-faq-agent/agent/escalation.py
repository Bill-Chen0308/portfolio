# -*- coding: utf-8 -*-
"""
轉人工信件（Escalation）

查無資料而需要人工處理、或回答本身指示「請來信」時，替使用者準備一封
寫給承辦單位的信件草稿：
  收件者 = 先分「CFP／一般」課程，再依問題主題查路由表
  寄件者 = 使用者本人（正式版由登入帳號帶入；目前由使用者的郵件程式決定）
  主旨／內文 = 依課程類型與主題預填，並列出該承辦單位需要的資訊

本模組只「產生草稿」（mailto 連結），不寄信。寄信動作交給使用者自己的
郵件程式，因此系統永遠不會在使用者不知情的情況下發出任何信件。
測試模式下，收件者一律改導到測試信箱，避免誤寄給真實承辦單位。
"""
import json
import re
import threading
from urllib.parse import quote

from . import config
from .logger import get_logger

log = get_logger("cfp.escalation")
_lock = threading.Lock()

_EMAIL_RE = re.compile(r"^[\w.+-]+@[\w-]+(\.[\w-]+)+$")
SCOPES = ("CFP", "一般")
_FIELDS_DEFAULT = ["姓名", "課程名稱／期別", "聯絡電話"]


# ── 路由表 ────────────────────────────────────────────────────
def _scoped(section: dict) -> dict:
    """
    routes / fields 都是 {"CFP": {...}, "一般": {...}}。
    若讀到舊版的扁平格式 {主題: 值}，視為兩種課程共用。
    """
    section = section or {}
    if any(k in SCOPES for k in section):
        return {sc: dict(section.get(sc) or {}) for sc in SCOPES}
    return {sc: dict(section) for sc in SCOPES}


def load_routes() -> dict:
    try:
        with open(config.ESCALATION_ROUTES_PATH, encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        data = {}
    except (OSError, ValueError) as exc:
        log.error("路由表讀取失敗，改用預設信箱：%s", exc,
                  extra={"stage": "Escalation"})
        data = {}
    default = str(data.get("default") or "").strip() \
        or config.ESCALATION_TEST_EMAIL
    return {
        "default": default,
        "routes": _scoped(data.get("routes")),
        "fields": _scoped(data.get("fields")),
        "fields_default": data.get("fields_default") or list(_FIELDS_DEFAULT),
        "external": data.get("external") or {},
    }


def save_routes(default: str, routes: dict) -> tuple[bool, str]:
    """
    寫回收件信箱。routes 為 {"CFP": {主題: 信箱}, "一般": {主題: 信箱}}。
    欄位模板等其他設定原樣保留。回傳 (是否成功, 訊息)。
    """
    default = (default or "").strip()
    if not _EMAIL_RE.match(default):
        return False, f"預設信箱格式不正確：{default!r}"
    clean = {sc: {} for sc in SCOPES}
    for sc, table in _scoped(routes).items():
        for topic, mail in table.items():
            topic, mail = str(topic).strip(), str(mail or "").strip()
            if not topic:
                continue
            if not _EMAIL_RE.match(mail):
                return False, f"「{sc}／{topic}」的信箱格式不正確：{mail!r}"
            clean[sc][topic] = mail
    keep = load_routes()
    try:
        with open(config.ESCALATION_ROUTES_PATH, encoding="utf-8") as f:
            body = json.load(f)
    except (OSError, ValueError):
        body = {}
    body.update({"default": default, "routes": clean,
                 "fields": keep["fields"],
                 "fields_default": keep["fields_default"],
                 "external": keep["external"]})
    try:
        with _lock, open(config.ESCALATION_ROUTES_PATH, "w",
                         encoding="utf-8") as f:
            json.dump(body, f, ensure_ascii=False, indent=2)
        n = sum(len(v) for v in clean.values())
        log.info("路由表已更新（%d 筆）", n, extra={"stage": "Escalation"})
        return True, "已儲存"
    except OSError as exc:
        return False, f"寫入失敗：{exc}"


def normalize_scope(scope) -> str | None:
    """把各處的表示法統一成 'CFP' / '一般' / None。"""
    if scope is True or scope == "CFP":
        return "CFP"
    if scope is False or scope in ("GENERAL", "一般"):
        return "一般"
    return None


def resolve_recipient(scope: str | None, topic: str | None) -> tuple[str, str]:
    """
    依課程類型與主題決定收件單位信箱。回傳 (信箱, 說明標籤)。
    測試模式下一律回傳測試信箱——這是防止誤寄的最後一道關卡。
    """
    table = load_routes()
    scope = normalize_scope(scope)
    mail = ""
    if scope and topic:
        mail = table["routes"][scope].get(topic, "")
    label_scope = {"CFP": "CFP 課程", "一般": "一般課程"}.get(scope, "課程")
    if mail:
        label = f"{label_scope}／{topic} 承辦單位"
    else:
        mail = table["default"]
        label = f"{label_scope}客服中心"
    if config.ESCALATION_TEST_MODE:
        return config.ESCALATION_TEST_EMAIL, f"{label}（測試模式，改導至測試信箱）"
    return mail, label


def fields_for(scope: str | None, topic: str | None) -> list[str]:
    table = load_routes()
    scope = normalize_scope(scope)
    if scope and topic:
        got = table["fields"][scope].get(topic)
        if got:
            return list(got)
    return list(table["fields_default"])


# ── 信件草稿 ──────────────────────────────────────────────────
# 回答中「請來信至 xxx@example.org」這類指示：答了，但其實是叫使用者去寫信。
_MAIL_IN_TEXT = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_ASK_TO_MAIL = re.compile(r"來信|寄信|寄至|mail\s*至|e-?mail\s*至|信箱", re.I)


_REFER = re.compile(r"洽|聯繫|聯絡|詢問|請向|請至")


def external_contact_in_reply(reply: str) -> dict | None:
    """
    回答若把使用者導向本機構以外的單位（如協會），回傳該單位的官方聯絡方式。
    這類事項本機構不承辦，給信件草稿只會寄錯單位，改給官網與電話。
    """
    if not reply or not _REFER.search(reply):
        return None
    for key, org in load_routes()["external"].items():
        if any(m in reply for m in org.get("match", [key])):
            return {"reason": "external", "org": org.get("name", key),
                    "site": org.get("site", ""), "phone": org.get("phone", "")}
    return None


def mailbox_in_reply(reply: str) -> str | None:
    """回答若指示使用者寫信到某信箱，回傳該信箱；否則 None。"""
    if not reply or not _ASK_TO_MAIL.search(reply):
        return None
    m = _MAIL_IN_TEXT.search(reply)
    return m.group(0) if m else None


def build_draft(question: str, scope, topic: str | None,
                session_id: str = "", intended_to: str | None = None,
                reason: str = "no_match") -> dict:
    """
    組出信件草稿。scope 可為 'CFP'／'一般'／True／False／None。
    前端以 mailto 連結開啟使用者的郵件程式，寄件者由該程式決定。
    """
    scope = normalize_scope(scope)
    if intended_to:
        # 回答已明確指定收件信箱 → 以它為準（測試模式仍一律改導測試信箱）
        to, label = intended_to, f"{intended_to}（回答中指定的承辦信箱）"
        if config.ESCALATION_TEST_MODE:
            to = config.ESCALATION_TEST_EMAIL
            label = f"{intended_to}（測試模式，改導至測試信箱）"
    else:
        to, label = resolve_recipient(scope, topic)

    scope_word = {"CFP": "CFP 課程", "一般": "一般課程"}.get(scope, "課程")
    subject = f"【{scope_word}諮詢】{_shorten(question, 40)}"
    intro = ("我透過 CFP 小助手詢問了以下問題，系統表示需要由專人協助，煩請回覆："
             if reason == "no_match" else
             "我透過 CFP 小助手詢問了以下問題，依回覆說明需來信辦理，煩請協助：")
    body_lines = [
        "承辦人員您好：",
        "",
        intro,
        "",
        f"問題：{question.strip()}",
        f"課程類型：{scope_word}" if scope else "課程類型：（請註明是 CFP 課程或一般課程）",
        "",
        "（以下資訊請協助補充，以利查詢；不適用的項目可留白）",
    ]
    for f in fields_for(scope, topic):
        body_lines.append(f if f.startswith("※") else f"{f}：")   # ※ 開頭是提醒，不是欄位
    body_lines += ["", "謝謝！"]
    if session_id:
        body_lines += ["", f"— 對話編號：{session_id[:12]}"]
    body = "\n".join(body_lines)
    return {
        "to": to,
        "to_label": label,
        "subject": subject,
        "body": body,
        "mailto": f"mailto:{to}?subject={quote(subject)}&body={quote(body)}",
        "scope": scope,          # 'CFP' / '一般' / None
        "topic": topic or "",
        "reason": reason,        # no_match：查無資料轉人工／reply_asks：回答指示來信
        "test_mode": config.ESCALATION_TEST_MODE,
        "from_hint": "登入後將自動帶入您的帳號信箱",
    }


def _shorten(text: str, n: int) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    return text if len(text) <= n else text[:n] + "…"
