// 使用頻率限制：控管 AI 費用與濫用，也減少暴力猜密碼。
// 每分鐘的次數記在記憶體；每天的 AI 次數從用量紀錄算，重啟伺服器也不會歸零。

// 滑動視窗計數器：key 在 windowMs 內最多 max 次
export function makeLimiter(max, windowMs) {
  const hits = new Map();
  return (key, now = Date.now()) => {
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) { hits.set(key, list); return false; }
    list.push(now);
    hits.set(key, list);
    // 偶爾清掉很久沒用的 key，避免記憶體越長越大
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    return true;
  };
}

export const AI_PER_MIN = Math.max(1, Number(process.env.APP_AI_PER_MIN) || 20);
export const AI_PER_DAY = Math.max(1, Number(process.env.APP_AI_PER_DAY) || 300);
export const aiMinute = makeLimiter(AI_PER_MIN, 60 * 1000);
export const loginWindow = makeLimiter(Math.max(5, Number(process.env.APP_LOGIN_PER_15MIN) || 30), 15 * 60 * 1000);
