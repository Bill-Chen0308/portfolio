"""
app.py ── AI 營養師的「櫃台」：接收網頁的請求，轉交給 AI，再把結果送回去
================================================
啟動方式：python app.py   →   打開瀏覽器 http://localhost:5000

網頁 ──(問題)──▶ app.py ──(人設＋問題)──▶ AI 大腦
網頁 ◀──(回覆)── app.py ◀──(回覆)────── AI 大腦
"""

import io
import json
import re
import socket
import sys
import webbrowser
from threading import Timer

import qrcode
import qrcode.image.svg
from flask import Flask, Response, jsonify, request, send_from_directory

import ai
import health
from prompts import NUTRITIONIST_SYSTEM_PROMPT, PLAN_PROMPT

# Windows 的黑色視窗預設不認得 emoji，這行讓它學會（不然會直接報錯）
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

app = Flask(__name__, static_folder="static", static_url_path="/static")


PORT = 5000


def lan_ip() -> str:
    """找出這台電腦在區網裡的 IP（同一個 Wi-Fi 的人用這個位址就能連進來）"""
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))       # 不會真的送資料，只是讓系統挑出對外的網卡
        ip = sock.getsockname()[0]
        sock.close()
        return ip
    except OSError:
        return "127.0.0.1"


def share_url() -> str:
    return f"http://{lan_ip()}:{PORT}"


# ── 首頁：把 static/index.html 送給瀏覽器 ─────────────────
@app.get("/")
def index():
    return send_from_directory("static", "index.html")


# ── 分享：給同一個區網的人掃 QR code 進來 ──────────────────
@app.get("/api/share")
def share():
    return jsonify({"url": share_url(), "ip": lan_ip(), "port": PORT})


@app.get("/api/qr.svg")
def qr_svg():
    """把分享網址畫成 QR code（SVG 格式，不用額外圖片套件）"""
    img = qrcode.make(share_url(), image_factory=qrcode.image.svg.SvgPathImage, box_size=12, border=2)
    buf = io.BytesIO()
    img.save(buf)
    return Response(buf.getvalue(), mimetype="image/svg+xml")


# ── 狀態：讓網頁知道金鑰有沒有設定好 ─────────────────────
@app.get("/api/status")
def status():
    return jsonify({
        "provider": ai.SETTINGS["provider"],
        "model": ai.current_model(),
        "has_key": ai.has_key(),
    })


# ── 臨時設定金鑰（上課方便用，只存在記憶體，關掉程式就消失）──
@app.post("/api/settings")
def settings():
    data = request.get_json(force=True)
    provider = data.get("provider", "gemini")
    key = data.get("api_key", "").strip()

    # 金鑰長相跟選的服務對不上？先擋下來，這是最常見的錯誤
    guess = ai.guess_provider(key)
    names = {"gemini": "Google Gemini", "openai": "OpenAI", "azure": "Azure OpenAI"}
    if guess and guess != provider:
        return jsonify({"ok": False, "error": f"這把金鑰看起來是 {names[guess]} 的，但你選的是 {names[provider]}。請把「AI 服務」改成 {names[guess]}。"})

    backup = dict(ai.SETTINGS)
    ai.SETTINGS["provider"] = provider
    if provider == "openai":
        ai.SETTINGS["openai_key"] = key
        if data.get("base_url"):
            ai.SETTINGS["openai_base"] = data["base_url"].rstrip("/")
        if data.get("model"):
            ai.SETTINGS["openai_model"] = data["model"]
    elif provider == "azure":
        ai.SETTINGS["azure_key"] = key
        if data.get("endpoint"):
            ai.SETTINGS["azure_endpoint"] = ai.normalize_azure_endpoint(data["endpoint"])
        if data.get("model"):
            ai.SETTINGS["azure_deployment"] = data["model"]
        if data.get("api_version"):
            ai.SETTINGS["azure_version"] = data["api_version"]
    else:
        ai.SETTINGS["gemini_key"] = key
        if data.get("model"):
            ai.SETTINGS["gemini_model"] = data["model"]

    if not ai.has_key():
        ai.SETTINGS.update(backup)
        return jsonify({"ok": False, "error": "資料不完整：金鑰、模型／部署名稱、（Azure 的）endpoint 都要填。"})

    # 實際打一次，確認真的能通；失敗就把設定還原
    try:
        ai.ask_ai("你是測試助手，只回覆 OK。", [{"role": "user", "content": "測試"}])
    except Exception as e:  # noqa: BLE001
        ai.SETTINGS.update(backup)
        return jsonify({"ok": False, "error": str(e)})
    return jsonify({"ok": True, "has_key": True, "model": ai.current_model()})


# ── 功能一：營養諮詢（聊天）────────────────────────────────
@app.post("/api/chat")
def chat():
    data = request.get_json(force=True)
    messages = data.get("messages", [])          # 整段對話紀錄（這就是 AI 的「記憶」）
    if not messages:
        return jsonify({"error": "沒有收到訊息"}), 400
    if not ai.has_key():
        return jsonify({
            "reply": "👋 嗨！我是小綠。目前還沒設定 AI 金鑰，所以我暫時無法回答。\n\n"
                     "請點右上角的 **⚙️ 設定** 貼上金鑰，或在 `.env` 檔案裡填好 `GEMINI_API_KEY`，"
                     "再重新啟動程式就可以囉！",
            "demo": True,
        })
    try:
        reply = ai.ask_ai(NUTRITIONIST_SYSTEM_PROMPT, messages)
        return jsonify({"reply": reply})
    except Exception as e:  # noqa: BLE001
        return jsonify({"error": str(e)}), 500


# ── 功能二：目標規劃（計算 + AI 建議）──────────────────────
@app.post("/api/plan")
def plan():
    data = request.get_json(force=True)
    try:
        metrics = health.build_metrics(data)     # 第一步：先用公式算出數據
    except (TypeError, ValueError):
        return jsonify({"error": "輸入的數字格式不對"}), 400

    if not ai.has_key():                          # 沒金鑰 → 用規則產生備用方案
        return jsonify({"metrics": metrics, "plan": health.fallback_plan(metrics)})

    try:                                          # 第二步：把數據交給 AI 量身規劃
        prompt = PLAN_PROMPT.format(metrics=health.metrics_to_text(metrics))
        raw = ai.ask_ai(prompt, [{"role": "user", "content": "請開始規劃。"}])
        plan_data = _parse_json(raw)
        plan_data["source"] = "ai"
        return jsonify({"metrics": metrics, "plan": plan_data})
    except Exception as e:  # noqa: BLE001
        fallback = health.fallback_plan(metrics)
        note = f"AI 暫時無法回應，先用基本建議代替（原因：{e}）"
        fallback["warning"] = (fallback["warning"] + " " + note).strip()
        return jsonify({"metrics": metrics, "plan": fallback})


def _parse_json(text: str) -> dict:
    """AI 有時會多加 ```json 之類的包裝，這裡把它拆掉再解析"""
    text = text.strip()
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("AI 沒有回傳 JSON")
    return json.loads(text[start:end + 1])


# ── 啟動 ──────────────────────────────────────────────────
if __name__ == "__main__":
    print(f"\n🥗 AI 營養師已啟動：http://localhost:{PORT}  （按 Ctrl+C 可關閉）")
    print(f"📱 同一個 Wi-Fi 的人可以用這個網址進來：{share_url()}  （網頁右上角有 QR code）")
    print("   第一次啟動 Windows 可能會跳出防火牆詢問，請按「允許存取」\n")
    Timer(1.2, lambda: webbrowser.open(f"http://localhost:{PORT}")).start()
    # host="0.0.0.0" 代表「同一個網路的其他裝置也能連進來」；只想自己用可改回 127.0.0.1
    app.run(host="0.0.0.0", port=PORT, debug=False)
