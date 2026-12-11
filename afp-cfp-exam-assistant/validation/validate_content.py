"""內容層驗證：解析本身是否自洽，而不是工具算得對不對。

現有的 validate_* 驗的是「工具算得對不對」；這一支驗的是「題目與解析寫得對不對」。
三項檢查皆為確定性比對，不呼叫任何模型：

  C1 算式自洽    解析裡的算式，重算後必須等於它自己寫的結果
  C2 答案層命中  解析算出的結論值，必須命中公布答案那個選項
  C3 記號完整性  把可疑數字拆成 base^exp，若能重現結果即確認上標在轉存時遺失

已確認且已回報的缺陷記在 content_known_findings.json 作為基準線；
本程式只在出現「新」缺陷時失敗，否則既有缺陷會讓閘門永遠紅燈而失去意義。

重要：自動標記不等於缺陷。每一筆新標記都必須人工覆核後，才可加入基準線或修正題目。

公開版改動：知識庫路徑改由 _paths 提供（預設合成樣本）；基準線預設讀
sample_data/content_known_findings.sample.json（可用 EXAM_BASELINE 覆寫）；
報告輸出到 out/content_validation.json；原版列出的三筆「無法自動偵測的已知缺陷」
涉及真實題目，改為只保留缺陷類型的描述。
"""
import hashlib
import json
import os
import re
import sys
import warnings
from pathlib import Path

warnings.filterwarnings('ignore', category=SyntaxWarning)

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.stdout.reconfigure(encoding='utf-8')
import _paths                                                     # noqa: E402

# ─────────────────────────── 共用：算式正規化 ───────────────────────────
FW = str.maketrans({
    '＝': '=', '＋': '+', '－': '-', '−': '-', '–': '-', '—': '-',
    '×': '*', '✕': '*', '＊': '*', '÷': '/', '／': '/',
    '（': '(', '）': ')', '［': '(', '］': ')', '〔': '(', '〕': ')',
    '【': '(', '】': ')', '｛': '(', '｝': ')', '﹝': '(', '﹞': ')',
    '％': '%', '，': '', ',': '', '　': ' ', '．': '.',
    '０': '0', '１': '1', '２': '2', '３': '3', '４': '4',
    '５': '5', '６': '6', '７': '7', '８': '8', '９': '9'})
UNIT_CH = '元年月期個基數次人口倍歲口件張戶%'
SAFE = re.compile(r'^[0-9+\-*/(). %]+$')
OPS = re.compile(r'[+\-*/]')
SCALE = [('億', '*100000000'), ('萬', '*10000'), ('千', '*1000'), ('百', '*100')]
RANGE = re.compile(r'\d\s*(?:~|～|至|到|–|—)\s*\d')
SCALES = (100.0, 1000.0, 10000.0, 100000000.0)


def _expand(s):
    for zh, mul in SCALE:
        s = re.sub(r'(\d+(?:\.\d+)?)' + zh, r'(\1' + mul + ')', s)
    return re.sub(r'(\d+(?:\.\d+)?)%', r'(\1/100)', s)


def _clean(expr):
    """一段文字 → 可求值算式；語意無法確定時回 None（絕不猜測）。"""
    if RANGE.search(expr):
        return None
    s = expr.translate(FW).strip()
    s = re.sub(r'^\s*\(\s*\d{1,2}\s*\)\s*', '', s)            # 去編號 (1)
    s = re.sub(r'^[一-鿿：:、>＞\s]*(?=[\d(])', '', s)  # 去中文標籤
    s = _expand(s)
    if re.search(r'[一-鿿]', re.sub('[' + UNIT_CH + ']', '', s)):
        return None
    s = re.sub('[' + UNIT_CH.replace('%', '') + r'\s]', '', s).replace('^', '**')
    if not SAFE.match(s.replace('**', '')) or not re.search(r'\d', s):
        return None
    return s


def _ev(s):
    try:
        v = eval(s, {'__builtins__': {}}, {})          # noqa: S307 受 SAFE 白名單保護
    except Exception:
        return None
    return float(v) if isinstance(v, (int, float)) else None


def _unit_only(la, ra, lv, rv):
    """兩側倍率剛好等於被省略的量詞 → 單位未標齊，不算算術錯誤。"""
    has = lambda t: any(u in t for u in ('萬', '億', '千', '百')) or '%' in t
    if has(la) == has(ra) or not lv or not rv:
        return False
    r = max(abs(lv), abs(rv)) / min(abs(lv), abs(rv))
    return any(abs(r - s) < s * 2e-3 for s in SCALES)


def _join(text):
    """續行合併：本行以 ＝ 開頭，或上一行以運算符結尾（算式被換行切斷）。"""
    out = []
    for raw in text.split('\n'):
        ln = raw.strip()
        if not ln:
            continue
        if out and (re.match(r'^[=＝≒≈]', ln)
                    or re.search(r'[=＝≒≈+\-*/×÷＋－／(（]\s*$', out[-1])):
            out[-1] += ln
        else:
            out.append(ln)
    return out


def check_arithmetic(expl):
    """C1：回傳 [(左式, 左值, 右式, 右值)]。"""
    bad = []
    for line in _join(expl or ''):
        for seg in re.split(r'[。；;]|，(?=[一-鿿]{1,8}[=＝])', line):
            if not re.search(r'[=＝≒≈]', seg):
                continue
            parts = [p for p in re.split(r'[=＝≒≈]', seg) if p.strip()]
            if len(parts) < 2:
                continue
            vals = [(p.strip(), _clean(p)) for p in parts]
            vals = [(p, c, _ev(c) if c else None) for p, c in vals]
            for (la, lc, lv), (ra, rc, rv) in zip(vals, vals[1:]):
                if lv is None or rv is None:
                    continue
                if not OPS.search(lc) and not OPS.search(rc):
                    continue
                if abs(lv - rv) <= max(abs(rv), abs(lv)) * 5e-3 + 1.0:
                    continue
                if _unit_only(la, ra, lv, rv):
                    continue
                bad.append((la, lv, ra, rv))
    return bad


# ─────────────────────────── C2：答案層命中 ───────────────────────────
CIRCLED = {'①': '1', '②': '2', '③': '3', '④': '4', '⑤': '5',
           '⑴': '1', '⑵': '2', '⑶': '3', '⑷': '4', '⑸': '5',
           '❶': '1', '❷': '2', '❸': '3', '❹': '4'}
NUM = re.compile(r'(-?[\d,]+(?:\.\d+)?)\s*(億|萬|千)?\s*(%)?')
SC = {'億': 1e8, '萬': 1e4, '千': 1e3, None: 1.0}
COUNTING = re.compile(r'^\s*[\d一二三四五六七八九十]+\s*項\s*$')
RANGEY = re.compile(r'以上|以下|至|~|～|之間')


def norm_label(x):
    if x is None:
        return None
    s = re.sub(r'^(正確答案|答案|Ans)\s*[:：]?\s*', '', str(x).strip())
    for k, v in CIRCLED.items():
        s = s.replace(k, v)
    m = re.search(r'[（(]?\s*([1-5A-Da-d])\s*[）)]?', s)
    return m.group(1).upper() if m else None


def _nums(t):
    out = []
    for m in NUM.finditer((t or '').translate(FW)):
        try:
            out.append((float(m.group(1).replace(',', '')) * SC.get(m.group(2), 1.0),
                        bool(m.group(3))))
        except ValueError:
            pass
    return out


def _opt_value(t):
    """選項若為單一數值型回傳其值；計數／區間／敘述型回 None。"""
    t = (t or '').strip()
    if not t or COUNTING.match(t) or RANGEY.search(t):
        return None
    vs = _nums(t)
    if len(vs) != 1:
        return None
    rest = re.sub(r'[\d,.\s億萬千元%年月期個人倍口張件歲約為是的新臺台幣NTD$:：，,、。()（）+-]',
                  '', t.translate(FW))
    return vs[0][0] if len(rest) <= 1 else None


def _final_values(expl):
    """結論候選：最後 3 個出現在 ＝ 之後的數值。"""
    segs = re.split(r'[＝=]', (expl or '').translate(FW))
    out = []
    for seg in reversed(segs[1:]):
        out += [v for v, _ in _nums(seg[:40])]
        if len(out) >= 3:
            break
    return out[:3]


def _same(a, b):
    """容 2%，並吸收正負號、百分比/小數、萬元單位的表示差異。"""
    if not b:
        return False
    for x in (a, abs(a)):
        for y in (x, x * 100, x / 100, x * 1e4, x / 1e4):
            if abs(y - b) <= abs(b) * 0.02:
                return True
    return False


def check_answer_hit(expl, answer, options):
    """C2：結論值明確命中某選項、但不是公布答案 → 回傳 (公布, 命中)。"""
    ans = norm_label(answer)
    numeric = {norm_label(o.get('label')): _opt_value(o.get('text')) for o in options}
    numeric = {k: v for k, v in numeric.items() if k and v is not None}
    if len(numeric) < 3 or ans not in numeric:
        return None
    fins = _final_values(expl)
    if not fins:
        return None
    hits = sorted({k for k, ov in numeric.items() for fv in fins if _same(fv, ov)})
    if not hits or ans in hits or len(hits) != 1:
        return None
    return (ans, hits[0])


# ─────────────────────────── C3：記號完整性 ───────────────────────────
EXPPAT = re.compile(
    r'([\d,，.()＋+\-×*÷/／％%萬億 \t]{2,46}?)\s*([×*÷/／])\s*(\d\.\d{3,})\s*'
    r'(?:[－\-−]\s*(\d{1,2}))?\s*[＝=]\s*([\d,，]+(?:\.\d+)?)')
SCALE2 = {'萬': 1e4, '億': 1e8}


def _val(t):
    s = t.translate(FW)
    mul = 1.0
    for z, m in SCALE2.items():
        if z in s:
            mul, s = m, s.replace(z, '')
    s = re.sub(r'(\d+(?:\.\d+)?)%', r'(\1/100)', s)
    s = re.sub(r'\s', '', s)
    if not SAFE.match(s.replace('%', '')) or not re.search(r'\d', s):
        return None
    try:
        return eval(s, {'__builtins__': {}}, {}) * mul      # noqa: S307
    except Exception:
        return None


def check_notation(expl):
    """C3：回傳 [(原文, 應為)]；自驗證——拆成 base^exp 後能重現結果才算。"""
    found, text = [], expl or ''
    for m in EXPPAT.finditer(text):
        lhs, op, b, neg, res = m.groups()
        A, R = _val(lhs), _val(res)
        if A is None or R is None or not A or not R:
            continue
        tail = text[m.end():m.end() + 4].lstrip()
        if tail[:1] in SCALE2:
            R *= SCALE2[tail[:1]]
        try:                                   # 原文照字面就正確 → 不是缺陷
            lit = A * float(b) if op in '×*' else A / float(b)
            if abs(lit - R) <= abs(R) * 2e-3:
                continue
        except Exception:
            continue
        cands = []
        if neg:
            cands += [(float(b), -float(neg)), (float(b), float(neg))]
        digits = b.split('.')[1]
        for k in range(1, len(digits)):
            base, e = float(b.split('.')[0] + '.' + digits[:k]), digits[k:]
            if e.isdigit():
                cands += [(base, float(e)), (base, -float(e))]
        for base, e in cands:
            try:
                v = A * base ** e if op in '×*' else A / base ** e
            except Exception:
                continue
            if abs(v - R) <= abs(R) * 2e-3:
                found.append((m.group(0).strip()[:60], f'{base:g}^{e:g}'))
                break
    return found


# ─────────────────────────── 主流程 ───────────────────────────
def main():
    con = _paths.connect()
    baseline_path = Path(os.environ.get(
        'EXAM_BASELINE', _paths.sample('content_known_findings.sample.json')))
    known = set()
    if baseline_path.exists():
        known = {(f['question_id'], f['check'], f['evidence'])
                 for f in json.loads(baseline_path.read_text('utf-8'))['findings']}

    findings, scanned = [], dict(arithmetic=0, answer_hit=0, notation=0)
    for q in con.execute('SELECT * FROM questions'):
        qid, expl = q['question_id'], q['explanation'] or ''
        md = json.loads(q['metadata_json'] or '{}')
        sq = md.get('source_question') or {}
        label = f"{q['document_title']} 第{q['number']}題"

        if expl:
            scanned['arithmetic'] += 1
            for la, lv, ra, rv in check_arithmetic(expl):
                findings.append(dict(question_id=qid, label=label, check='C1-算式不自洽',
                                     evidence=f'{la}={lv:.6g} 但解析寫 {ra}'))
            scanned['notation'] += 1
            for raw, should in check_notation(expl):
                findings.append(dict(question_id=qid, label=label, check='C3-記號遺失',
                                     evidence=f'{raw} 應為 {should}'))
        opts = sq.get('options') or []
        if expl and opts:
            hit = check_answer_hit(expl, sq.get('answer'), opts)
            if hit is not None:
                scanned['answer_hit'] += 1
                findings.append(dict(question_id=qid, label=label, check='C2-結論指向他選項',
                                     evidence=f'公布答案 {hit[0]}，解析結論指向 {hit[1]}'))
            elif len(opts) >= 3:
                scanned['answer_hit'] += 1

    new = [f for f in findings
           if (f['question_id'], f['check'], f['evidence']) not in known]
    acknowledged = len(findings) - len(new)

    report = dict(
        passed=not new,
        checks=sum(scanned.values()),
        scanned=scanned,
        findings_total=len(findings),
        findings_known=acknowledged,
        findings_new=len(new),
        new_findings=new,
        all_findings=findings,
        scope='解析內部一致性的確定性比對：算式重算、結論值與公布答案選項的命中、'
              '數學記號遺失的自驗證掃描。不呼叫模型、不判斷法規適用、'
              '不驗證題目的法律見解是否正確，也不保證抓到所有內容缺陷。',
        not_tested=['法規見解正確性（需領域審查）',
                    '概念判斷題的對錯（選項為文字敘述，無數值可比）',
                    '解析步驟的教學品質',
                    '題幹是否自足（案例題拆單題的完整性）',
                    '公式記號定義是否正確（數值對但公式寫錯者，見 '
                    'known_defects_not_auto_detected）',
                    '法律命題層的答案／解析矛盾（選項為文字敘述、解析肯定了'
                    '公布答案以外的選項；C2 只比對數值命中，無法覆蓋）'],
        known_defects_not_auto_detected=[
            dict(defect='題幹提示的比率與解析實際使用的比率互相矛盾',
                 why_not_detected='算式本身自洽，衝突在題幹與解析之間；比率比對的誤判率偏高，'
                                  '未納入閘門（批次驗證器 C2 仍會列出供人工覆核）'),
            dict(defect='文字選項題：解析的法律結論肯定了公布答案以外的選項',
                 why_not_detected='選項皆為文字敘述、無數值可比，C2 結構上無法覆蓋；'
                                  '屬命題層判讀，由 Skill 留存題盲測發現'),
            dict(defect='公式記號定義錯誤（數值正確、公式寫錯，例如缺連加符號）',
                 why_not_detected='需要領域知識判讀，非確定性比對可及'),
        ],
        review_policy='自動標記不等於缺陷。每一筆 new_findings 都必須人工覆核；'
                      '覆核成立則修正題目，覆核不成立則連同理由加入 '
                      'content_known_findings.json。',
        tested_files_sha256={p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                             for p in [Path(__file__).resolve(), _paths.kb_db()]})
    _paths.out('content_validation.json').write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    print(json.dumps(dict(passed=report['passed'], checks=report['checks'],
                          findings_total=len(findings), known=acknowledged,
                          new=len(new)), ensure_ascii=False))
    for f in new:
        print(f"NEW  {f['check']}  {f['label']}  {f['evidence'][:90]}")
    assert not new, f'出現 {len(new)} 筆未覆核的新內容缺陷，見 out/content_validation.json'


if __name__ == '__main__':
    main()
