# -*- coding: utf-8 -*-
"""獨立複驗 answer_engine.py：Decimal 參考值 vs 浮點模型、捨入政策、邊界篩檢。

公開版改動：受測模組是團隊既有的 answer_engine.py／calculators.py，未隨本 repo 公開；
改由環境變數 EXAM_COURSE_KB_DIR 指定其位置，未設定時直接略過。
"""
import json
import os
import subprocess
import sys
from decimal import Decimal

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

KB_DIR = os.environ.get("EXAM_COURSE_KB_DIR")
if not KB_DIR or not os.path.isdir(KB_DIR):
    print("略過：受測模組（calculators.py／answer_engine.py）屬團隊既有程式，未隨本 repo 公開。")
    print("若有權限取得原始知識庫，設定 EXAM_COURSE_KB_DIR 指向其 course_kb 資料夾後再執行。")
    sys.exit(0)
KB = KB_DIR
sys.path.insert(0, KB)
os.chdir(KB)
import answer_engine as E          # noqa: E402
import calculators as C            # noqa: E402

OK, BAD = [], []


def chk(name, cond, detail=""):
    (OK if cond else BAD).append(name + "  " + detail)
    print(("PASS" if cond else "FAIL") + "  " + name + "  " + detail)


def P(places, mode, scale="number"):
    return dict(places=places, mode=mode, scale=scale, unit="元")


print("== 1. exact_reference（Decimal）與 calculators（float）是否一致 ==")
CASES = [
    ("ratio", dict(numerator=7, denominator=3)),
    ("funding_gap", dict(need=5000000, available=1234567)),
    ("net_worth", dict(assets=12345678, liabilities=4321000)),
    ("pe_price", dict(eps=8.35, pe=15.2)),
    ("sustainable_growth", dict(roe=0.153, retention=0.62)),
    ("capm", dict(risk_free=0.021, beta=1.37, market_return=0.0915)),
    ("benefit_base", dict(wage_base=45800, units=43, factor=0.7,
                      parameter_version="115年度")),
    ("residual_compensation", dict(liability=3000000, eligible_offsets=1250000)),
    ("residual_compensation", dict(liability=1000000, eligible_offsets=4000000)),
    ("holding_return", dict(start=103.5, end=121.75, income=5.25, costs=2.1)),
    ("compound_fv", dict(pv=1234567, rate=0.0375, periods=17)),
    ("compound_pv", dict(fv=9876543, rate=0.0425, periods=23)),
    ("real_rate", dict(nominal=0.0635, inflation=0.0218)),
    ("period_rate", dict(annual_effective=0.1268250301, periods_per_year=12)),
    ("annuity_fv", dict(payment=12500, rate=0.004, periods=240, due=False)),
    ("annuity_fv", dict(payment=12500, rate=0.004, periods=240, due=True)),
    ("annuity_pv", dict(payment=37500, rate=0.0045, periods=300, due=False)),
    ("annuity_pv", dict(payment=37500, rate=0.0045, periods=300, due=True)),
    ("loan_payment", dict(principal=8500000, rate=0.0021, periods=360)),
    ("loan_balance", dict(principal=8500000, rate=0.0021, periods=360,
                          paid_periods=137)),
    ("savings_payment", dict(target=15000000, pv=2300000, rate=0.005,
                             periods=240, due=False)),
    ("savings_payment", dict(target=15000000, pv=2300000, rate=0.005,
                             periods=240, due=True)),
    ("duration_change", dict(price=92.2783, modified_duration=3.9,
                             delta_yield=0.0025, convexity=18.4)),
    ("trust_principal_value", dict(principal=5000000,
                                   statutory_rate=0.0115, years=12,
                                   parameter_version="115年度")),
]
for mid, p in CASES:
    try:
        ref = E.exact_reference(mid, p)
    except Exception as exc:
        chk(mid + " Decimal 參考值可求值", False, "拋出 " + repr(exc))
        continue
    if ref is None:
        chk(mid + " 有 Decimal 參考值", False, "exact_reference 回傳 None")
        continue
    raw = C.calculate(mid, p)["result"]
    fl = raw if not isinstance(raw, dict) else raw.get("value")
    rel = abs(Decimal(str(fl)) - ref) / (abs(ref) if ref else Decimal(1))
    chk(mid.ljust(22) + " Decimal vs float", rel < Decimal("1e-12"),
        "float=" + repr(fl) + " decimal=" + format(float(ref), ".12g")
        + " rel=" + format(float(rel), ".2e"))

print("")
print("== 2. 捨入模式 ==")
chk("half_up 2.5 -> 3", E.format_value("2.5", P(0, "half_up"))["value"] == "3")
chk("half_even 2.5 -> 2", E.format_value("2.5", P(0, "half_even"))["value"] == "2")
chk("half_even 3.5 -> 4", E.format_value("3.5", P(0, "half_even"))["value"] == "4")
chk("half_up -2.5 -> -3", E.format_value("-2.5", P(0, "half_up"))["value"] == "-3")
chk("ceiling 2.01 -> 3", E.format_value("2.01", P(0, "ceiling"))["value"] == "3")
chk("floor 2.99 -> 2", E.format_value("2.99", P(0, "floor"))["value"] == "2")
chk("truncate -2.99 -> -2",
    E.format_value("-2.99", P(0, "truncate"))["value"] == "-2")
chk("負位數 -3（進位到千）",
    E.format_value("1234567", P(-3, "half_up"))["value"] == "1235000",
    E.format_value("1234567", P(-3, "half_up"))["value"])
chk("percent 0.12345 -> 12.35%",
    E.format_value("0.12345", P(2, "half_up", "percent"))["display"] == "12.35%",
    E.format_value("0.12345", P(2, "half_up", "percent"))["display"])
chk("bps 0.0125 -> 125 bps",
    E.format_value("0.0125", P(0, "half_up", "bps"))["display"] == "125 bps",
    E.format_value("0.0125", P(0, "half_up", "bps"))["display"])
chk("負零歸正", E.format_value("-0.004", P(2, "half_up"))["value"] == "0.00",
    E.format_value("-0.004", P(2, "half_up"))["value"])

print("")
print("== 3. 政策驗證應該要擋下的錯誤輸入 ==")
BADPOL = [
    (dict(places=0, mode="half_up", scale="number"), "缺 unit"),
    (dict(places=0.5, mode="half_up", scale="number", unit="元"), "places 非整數"),
    (dict(places=99, mode="half_up", scale="number", unit="元"), "places 超範圍"),
    (dict(places=0, mode="bankers", scale="number", unit="元"), "未知捨入模式"),
    (dict(places=0, mode="half_up", scale="permille", unit="元"), "未知顯示尺度"),
    (dict(places=0, mode="half_up", scale="number", unit=5), "unit 非字串"),
]
for bad, why in BADPOL:
    try:
        E.format_value("1", bad)
        chk("擋下：" + why, False, "竟然通過")
    except ValueError:
        chk("擋下：" + why, True)
try:
    E.format_value(float("inf"), P(0, "half_up"))
    chk("擋下：非有限值", False, "竟然通過")
except (ValueError, OverflowError):
    chk("擋下：非有限值", True)

print("")
print("== 4. lookup 路徑 ==")
res = {"price": 92.2783, "legs": [{"pv": 1.5}, {"pv": 2.5}]}
chk("result.price", E.lookup(res, "result.price") == 92.2783)
chk("result.legs.1.pv", E.lookup(res, "result.legs.1.pv") == 2.5)
for pth, why in [("price", "未以 result 開頭"), ("result.price.x", "路徑過深")]:
    try:
        E.lookup(res, pth)
        chk("擋下：" + why, False, "竟然通過")
    except (ValueError, KeyError, TypeError):
        chk("擋下：" + why, True)

print("")
print("== 5. solve 端到端（含 CLI）與浮點邊界篩檢 ==")
r = E.solve(dict(model_id="compound_fv",
                 parameters=dict(pv=1000000, rate=0.05, periods=10),
                 outputs={"result": P(0, "half_up")}))
exp = Decimal("1000000") * Decimal("1.05") ** 10
chk("compound_fv 端到端 = Decimal 真值",
    r["formatted"]["result"]["value"] == format(exp.quantize(Decimal(1)), "f"),
    r["formatted"]["result"]["value"] + " vs " + str(exp))
chk("使用 decimal_reference",
    r["formatted"]["result"].get("precision") == "decimal_reference",
    str(r["formatted"]["result"].get("precision")))

r2 = E.solve(dict(model_id="compound_fv",
                  parameters=dict(pv=1000000, rate=0.05, periods=10)))
chk("未給 outputs -> calculated_unformatted",
    r2["status"] == "calculated_unformatted", r2["status"])

r3 = E.solve(dict(model_id="bond_metrics",
                  parameters=dict(face=100, coupon_rate=0.08, ytm=0.10,
                                  years=5, frequency=2),
                  outputs={"result.price": P(4, "half_up")}))
f3 = r3["formatted"]["result.price"]
chk("bond_metrics 走浮點篩檢",
    f3.get("precision") == "float_boundary_screen_passed"
    or f3.get("status") == "needs_precision_review",
    json.dumps(f3, ensure_ascii=False))

r4 = E.solve(dict(model_id="ratio", parameters=dict(numerator=1, denominator=2),
                  outputs={"result": P(0, "half_up")}))
chk("ratio 0.5 用 Decimal 參考 -> 1",
    r4["formatted"]["result"]["value"] == "1",
    r4["formatted"]["result"]["value"])

cli = subprocess.run([sys.executable, "answer_engine.py"],
                     input=json.dumps(dict(model_id="loan_payment",
                                           parameters=dict(principal=3000000,
                                                           rate=0.005,
                                                           periods=360),
                                           outputs={"result": P(4, "half_up")})),
                     capture_output=True, text=True, encoding="utf-8", cwd=KB)
chk("CLI 正常輸出", cli.returncode == 0,
    (cli.stdout or cli.stderr).strip()[:140])
bad2 = subprocess.run([sys.executable, "answer_engine.py"],
                      input='{"model_id":"nope","parameters":{}}',
                      capture_output=True, text=True, encoding="utf-8", cwd=KB)
chk("CLI 未知模型回 invalid_request 且 exit 1",
    bad2.returncode == 1 and "invalid_request" in bad2.stdout,
    bad2.stdout.strip()[:140])

print("")
print("=" * 68)
print("通過 " + str(len(OK)) + " 項，未通過 " + str(len(BAD)) + " 項")
for b in BAD:
    print("  FAIL " + b)
