# -*- coding: utf-8 -*-
"""獨立複驗課程助手原有的財務模型（不沿用其 test_calculators.py）。

比對基準：教科書標準公式、Excel 財務函數、互逆關係與數學不變量。

公開版改動：受測模組是團隊既有的 calculators.py，未隨本 repo 公開；
改由環境變數 EXAM_COURSE_KB_DIR 指定其位置，未設定時直接略過。
"""
import math
import os
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
KB_DIR = os.environ.get("EXAM_COURSE_KB_DIR")
if not KB_DIR or not os.path.isdir(KB_DIR):
    print("略過：受測模組（calculators.py／answer_engine.py）屬團隊既有程式，未隨本 repo 公開。")
    print("若有權限取得原始知識庫，設定 EXAM_COURSE_KB_DIR 指向其 course_kb 資料夾後再執行。")
    sys.exit(0)
sys.path.insert(0, KB_DIR)
import calculators as C  # noqa: E402

OK, BAD, NOTE = [], [], []
close = lambda a, b, tol=1e-9: abs(a - b) <= tol * max(1, abs(b))


def check(name, passed, detail=""):
    (OK if passed else BAD).append(f"{name}　{detail}")
    print(f"{'✓' if passed else '✗'} {name}　{detail}")


print("\n── 時間價值 ──")
check("複利終值 FV=PV(1+r)^n", close(C.compound_fv(1000, 0.05, 10), 1000 * 1.05 ** 10))
check("複利現值與終值互逆",
      close(C.compound_pv(C.compound_fv(1000, 0.05, 10), 0.05, 10), 1000))
# Excel FV(5%,10,-100,0,0) = 1257.789253
check("期末年金終值 對 Excel FV", close(C.annuity_fv(100, 0.05, 10, False), 1257.789253677, 1e-9),
      f"{C.annuity_fv(100,0.05,10,False):.6f}")
# Excel PV(5%,10,-100,0,0) = 772.173493
check("期末年金現值 對 Excel PV", close(C.annuity_pv(100, 0.05, 10, False), 772.1734929, 1e-8),
      f"{C.annuity_pv(100,0.05,10,False):.6f}")
# 期初年金 = 期末年金 ×(1+r)
check("期初年金＝期末年金×(1+r)",
      close(C.annuity_pv(100, 0.05, 10, True), C.annuity_pv(100, 0.05, 10, False) * 1.05))
check("利率 0 時年金終值＝期數×每期金額", C.annuity_fv(100, 0, 10, False) == 1000)
# 定期定額：存到目標
pmt = C.savings_payment(1_000_000, 100_000, 0.06, 20, False)
fv = C.compound_fv(100_000, 0.06, 20) + C.annuity_fv(pmt, 0.06, 20, False)
check("定期定額回推後確實達標", close(fv, 1_000_000, 1e-9), f"每期 {pmt:,.2f} → 終值 {fv:,.2f}")
check("實質利率 Fisher 精確式",
      close(C.real_rate(0.06, 0.02), 1.06 / 1.02 - 1))
check("期間利率 m 期複利回推年有效利率",
      close((1 + C.period_rate(0.1268250301, 12)) ** 12 - 1, 0.1268250301, 1e-9))

print("\n── 成長型年金 ──")
# 成長年金現值解析解：PMT/(r-g)*[1-((1+g)/(1+r))^n]
g, r, n, p = 0.03, 0.08, 10, 100
ana = p / (r - g) * (1 - ((1 + g) / (1 + r)) ** n)
check("成長年金現值 對解析解", close(C.growing_annuity_pv(p, r, g, n, False), ana),
      f"{C.growing_annuity_pv(p,r,g,n,False):.6f} vs {ana:.6f}")
check("成長年金期初＝期末×(1+r)",
      close(C.growing_annuity_pv(p, r, g, n, True), ana * (1 + r)))

print("\n── 貸款 ──")
# Excel PMT(0.005,360,-3000000) = 17986.5158...
# （公開版更正：存檔版本把參考值誤植為 17986.3140，會讓這一項誤報失敗；
#   以 P·r/(1−(1+r)^−n) 重算為 17986.51575，與 Excel 一致，受測模型本身無誤）
pay = C.loan_payment(3_000_000, 0.005, 360)
check("房貸月付 對 Excel PMT", close(pay, 17986.51575, 1e-6), f"{pay:.4f}")
# 自行攤銷表驗證餘額
bal = 3_000_000
for _ in range(120):
    bal = bal * 1.005 - pay
check("第120期餘額 對自行攤銷表",
      close(C.loan_balance(3_000_000, 0.005, 360, 120), bal, 1e-7),
      f"{C.loan_balance(3_000_000,0.005,360,120):,.2f} vs {bal:,.2f}")
check("期末餘額為 0", abs(C.loan_balance(3_000_000, 0.005, 360, 360)) < 1e-6)
# 本金平均攤還
e = C.equal_principal_payment(1_200_000, 0.004, 120, 1)
check("本金平均攤還 首期",
      close(e["principal"], 10000) and close(e["interest"], 1_200_000 * 0.004),
      f"本金 {e['principal']:,.0f} 利息 {e['interest']:,.0f}")
e60 = C.equal_principal_payment(1_200_000, 0.004, 120, 61)
check("本金平均攤還 第61期利息",
      close(e60["interest"], (1_200_000 - 60 * 10000) * 0.004),
      f"{e60['interest']:,.2f}")

print("\n── 報酬率 ──")
check("持有期報酬率", close(C.holding_return(100, 120, 5, 2), (120 - 100 + 5 - 2) / 100))
check("年化報酬率", close(C.annualized_return(0.5, 3), 1.5 ** (1 / 3) - 1))
check("幾何平均報酬", close(C.geometric_return([0.1, -0.05, 0.2]),
                       (1.1 * 0.95 * 1.2) ** (1 / 3) - 1))
# IRR：-1000 今天，4 年各 300 → Excel IRR = 7.714%
v = C.irr([-1000, 300, 300, 300, 300], -0.9, 1)
check("IRR 回代 NPV＝0", abs(sum(c / (1 + v) ** t for t, c in
                            enumerate([-1000, 300, 300, 300, 300]))) < 1e-9,
      f"IRR = {v:.8f}")
try:
    C.irr([-100, 230, -132], -0.9, 1)
    check("IRR 拒絕多重符號變化", False, "竟然接受")
except ValueError:
    check("IRR 拒絕多重符號變化", True)

print("\n── 風險與投組 ──")
rs = C.risk_stats([0.3, 0.4, 0.3], [0.2, 0.1, -0.05])
m = 0.3 * 0.2 + 0.4 * 0.1 + 0.3 * -0.05
var = 0.3 * (0.2 - m) ** 2 + 0.4 * (0.1 - m) ** 2 + 0.3 * (-0.05 - m) ** 2
check("期望值與變異數（母體）", close(rs["expected_return"], m) and close(rs["variance"], var),
      f"E={rs['expected_return']:.4f} σ={rs['sigma']:.4f}")
pt = C.portfolio_two(0.6, 0.12, 0.08, 0.2, 0.15, 0.3)
sig = math.sqrt(0.36 * 0.04 + 0.16 * 0.0225 + 2 * 0.6 * 0.4 * 0.3 * 0.2 * 0.15)
check("兩資產投組標準差", close(pt["sigma"], sig), f"{pt['sigma']:.6f} vs {sig:.6f}")
# 最小變異權重解析解
s1, s2, rho = 0.2, 0.15, 0.3
w_ref = (s2 ** 2 - rho * s1 * s2) / (s1 ** 2 + s2 ** 2 - 2 * rho * s1 * s2)
check("最小變異權重 對解析解",
      close(C.min_variance_weight(s1, s2, rho, True), w_ref),
      f"{C.min_variance_weight(s1,s2,rho,True):.6f} vs {w_ref:.6f}")
# 最小變異權重真的是最小
wmin = C.min_variance_weight(s1, s2, rho, True)
check("最小變異權重確為極小值",
      all(C.portfolio_two(wmin, .1, .1, s1, s2, rho)["sigma"] <=
          C.portfolio_two(wmin + d, .1, .1, s1, s2, rho)["sigma"] + 1e-15
          for d in (-0.05, -0.01, 0.01, 0.05)))
check("CAPM", close(C.capm(0.02, 1.3, 0.09), 0.02 + 1.3 * 0.07))
check("APT 多因子", close(C.apt(0.02, [1.2, 0.8], [0.05, 0.03]),
                      0.02 + 1.2 * 0.05 + 0.8 * 0.03))

print("\n── 股價評價 ──")
check("Gordon 永續成長", close(C.gordon(5, 0.1, 0.04), 5 / 0.06))
try:
    C.gordon(5, 0.04, 0.1)
    check("Gordon 拒絕 g≥r", False, "竟然接受")
except ValueError:
    check("Gordon 拒絕 g≥r", True)
check("本益比法", C.pe_price(8, 15) == 120)
check("永續成長率 g=ROE×保留率", close(C.sustainable_growth(0.15, 0.6), 0.09))

print("\n── 債券 ──")
# 面額100、票息8%半年付、YTM 10%、5年 → 價格 92.2783
b = C.bond_metrics(100, 0.08, 0.10, 5, 2)
check("債券價格 對教科書值", close(b["price"], 92.2783, 1e-4), f"{b['price']:.4f}")
# 自行以現金流折現驗證
cf = [4] * 10
cf[-1] += 100
p_ref = sum(c / 1.05 ** t for t, c in enumerate(cf, 1))
check("債券價格 對自算現金流", close(b["price"], p_ref), f"差 {abs(b['price']-p_ref):.2e}")
d_ref = sum(t / 2 * c / 1.05 ** t for t, c in enumerate(cf, 1)) / p_ref
check("Macaulay 存續期間", close(b["macaulay_duration"], d_ref),
      f"{b['macaulay_duration']:.6f} 年")
check("修正存續期間＝Macaulay/(1+y/m)",
      close(b["modified_duration"], d_ref / 1.05))
# 以存續期間估價變動 vs 實際重算
new = C.bond_metrics(100, 0.08, 0.1001, 5, 2)["price"]
est = C.duration_change(b["price"], b["modified_duration"], 0.0001, b["convexity"])
check("存續期間估計貼近實際重算", abs(est - new) < 1e-4,
      f"估 {est:.6f} 實 {new:.6f}")
check("遠期利率",
      close(C.forward_rate(0.03, 1, 0.04, 2), (1.04 ** 2 / 1.03) - 1))

print("\n── 績效與衍生品 ──")
pf = C.performance(0.14, 0.03, 0.18, 1.2, 0.10)
check("Sharpe", close(pf["sharpe"], 0.11 / 0.18))
check("Treynor", close(pf["treynor"], 0.11 / 1.2))
check("Jensen alpha", close(pf["jensen_alpha"], 0.14 - (0.03 + 1.2 * 0.07)))
check("買權多頭損益",
      close(C.option_profit(110, 100, 5, "call", "long", 1000, 2), (10 - 5) * 1000 * 2))
check("賣權空頭損益",
      close(C.option_profit(90, 100, 5, "put", "short", 1000, 1), -(10 - 5) * 1000))
check("賣權買權平價",
      close(C.put_call_parity(10.45, 100, 0.05, 1, 100), 10.45 + 100 / 1.05 - 100))
check("期貨持有成本", close(C.futures_carry(100, 0.05, 0.02, 1), 100 * math.exp(0.03)))
check("避險比率 ρσs/σf", close(C.hedge_ratio(0.8, 0.25, 0.3), 0.8 * 0.25 / 0.3))
check("Beta 調整口數",
      close(C.beta_hedge_contracts(1.2, 0.8, 10_000_000, 15000, 200),
            0.4 * 10_000_000 / (15000 * 200)))

print("\n" + "=" * 62)
print(f"通過 {len(OK)} 項，未通過 {len(BAD)} 項")
for b_ in BAD:
    print("  ✗", b_)
