// Per-language resolution of a profile's compile steps.
//
// A compile step's `command` / `inputs` / `artifacts` / `runArgs` may be written
// once (same for every language) or as a by-language map:
//
//   "command": { "C++": ["g++", …], "Python3": "auto", "*": … }
//
// Two placeholders make a single step reusable across languages:
//   · `submit.main` (in `inputs`) and `{source}` (in argv) — the contestant's
//     primary source file. Its real filename depends on the chosen language
//     (main.cpp / main.py / …) unless the submit slot pins one.
//   · `{output}` — the step's product name (= step.id).
//
// worker.js (judging) and ideProfileRun.js (IDE run) both resolve steps through
// here so the two interpreters can't drift, and judgeProfile.js derives from it
// which languages a problem can actually be submitted in.

const { getLanguage, LANGUAGE_ROWS, languageBit } = require('./languages');

const PRIMARY_INPUT = 'submit.main';   // inputs token for the contestant's main file
const ANY_LANG = '*';                  // by-language map fallback key

const isLangMap = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

// A by-language map resolves `langName`, falling back to '*'. Anything else is
// the value itself (one configuration shared by every language).
const pickForLang = (value, langName) => {
  if (!isLangMap(value)) return value;
  if (langName != null && Object.prototype.hasOwnProperty.call(value, langName)) return value[langName];
  if (Object.prototype.hasOwnProperty.call(value, ANY_LANG)) return value[ANY_LANG];
  return undefined;
};

const primarySlot = (profile) =>
  ((profile && profile.submit && profile.submit.files) || []).find((f) => f && f.kind === 'source') || null;

// Filename the contestant's primary source is written under inside the sandbox.
// A blank / unmapped slot name ⇒ the language's own default (main.cpp, main.py).
const primarySourceName = (profile, langName) => {
  const slot = primarySlot(profile);
  const pinned = slot ? pickForLang(slot.name, langName) : undefined;
  if (typeof pinned === 'string' && pinned) return pinned;
  const cfg = getLanguage(langName);
  return (cfg && cfg.sourceFile) || 'main.txt';
};

// Human-readable filename for a submit slot when no language is known yet
// (problem page / IDE meta): a per-language name shows every distinct spelling.
const slotDisplayName = (name) => {
  if (typeof name === 'string') return name;
  if (isLangMap(name)) return [...new Set(Object.values(name).filter((v) => typeof v === 'string' && v))].join(' / ');
  return '';
};

const substitute = (list, vars) =>
  (Array.isArray(list) ? list : []).map((token) =>
    String(token).replace(/\{(source|output)\}/g, (m, key) => (vars[key] == null ? m : String(vars[key]))));

const expandInput = (name, vars) => (name === PRIMARY_INPUT ? vars.source : substitute([name], vars)[0]);

// Does this step configure anything per language? Used for cache slotting — a
// language-agnostic step keeps one cache entry, a per-language one gets a slot
// per language so two languages can't evict each other's artifact.
const isLangSpecific = (step) =>
  !!step && [step.command, step.inputs, step.artifacts, step.runArgs].some(isLangMap);

const cacheSlot = (step, langName) =>
  (isLangSpecific(step) ? `${step.id}@${langName || ''}` : String(step && step.id));

// → { kind: 'auto', source }
//   { kind: 'custom', source, command, inputs, artifacts, runArgs }
//   { kind: 'unsupported', message }
// Callers wrap `unsupported` in their own error type.
const resolveCompileStep = (step, profile, langName) => {
  const source = primarySourceName(profile, langName);
  const id = step && step.id;
  const vars = { source, output: id };

  const command = pickForLang(step && step.command, langName);
  if (command === undefined || command === null) {
    return { kind: 'unsupported', message: `编译步骤 ${id} 没有为语言 ${langName} 配置编译命令` };
  }
  if (command === 'auto') return { kind: 'auto', source };

  const rawInputs = pickForLang(step.inputs, langName);
  if (isLangMap(step.inputs) && rawInputs === undefined) {
    return { kind: 'unsupported', message: `编译步骤 ${id} 没有为语言 ${langName} 配置输入文件` };
  }
  const inputs = (Array.isArray(rawInputs) ? rawInputs : []).map((n) => expandInput(n, vars));

  const rawArtifacts = pickForLang(step.artifacts, langName);
  const artifacts = substitute(
    Array.isArray(rawArtifacts) && rawArtifacts.length ? rawArtifacts : [id], vars);

  const rawRun = pickForLang(step.runArgs, langName);
  const runArgs = substitute(
    Array.isArray(rawRun) && rawRun.length ? rawRun : [artifacts[0]], vars);

  return { kind: 'custom', source, command: substitute(command, vars), inputs, artifacts, runArgs };
};

// Languages the profile can actually compile: every compile step must resolve a
// command (and inputs) for them. A profile that never uses by-language maps
// supports every language in the registry.
const profileLanguageNames = (profile) => {
  const steps = Array.isArray(profile && profile.compile) ? profile.compile : [];
  return LANGUAGE_ROWS
    .map((row) => row.name)
    .filter((name) => steps.every((step) => resolveCompileStep(step, profile, name).kind !== 'unsupported'));
};

// Same set as a `1 << languages.id` bitmask, to intersect with problem.lang.
// 位号取自数据库里的 languages.id（languageBit），不是 LANGUAGE_ROWS 的默认 id：
// 两者在老库里会不一致，用默认 id 会把题目允许的语言算没了。
const profileLangMask = (profile) => {
  const supported = new Set(profileLanguageNames(profile));
  return LANGUAGE_ROWS.reduce((mask, row) => (supported.has(row.name) ? mask | languageBit(row.name) : mask), 0);
};

// Whether the profile restricts languages at all (drives "本题支持的语言" hints).
const restrictsLanguages = (profile) =>
  (Array.isArray(profile && profile.compile) ? profile.compile : []).some(isLangSpecific);

module.exports = {
  PRIMARY_INPUT,
  ANY_LANG,
  isLangMap,
  pickForLang,
  primarySlot,
  primarySourceName,
  slotDisplayName,
  isLangSpecific,
  cacheSlot,
  resolveCompileStep,
  profileLanguageNames,
  profileLangMask,
  restrictsLanguages,
};
