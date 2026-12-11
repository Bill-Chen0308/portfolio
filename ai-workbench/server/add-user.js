// 新增帳號：node add-user.js <email> <姓名> <單位> <staff|liaison|admin> [職稱]
import crypto from 'node:crypto';
import { db, now } from './db.js';
import { hashPassword } from './auth.js';

const [email, name, unit, role = 'staff', title = ''] = process.argv.slice(2);
if (!email || !name || !unit || !['staff', 'liaison', 'admin'].includes(role)) {
  console.error('用法：node add-user.js <email> <姓名> <單位> <staff|liaison|admin> [職稱]');
  process.exit(1);
}
const password = crypto.randomBytes(9).toString('base64url');
db.prepare('INSERT INTO users (email, name, unit, title, role, pass_hash, created_at) VALUES (?,?,?,?,?,?,?)')
  .run(email.toLowerCase(), name, unit, title, role, hashPassword(password), now());
console.log(`已建立 ${email}，初始密碼：${password}`);
