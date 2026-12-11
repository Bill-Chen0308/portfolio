// 開發測試用的假模型：18766 模擬 Claude，18767 模擬機構內模型。回答都標明是測試，不是真的 AI。
// 頁面要求固定格式（## 標題 加上 - 欄位｜欄位）時，照格式產生測試內容，才測得到頁面的解析與顯示。
import http from 'node:http';

const readBody = (req) => new Promise((ok) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => ok(JSON.parse(b || '{}'))); });
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b.text || '').join('') : '');

function formatted(system, user) {
  const quote = `${(user.split(/[。\n]/).map((s) => s.trim()).filter((s) => s.length > 6 && !s.includes('：'))[0] || '測試原文')}。`;
  const lines = system.split('\n');
  const out = ['（測試回答，不是真的 AI）', ''];
  lines.forEach((line, i) => {
    if (!line.startsWith('## ')) return;
    out.push(line);
    const example = (lines.slice(i + 1).find((l) => l.trim()) || '').trim();
    if (example.startsWith('- ')) {
      const cols = example.slice(2).split('｜').length;
      for (let k = 1; k <= 3; k += 1) out.push(`- ${Array.from({ length: cols }, (_, c) => (cols >= 3 && c === cols - 1 ? quote : `測試${line.slice(3)}${k}-${c + 1}`)).join('｜')}`);
    } else {
      out.push(`測試的${line.slice(3)}內容。`);
    }
    out.push('');
  });
  return out.join('\n');
}

function reply(who, system, user) {
  if (/^## /m.test(system)) return formatted(system, user);
  return `（${who}測試回答，不是真的 AI）\n\n## 收到的問題\n${String(user).slice(0, 80)}\n\n- 第一點：這是測試用的條列\n- 第二點：串流與格式都正常\n\n| 項目 | 結果 |\n|---|---|\n| 串流 | 正常 |`;
}
const pieces = (text) => text.match(/[\s\S]{1,12}/g);
const sse = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const wait = () => new Promise((ok) => setTimeout(ok, 10));

http.createServer(async (req, res) => {
  const body = await readBody(req);
  const text = reply('雲端模型', textOf(body.system), textOf(body.messages?.at(-1)?.content));
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write(sse('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } }));
  res.write(sse('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }));
  for (const p of pieces(text)) {
    res.write(sse('content_block_delta', { index: 0, delta: { type: 'text_delta', text: p } }));
    await wait();
  }
  res.write(sse('content_block_stop', { index: 0 }));
  res.write(sse('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 50 } }));
  res.end(sse('message_stop', {}));
}).listen(18766);

http.createServer(async (req, res) => {
  const body = await readBody(req);
  const msgs = body.messages || [];
  const text = reply('機構內模型', msgs[0]?.role === 'system' ? textOf(msgs[0].content) : '', textOf(msgs.at(-1)?.content));
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const p of pieces(text)) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`);
    await wait();
  }
  res.end('data: [DONE]\n\n');
}).listen(18767, () => console.log('假模型已啟動：18766（雲端）、18767（機構內）'));
