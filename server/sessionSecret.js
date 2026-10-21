const config = require('./config.json');

// Session signing secret. Required: a missing secret used to silently fall back
// to a public constant, which lets anyone forge a session cookie and act as any
// account (uid=1 included). Fail at startup instead.
const isPlaceholder = (value) => {
  const text = String(value == null ? '' : value).trim();
  return !text || /^<.*>$/.test(text);
};

const resolveSessionSecret = () => {
  const raw = process.env.NYWOJ_SESSION_SECRET ||
    (config.SESSION && config.SESSION.secret);
  if (isPlaceholder(raw)) {
    throw new Error(
      'SESSION.secret 未配置（或仍是 <...> 占位符）。请在 server/config.json 设置长度至少 16 的随机值，' +
      '或设置环境变量 NYWOJ_SESSION_SECRET。启动已中止。'
    );
  }
  const secret = String(raw).trim();
  if (secret.length < 16) {
    throw new Error('SESSION.secret 太短：请使用至少 16 个字符的随机值（推荐 32 字节 hex/base64）。启动已中止。');
  }
  return secret;
};

const sessionSecret = resolveSessionSecret();

module.exports = {
  sessionSecret,
  // Kept for callers that still import it; the legacy fallback no longer exists.
  usingLegacySessionSecret: false,
};
