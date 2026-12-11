# -*- coding: utf-8 -*-
"""解析「解析欄」的算式鏈並用 Python 重算，找出課程助手題庫中算術不自洽者。

只處理「能完全確定語意」的算式：純數字與 + - * / ^ ( ) % 與中文數量單位的鏈式等式。
任何含未定義變數、區間、或無法安全求值者 → 計入 skip，絕不猜測。
所有 mismatch 都會逐筆人工覆核後才採認。
"""
import re
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

_FW = str.maketrans({
    "＝": "=", "＋": "+", "－": "-", "×": "*", "✕": "*", "÷": "/", "／": "/",
    "（": "(", "）": ")", "％": "%", "，": "", ",": "", "　": " ", "．": ".",
    "［": "(", "］": ")", "〔": "(", "〕": ")", "【": "(", "】": ")",
    "｛": "(", "｝": ")", "﹝": "(", "﹞": ")", "·": "*", "∕": "/",
    "０": "0", "１": "1", "２": "2", "３": "3", "４": "4",
    "５": "5", "６": "6", "７": "7", "８": "8", "９": "9",
})
_UNIT_CH = "元年月月期個基數次人口倍歲口件張戶%"
_SAFE = re.compile(r"^[0-9+\-*/().%^ ]+$")
_OPS = re.compile(r"[+\-*/]")
_UNITS = [("億", "*100000000"), ("萬", "*10000"), ("千", "*1000"), ("百", "*100")]
_RANGE = re.compile(r"\d\s*(?:~|～|至|到|–|—)\s*\d")


def _expand(s):
    for zh, mul in _UNITS:
        s = re.sub(r"(\d+(?:\.\d+)?)" + zh, r"(\1" + mul + ")", s)
    return re.sub(r"(\d+(?:\.\d+)?)%", r"(\1/100)", s)


def _clean(expr):
    """把一段文字轉成可求值的算式；無法確定語意時回傳 None。"""
    if _RANGE.search(expr):
        return None
    s = expr.translate(_FW).strip()
    # 去掉開頭的編號（如「(1)」「（3）」）與中文標籤（如「舊制退休金14×2」→「14×2」）
    s = re.sub(r"^\s*\(\s*\d{1,2}\s*\)\s*", "", s)
    s = re.sub(r"^[一-鿿：:、>＞\s]*(?=[\d(])", "", s)
    s = _expand(s)
    # 只允許數字、運算符與量詞單位；其餘中文一律放棄
    if re.search(r"[一-鿿]", re.sub("[" + _UNIT_CH + "]", "", s)):
        return None
    s = re.sub("[" + _UNIT_CH.replace("%", "") + r"\s]", "", s)
    s = s.replace("^", "**")
    if not _SAFE.match(s.replace("**", "")) or not re.search(r"\d", s):
        return None
    return s


def _ev(s):
    try:
        v = eval(s, {"__builtins__": {}}, {})          # noqa: S307 受 _SAFE 白名單保護
    except Exception:
        return None
    return float(v) if isinstance(v, (int, float)) else None


_SCALES = (100.0, 1000.0, 10000.0, 100000000.0)


def _unit_only(la, ra, lv, rv):
    """兩側倍率剛好等於某個被省略的量詞（萬／億／百／%）→ 單位未標齊，非算術錯誤。"""
    has = lambda s: any(u in s for u in ("萬", "億", "千", "百")) or "%" in s
    if has(la) == has(ra):
        return False
    r = max(abs(lv), abs(rv)) / min(abs(lv), abs(rv))
    return any(abs(r - s) < s * 2e-3 for s in _SCALES)


def _join_chains(text):
    """續行合併：以 ＝/= 開頭的行接到上一行，還原跨行算式鏈。"""
    out = []
    for raw in text.split("\n"):
        ln = raw.strip()
        if not ln:
            continue
        # 續行：本行以 ＝ 開頭，或上一行以運算符／等號結尾（算式被換行切斷）
        if out and (re.match(r"^[=＝≒≈]", ln)
                    or re.search(r"[=＝≒≈+\-*/×÷＋－／(（]\s*$", out[-1])):
            out[-1] += ln
        else:
            out.append(ln)
    return out


def check_text(text):
    """回傳 (mismatches, verified, skipped)；mismatch = (左式, 左值, 右式, 右值)。"""
    mism, ok, skip, unit = [], 0, 0, 0
    if not text:
        return mism, ok, skip, unit
    for line in _join_chains(text):
        for seg in re.split(r"[。；;]|，(?=[一-鿿]{1,8}[=＝])", line):
            if not re.search(r"[=＝≒≈]", seg):
                continue
            parts = [p for p in re.split(r"[=＝≒≈]", seg) if p.strip()]
            if len(parts) < 2:
                continue
            vals = [(p.strip(), _clean(p)) for p in parts]
            vals = [(p, c, _ev(c) if c else None) for p, c in vals]
            for (la, lc, lv), (ra, rc, rv) in zip(vals, vals[1:]):
                if lv is None or rv is None:
                    skip += 1
                    continue
                # 兩邊都無運算符 → 只是數字改寫，不是算式
                if not _OPS.search(lc) and not _OPS.search(rc):
                    skip += 1
                    continue
                tol = max(abs(rv), abs(lv)) * 5e-3 + 1.0   # 容許四捨五入／進位到元
                if abs(lv - rv) <= tol:
                    ok += 1
                    continue
                # 僅一側標了萬／億／%：視為單位標示未對齊，不算算術錯誤
                if lv and rv and _unit_only(la, ra, lv, rv):
                    unit += 1
                    continue
                mism.append((la, lv, ra, rv))
    return mism, ok, skip, unit
