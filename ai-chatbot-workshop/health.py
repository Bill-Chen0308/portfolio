"""
health.py ── 身體數據的計算（不需要 AI，純數學）
================================================
這裡示範一個重要觀念：
「不是每件事都要交給 AI 做」。能用公式算出來的，就自己算，又快又準。
"""

ACTIVITY_LEVELS = {
    "sedentary": ("久坐（幾乎不運動）", 1.2),
    "light":     ("輕度（每週運動 1～3 天）", 1.375),
    "moderate":  ("中度（每週運動 3～5 天）", 1.55),
    "active":    ("高度（每週運動 6～7 天）", 1.725),
}


def bmi(height_cm: float, weight_kg: float) -> float:
    """BMI = 體重(kg) / 身高(m)²"""
    h = height_cm / 100
    return round(weight_kg / (h * h), 1)


def bmi_category(value: float) -> str:
    """依台灣衛福部標準分類"""
    if value < 18.5:
        return "體重過輕"
    if value < 24:
        return "正常範圍"
    if value < 27:
        return "過重"
    if value < 30:
        return "輕度肥胖"
    if value < 35:
        return "中度肥胖"
    return "重度肥胖"


def bmr(gender: str, age: int, height_cm: float, weight_kg: float) -> int:
    """基礎代謝率（Mifflin-St Jeor 公式）：躺著不動一天也會消耗的熱量"""
    base = 10 * weight_kg + 6.25 * height_cm - 5 * age
    return int(base + 5 if gender == "male" else base - 161)


def tdee(bmr_value: int, activity: str) -> int:
    """每日總消耗熱量 = 基礎代謝 × 活動係數"""
    factor = ACTIVITY_LEVELS.get(activity, ACTIVITY_LEVELS["light"])[1]
    return int(bmr_value * factor)


def build_metrics(data: dict) -> dict:
    """把使用者填的表單，整理成一份完整的身體數據報告"""
    gender = data.get("gender", "female")
    age = int(data.get("age", 30))
    height = float(data.get("height", 165))
    weight = float(data.get("weight", 60))
    target = float(data.get("target", weight))
    activity = data.get("activity", "light")
    weeks = max(1, int(data.get("weeks", 12)))

    bmi_value = bmi(height, weight)
    bmr_value = bmr(gender, age, height, weight)
    tdee_value = tdee(bmr_value, activity)

    diff = round(target - weight, 1)                 # 負數＝減重，正數＝增重
    per_week = round(diff / weeks, 2)                # 每週要變化幾公斤
    # 1 公斤脂肪 ≈ 7700 大卡；換算成每天要多／少吃多少
    daily_adjust = int(per_week * 7700 / 7)
    daily_target = tdee_value + daily_adjust
    # 安全下限：不低於基礎代謝（吃太少反而傷身，也容易復胖）
    clamped = daily_target < bmr_value
    daily_target = max(daily_target, bmr_value)

    goal_type = "維持體重" if abs(diff) < 0.5 else ("減重" if diff < 0 else "增重")
    max_safe_per_week = round(weight * 0.01, 2)      # 每週最多減 1% 體重
    too_fast = goal_type == "減重" and abs(per_week) > max_safe_per_week
    suggested_weeks = None
    if too_fast:
        suggested_weeks = int(abs(diff) / max_safe_per_week + 0.999)

    return {
        "gender": "男性" if gender == "male" else "女性",
        "age": age,
        "height": height,
        "weight": weight,
        "target": target,
        "weeks": weeks,
        "activity": ACTIVITY_LEVELS.get(activity, ACTIVITY_LEVELS["light"])[0],
        "bmi": bmi_value,
        "bmi_category": bmi_category(bmi_value),
        "bmr": bmr_value,
        "tdee": tdee_value,
        "goal_type": goal_type,
        "diff": diff,
        "per_week": per_week,
        "daily_target": daily_target,
        "too_fast": too_fast,
        "suggested_weeks": suggested_weeks,
        "clamped": clamped,
    }


def metrics_to_text(m: dict) -> str:
    """把數據變成一段文字，準備交給 AI 看"""
    lines = [
        f"- 性別：{m['gender']}，年齡：{m['age']} 歲",
        f"- 身高：{m['height']} cm，目前體重：{m['weight']} kg，目標體重：{m['target']} kg",
        f"- 目標：{m['goal_type']} {abs(m['diff'])} kg，希望在 {m['weeks']} 週內達成（每週約 {abs(m['per_week'])} kg）",
        f"- 活動量：{m['activity']}",
        f"- BMI：{m['bmi']}（{m['bmi_category']}）",
        f"- 基礎代謝率 BMR：{m['bmr']} 大卡／天",
        f"- 每日總消耗 TDEE：{m['tdee']} 大卡／天",
        f"- 建議每日攝取熱量：約 {m['daily_target']} 大卡",
    ]
    if m["clamped"]:
        lines.append("- 註：原本算出的熱量低於基礎代謝，已提高到基礎代謝的水準，實際達成時間會比預期長一些。")
    if m["too_fast"]:
        lines.append(
            f"- ⚠ 注意：每週減重超過體重 1%，太快了。較安全的時程約 {m['suggested_weeks']} 週。"
        )
    return "\n".join(lines)


def fallback_plan(m: dict) -> dict:
    """沒有 AI 金鑰時的備用方案：用規則產生一份基本建議，讓介面照樣能示範"""
    goal = m["goal_type"]
    cal = m["daily_target"]
    diet = "\n".join([
        f"- 每日熱量控制在 **約 {cal} 大卡**，三餐比例 3：4：3",
        f"- 早餐：無糖豆漿 + 鮪魚蛋吐司（約 {int(cal*0.3)} 大卡）",
        f"- 午餐：自助餐選「一份蛋白質 + 兩份蔬菜 + 半碗飯」（約 {int(cal*0.4)} 大卡）",
        f"- 晚餐：清淡為主，例如雞胸肉沙拉或蔬菜湯麵（約 {int(cal*0.3)} 大卡）",
        "- 手搖飲改成無糖茶或水，一週最多一杯含糖飲料",
        "- 每餐先吃蔬菜、再吃蛋白質、最後吃澱粉",
    ])
    exercise = "\n".join([
        "- 每週 3 次肌力訓練（深蹲、伏地挺身、捲腹各 3 組）",
        "- 每週 2～3 次有氧，每次 30 分鐘（快走、開合跳、騎腳踏車）",
        "- 每天至少走 7,000 步",
        "- 運動後 30 分鐘內補充蛋白質（茶葉蛋、豆漿）",
    ] + (["- 增重期間每次訓練後多吃一份碳水（地瓜、香蕉）"] if goal == "增重" else []))
    sleep = "\n".join([
        "- 每晚睡滿 7～8 小時，固定時間上床",
        f"- 每天喝水 {int(m['weight']*35)} ml 以上（體重 × 35）",
        "- 睡前 1 小時遠離手機，避免深夜進食",
        "- 每天留 10 分鐘放鬆（散步、伸展或深呼吸）",
    ])
    rec = ["squat", "crunch", "jumping_jack"] if goal != "增重" else ["squat", "pushup", "lunge"]
    return {
        "summary": f"目標{goal} {abs(m['diff'])} kg，一步一步來，你做得到！💪",
        "diet": diet,
        "exercise": exercise,
        "sleep": sleep,
        "recommended_exercises": rec,
        "warning": (f"每週減重速度太快囉，建議放寬到 {m['suggested_weeks']} 週比較安全。"
                    if m["too_fast"] else ""),
        "source": "rule",   # 告訴前端：這份是規則產生的，不是 AI
    }
