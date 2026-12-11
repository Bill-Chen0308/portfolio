// 從上傳檔案取出文字。支援 PDF、Word、純文字與 CSV。
import path from 'node:path';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';

export const ALLOWED = ['.pdf', '.docx', '.txt', '.md', '.csv', '.tsv', '.json', '.log'];

export const fixName = (name) => Buffer.from(name, 'latin1').toString('utf8');

// PDF 常把「方、一、日」這類字存成外觀相同的部首字（U+2E80–U+2FDF），換回一般中文字，搜尋才找得到
const fixRadicals = (text) => text.replace(/[⺀-⿟]/g, (c) => c.normalize('NFKC'));

async function rawText(file, ext) {
  if (ext === '.pdf') {
    const parser = new PDFParse({ data: new Uint8Array(file.buffer) });
    try {
      return (await parser.getText()).text;
    } finally {
      await parser.destroy();
    }
  }
  if (ext === '.docx') return (await mammoth.extractRawText({ buffer: file.buffer })).value;
  return file.buffer.toString('utf8').replace(/^﻿/, '');
}

// 內容要和副檔名相符，避免把執行檔或其他檔案改副檔名混進來：
// PDF 開頭是 %PDF-、Word（.docx）是 ZIP；純文字不能有 NUL 字元
function signatureError(buf, ext) {
  if (ext === '.pdf' && buf.subarray(0, 5).toString('latin1') !== '%PDF-') return '檔案內容不是 PDF，可能是改了副檔名，為了安全沒有讀取';
  if (ext === '.docx' && !(buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)) return '檔案內容不是 Word（.docx），可能是改了副檔名，為了安全沒有讀取';
  if (!['.pdf', '.docx'].includes(ext) && buf.subarray(0, 8192).includes(0)) return '檔案看起來不是純文字（可能是二進位檔或 UTF-16 編碼），請另存成 UTF-8 文字檔';
  return '';
}
const MAX_TEXT = 1000000;

export async function extractText(file) {
  const ext = path.extname(fixName(file.originalname)).toLowerCase();
  if (!ALLOWED.includes(ext)) throw new Error(`不支援 ${ext || '這種'} 檔案，請上傳 PDF、Word、純文字或 CSV`);
  const bad = signatureError(file.buffer, ext);
  if (bad) throw new Error(bad);
  const text = fixRadicals(await rawText(file, ext)).trim();
  if (text.length > MAX_TEXT) throw new Error('內容超過 100 萬字，請分割後再上傳');
  return text;
}

export const docType = (name) => ({ '.pdf': 'pdf', '.docx': 'doc', '.csv': 'xls', '.tsv': 'xls' }[path.extname(name).toLowerCase()] || 'txt');
