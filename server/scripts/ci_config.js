// 从 config.example.json 生成 config.json，用环境变量覆盖 DB 连接（CI 专用）。
// 不写入任何真实凭据；SMTP/LLM/S3 保留占位（CI 逻辑层用不到）。
//   DB_HOST DB_PORT DB_USER DB_PASS DB_NAME node scripts/ci_config.js
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..');
const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.example.json'), 'utf8'));

cfg.DB.host = process.env.DB_HOST || '127.0.0.1';
cfg.DB.port = Number(process.env.DB_PORT || 3306);
cfg.DB.username = process.env.DB_USER || 'root';
cfg.DB.password = process.env.DB_PASS || '';
cfg.DB.databasename = process.env.DB_NAME || 'nywoj_ci';

// CI 里没有邮件/沙箱，关闭会拨外网的东西
cfg.EMAIL.host = '';
cfg.JUDGE.NAME = 'ci';
// CI 关闭限流，避免拖慢/干扰测试
cfg.SECURITY = { enabled: false };

// 启动硬性要求的两把密钥：真实部署必须自填，CI 用固定测试值即可。
// （SSOT：sessionSecret.js / storage.js 会在缺失或仍是占位符时拒绝启动。）
cfg.SESSION.secret = process.env.NYWOJ_SESSION_SECRET || 'ci-only-session-secret-0123456789abcdef';
cfg.STORAGE = cfg.STORAGE || {};
cfg.STORAGE.SIGN_SECRET = process.env.NYWOJ_STORAGE_SIGN_SECRET || 'ci-only-storage-sign-secret-0123456789';

fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg, null, 2));
console.log(`ci config.json 已生成 -> ${cfg.DB.username}@${cfg.DB.host}:${cfg.DB.port}/${cfg.DB.databasename}`);
