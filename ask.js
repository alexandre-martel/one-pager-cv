/* ── Ask my CV ─────────────────────────────────────────────────────────────
 * A small LLM runs in the visitor's browser (WebGPU) and answers questions
 * about this page. Two models with the same architecture and the same runtime
 * (transformers.js on ONNX Runtime WebGPU), so only the weight compression differs:
 *   light    PrismML Bonsai 1.7B, 1-bit weights
 *   quality  Qwen3 1.7B, 4-bit weights (the model Bonsai was derived from)
 *
 * Guard rails against invented answers:
 *   1. the model only sees CV excerpts picked by a small bilingual BM25;
 *   2. it must reply as JSON {found, citations: [{id, quote}], answer};
 *   3. the page shows the answer only if a quote really appears, word for
 *      word, in one of the excerpts, and if the cited excerpts mention at least
 *      one specific word of the question. Otherwise it says the CV doesn't say.
 *
 * The same pipeline runs the benchmark in ask/bench.json (answerable
 * questions and traps). Published numbers: ask/results.json.
 */

const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
const RUNTIME = 'transformers.js 4.3.2, ONNX Runtime WebGPU';

// dtype and download size (MB) per GPU kind: "f16" GPUs support 16-bit float shaders.
// Qwen's only f32 build is a single 2.1 GB file, over the browser's ArrayBuffer limit, so the
// 4-bit model needs a GPU with 16-bit shaders.
const MODELS = {
  light: {
    name: 'Bonsai 1.7B, 1-bit',
    by: 'PrismML',
    repo: 'onnx-community/Bonsai-1.7B-ONNX',
    build: { f16: ['q1', 291], f32: ['q1', 291] },
  },
  quality: {
    name: 'Qwen3 1.7B, 4-bit',
    by: 'Qwen',
    repo: 'onnx-community/Qwen3-1.7B-ONNX',
    build: { f16: ['q4f16', 1426], f32: null },
  },
};
const buildOf = key => MODELS[key].build[gpu && gpu.f16 ? 'f16' : 'f32'];
const sizeOf = key => {
  const mb = (buildOf(key) || MODELS[key].build.f16)[1];
  return mb < 1000 ? `${mb} ${fr() ? 'Mo' : 'MB'}` : `${(mb / 1000).toLocaleString(fr() ? 'fr-FR' : 'en-US', { maximumFractionDigits: 1 })} ${fr() ? 'Go' : 'GB'}`;
};

const MAX_NEW_TOKENS = 220;
// Short prompts: prefill also computes logits over the whole vocabulary for every prompt token,
// and past ~650 tokens that single GPU job exceeds Windows' 2 s watchdog on small GPUs.
const TOP_K = 4;
const EXCERPT_CHARS = 300;

const root = document.documentElement;
const $ = id => document.getElementById(id);
const fr = () => root.lang === 'fr';

const T = {
  en: {
    load: m => `Load ${MODELS[m].name} (${sizeOf(m)})`,
    loading: 'Downloading the model',
    compiling: 'Preparing the GPU',
    ready: m => `${MODELS[m].name} is running on your GPU.`,
    noGpu: 'Your browser has no WebGPU, so the model cannot run here. The numbers below were measured on another machine.',
    needsF16: 'This model needs a GPU with 16-bit float shaders, and yours does not have them. Bonsai runs everywhere.',
    export: 'Download these results (JSON)',
    failed: 'The model could not start on this device',
    reading: 'Reading the CV',
    writing: n => `Writing, ${n} tokens`,
    notFound: 'The CV does not say. (The model found nothing it could quote.)',
    sources: 'Source',
    stats: s => `First token after ${fmt(s.ttft, 1)} s. Prompt read at ${fmt(s.prefill, 0)} tokens/s, answer written at ${fmt(s.decode, 1)} tokens/s.`,
    raw: 'Raw model output and checks',
    why: { 'invalid JSON': 'The reply was not valid JSON.', 'model: not found': 'The model said the CV does not contain it.', 'no verifiable quote': 'None of the quotes appears in the CV excerpts.', 'off-topic quote': 'The quotes are real but do not mention what the question asks about.', 'unsupported answer': 'The answer adds words that the cited sections do not contain.' },
    benchRun: 'Run the 60 questions on this device (several minutes)',
    benchRunning: (i, n) => `Benchmark: question ${i} of ${n}`,
    thisDevice: m => `This device (${MODELS[m].name})`,
    suggestions: ['What did he do at Equans?', 'Which hackathon did he win?', 'Does he have a PhD?', 'Which languages does he speak?'],
  },
  fr: {
    load: m => `Charger ${MODELS[m].name} (${sizeOf(m)})`,
    loading: 'Téléchargement du modèle',
    compiling: 'Préparation du GPU',
    ready: m => `${MODELS[m].name} tourne sur votre GPU.`,
    noGpu: 'Votre navigateur n’a pas WebGPU : le modèle ne peut pas tourner ici. Les chiffres ci-dessous ont été mesurés sur une autre machine.',
    needsF16: 'Ce modèle demande un GPU capable de calculer en flottants 16 bits, ce qui n’est pas le cas du vôtre. Bonsai, lui, tourne partout.',
    export: 'Télécharger ces résultats (JSON)',
    failed: 'Le modèle n’a pas pu démarrer sur cet appareil',
    reading: 'Lecture du CV',
    writing: n => `Rédaction, ${n} tokens`,
    notFound: 'Le CV ne le dit pas. (Le modèle n’a rien trouvé qu’il puisse citer.)',
    sources: 'Source',
    stats: s => `Premier token après ${fmt(s.ttft, 1)} s. Prompt lu à ${fmt(s.prefill, 0)} tokens/s, réponse écrite à ${fmt(s.decode, 1)} tokens/s.`,
    raw: 'Sortie brute du modèle et vérifications',
    why: { 'invalid JSON': 'La réponse n’était pas un JSON valide.', 'model: not found': 'Le modèle a répondu que le CV ne le contient pas.', 'no verifiable quote': 'Aucune citation ne figure dans les extraits du CV.', 'off-topic quote': 'Les citations existent mais ne parlent pas de ce que demande la question.', 'unsupported answer': 'La réponse ajoute des mots absents des sections citées.' },
    benchRun: 'Lancer les 60 questions sur cet appareil (plusieurs minutes)',
    benchRunning: (i, n) => `Banc de test : question ${i} sur ${n}`,
    thisDevice: m => `Cet appareil (${MODELS[m].name})`,
    suggestions: ['Qu’a-t-il fait chez Equans ?', 'Quel hackathon a-t-il gagné ?', 'A-t-il un doctorat ?', 'Quelles langues parle-t-il ?'],
  },
};
const t = () => T[fr() ? 'fr' : 'en'];

function fmt(x, digits) {
  return Number.isFinite(x) ? x.toLocaleString(fr() ? 'fr-FR' : 'en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '?';
}

/* ── Knowledge base: one excerpt per CV entry, read from the page ──────── */

const SECTIONS = ['experience', 'research', 'projects', 'education', 'skills', 'outside'];
// Extra words so that broad questions ("where did he study?") reach the right section
const SECTION_WORDS = {
  intro: 'profile summary about profil resume',
  experience: 'experience work worked job role position company employer travail travaille poste emploi entreprise',
  research: 'research paper publication journal thesis recherche article memoire',
  projects: 'project competition hackathon prize award won win projet competition prix gagne',
  education: 'education study studied school degree university diploma master formation etude etudie ecole diplome universite',
  skills: 'skill tool stack competence outil',
  outside: 'hobby association club loisir',
  contact: 'contact email mail address reach phone joindre ecrire adresse telephone',
};
const SYNONYMS = {
  rl: 'reinforcement renforcement', reinforcement: 'rl', renforcement: 'rl',
  gpu: 'cuda triton', llm: 'language', teach: 'teaching td', enseigne: 'td teaching',
  phd: 'doctorat education', doctorat: 'phd education',
  speak: 'language langue english french', parle: 'langue language anglais francais', langue: 'language', language: 'langue',
};
const STOP = new Set(('a an the of and or to in on at for with by from is are was were be been his he him her she it its this that '
  + 'what which who where when how did does do has have had as about into than there their they them i me my you your '
  + 'le la les un une des du de d l et ou au aux en dans sur pour par avec est sont etait il elle son sa ses ce cet cette '
  + 'quel quelle quels quelles qui que quoi ou quand comment combien ne pas plus t y s qu '
  + 'also ont ete etre sera serait car comme aussi mais donc tres').split(' '));

const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[’‘`]/g, "'").replace(/[“”«»]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
const tokens = s => norm(s).split(/[^a-z0-9]+/)
  .filter(w => w && !STOP.has(w))
  .map(w => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));

function excerpts() {
  const out = [];
  const add = (id, section, el) => {
    if (!el) return;
    const text = el.innerText.replace(/\s*\n+\s*/g, '; ').replace(/\s+/g, ' ').replace(/^; |; $/g, '').trim();
    // index both languages, whatever the page currently shows
    const both = [el, ...el.querySelectorAll('[data-fr]')].map(e => `${e.dataset.fr || ''} ${e.dataset.en || ''}`).join(' ');
    const label = section === 'intro' ? 'Profile' : ($(section) && $(section).querySelector('h2').textContent) || section;
    const index = tokens(`${text} ${both} ${SECTION_WORDS[section]}`);
    const tf = new Map();
    for (const w of index) tf.set(w, (tf.get(w) || 0) + 1);
    out.push({ id, section, label, text, len: index.length, tf });
  };
  add('intro', 'intro', document.querySelector('#intro .lede'));
  for (const s of SECTIONS) for (const el of document.querySelectorAll(`#${s} [id]`)) add(el.id, s, el);
  add('contact', 'contact', $('contact'));
  return out;
}

function retrieve(question, all) {
  const q = tokens(question);
  for (const w of [...q]) if (SYNONYMS[w]) q.push(...SYNONYMS[w].split(' '));
  const terms = [...new Set(q)];
  const N = all.length, avg = all.reduce((s, c) => s + c.len, 0) / N;
  const df = w => all.reduce((n, c) => n + (c.tf.has(w) ? 1 : 0), 0);
  const idf = new Map(terms.map(w => [w, Math.log(1 + (N - df(w) + 0.5) / (df(w) + 0.5))]));
  const scored = all.map(c => {
    let s = 0;
    for (const w of terms) {
      const f = c.tf.get(w) || 0;
      if (f) s += (idf.get(w) * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * c.len / avg)); // BM25
    }
    return { c, s };
  }).sort((a, b) => b.s - a.s);
  const picked = scored.filter(x => x.s > 0).slice(0, TOP_K).map(x => x.c);
  const intro = all.find(c => c.id === 'intro');
  return picked.includes(intro) ? picked : [intro, ...picked];
}

/* ── Prompt, schema, checks ─────────────────────────────────────────────── */

function questionLang(q) {
  const f = (norm(q).match(/\b(le|la|les|des|est|il|quel|quelle|quels|quelles|ou|quand|comment|combien|avec|pour|dans|une|du|au|son|sa|ses|qu|a-t-il|t-il)\b/g) || []).length
    + (/[éèêàùçôî]/i.test(q) ? 2 : 0);
  const e = (norm(q).match(/\b(the|is|did|does|has|have|what|where|when|which|who|how|with|for|his|he|was|at|in)\b/g) || []).length;
  return f > e ? 'fr' : e > f ? 'en' : root.lang === 'fr' ? 'fr' : 'en';
}

const clip = text => (text.length <= EXCERPT_CHARS ? text : `${text.slice(0, text.lastIndexOf(' ', EXCERPT_CHARS))} …`);

function buildMessages(question, picked) {
  const lang = questionLang(question) === 'fr' ? 'French' : 'English';
  const system = [
    'Answer questions about Alexandre Martel using ONLY the CV excerpts below (id in square brackets).',
    'Reply with JSON only, keys in this order: "citations" (at most 2, each a quote of 3 to 12 words copied exactly from one excerpt, with its id), "answer", "found".',
    'If the excerpts do not answer the question: no citations, found false. Never guess.',
    `Write "answer" in ${lang}, one or two short sentences, about Alexandre in the third person.`,
    '',
    'Example with an excerpt [x-demo] Experience: Since 2024; Baker; Bread and Co; I bake bread every morning.',
    'Question: What does he do at Bread and Co?',
    'Reply: {"citations": [{"id": "x-demo", "quote": "I bake bread every morning"}], "answer": "He is a baker at Bread and Co.", "found": true}',
    'Question: Does he have a pilot licence?',
    'Reply: {"citations": [], "answer": "The CV does not mention it.", "found": false}',
    '',
    'CV excerpts:',
    ...picked.map(c => `[${c.id}] ${c.label}: ${clip(c.text)}`),
  ].join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: `${question} /no_think` }];
}

function parseReply(raw) {
  const s = raw.replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

// Compare word sequences, ignoring punctuation and case
const words = s => ` ${norm(s).replace(/[^a-z0-9]+/g, ' ').trim()} `;
const NAMES = new Set(['alexandre', 'martel']);
const GENERIC = new Set(tokens(Object.values(SECTION_WORDS).join(' ')));
// crude stemmer, enough to match "working"/"work" or "simulateurs"/"simulation"
const stem5 = w => (w.length > 5 ? w.replace(/(ing|ed|es|s|e)$/, '') : w).slice(0, 5);
const MIN_COVERAGE = 0.5;

// Share of the answer's own words (not taken from the question) that the cited excerpts contain.
// Catches a real quote followed by an invented detail ("the hackathon took place in Lyon").
function support(answer, cites, question, byId) {
  const asked = new Set(tokens(question).map(stem5));
  const pool = new Set();
  for (const c of cites) for (const w of byId.get(c.id).tf.keys()) pool.add(stem5(w));
  const own = tokens(answer).filter(w => !NAMES.has(w) && !asked.has(stem5(w)));
  const missing = own.filter(w => !pool.has(stem5(w)));
  return { ratio: own.length ? 1 - missing.length / own.length : 1, missing };
}
const MIN_SUPPORT = 0.75;

function coverage(question, cites, byId) {
  const specific = tokens(question).filter(w => !NAMES.has(w) && !GENERIC.has(w));
  if (!specific.length) return 1;
  const pool = new Set();
  for (const c of cites) for (const w of byId.get(c.id).tf.keys()) pool.add(stem5(w));
  return specific.filter(w => pool.has(stem5(w))).length / specific.length;
}
// "The CV does not mention a PhD" is a refusal, even when the model sets found: true
const NEGATIVE = /^(no|non)\b|\b(not (mention|state|say|specif|list|include)|does not|doesn't|did not|didn't|has not|hasn't|no (information|mention)|not in the cv|n'est pas (mentionn|indiqu|precis)|ne (mentionne|precise|dit|parle|contient|cite|fait)|n'a pas|pas (d'information|mentionn|indiqu)|aucun(e)? (information|mention))/;

function check(raw, picked, question) {
  const out = parseReply(raw);
  if (!out) return { shown: false, reason: 'invalid JSON', out: null, cites: [] };
  const byId = new Map(picked.map(c => [c.id, c]));
  const seenAs = c => words(`${c.label}: ${clip(c.text)}`); // exactly what the model read
  const cites = [];
  for (const c of (Array.isArray(out.citations) ? out.citations : []).slice(0, 3)) {
    const q = words(c && c.quote);
    if (q.trim().split(' ').length < 3) continue;
    // keep the cited excerpt if the quote is there; a real quote with the wrong id is moved to its excerpt
    const home = [byId.get(c.id), ...picked].find(ex => ex && seenAs(ex).includes(q));
    if (home && !cites.some(x => x.id === home.id)) cites.push({ id: home.id, quote: String(c.quote).trim() });
  }
  const answer = typeof out.answer === 'string' ? out.answer.trim() : '';
  if (out.found !== true || NEGATIVE.test(norm(answer))) return { shown: false, reason: 'model: not found', out, cites };
  if (!cites.length || !answer) return { shown: false, reason: 'no verifiable quote', out, cites };
  // The cited excerpts must mention at least half of the question's specific words
  // ("Does he have a PhD?" cannot be answered by a quote about his master thesis).
  if (coverage(question, cites, byId) < MIN_COVERAGE) return { shown: false, reason: 'off-topic quote', out, cites };
  const sup = support(answer, cites, question, byId);
  if (sup.ratio < MIN_SUPPORT) return { shown: false, reason: 'unsupported answer', out, cites, missing: sup.missing };
  return { shown: true, reason: '', out, cites, answer };
}

/* ── Runtimes ───────────────────────────────────────────────────────────── */

function release(x) {
  if (!x) return;
  if (typeof x.dispose === 'function') { x.dispose(); return; }
  for (const v of Object.values(x)) if (v && typeof v.dispose === 'function') v.dispose();
}

async function loadModel(key, onProgress) {
  const tf = await import(TRANSFORMERS);
  const m = MODELS[key];
  const [dtype] = buildOf(key);
  const files = new Map();
  const progress_callback = p => {
    if (p.status !== 'progress' || !p.total) return;
    files.set(p.file, [p.loaded, p.total]);
    let done = 0, total = 0;
    for (const [d, n] of files.values()) { done += d; total += n; }
    onProgress(done / total);
  };
  const tokenizer = await tf.AutoTokenizer.from_pretrained(m.repo, { progress_callback });
  const open = cb => tf.AutoModelForCausalLM.from_pretrained(m.repo, { dtype, device: 'webgpu', progress_callback: cb });
  let model = await open(progress_callback);
  let uses = 0;
  onProgress(1, true);
  return {
    key,
    dtype,
    async generate(messages, onToken) {
      // ONNX Runtime's WebGPU buffer cache grows with every new prompt length; on small GPUs the
      // device is eventually lost. A fresh session every few questions keeps VRAM flat (weights are cached).
      if (++uses > 5) { await model.dispose(); model = await open(); uses = 1; } // silent: no progress shown
      const inputs = tokenizer.apply_chat_template(messages, { add_generation_prompt: true, return_dict: true, enable_thinking: false });
      const nIn = inputs.input_ids.dims.at(-1);
      let n = 0, first = 0;
      const t0 = performance.now();
      const streamer = new tf.TextStreamer(tokenizer, {
        skip_prompt: true,
        callback_function: () => {},
        token_callback_function: () => { n++; if (!first) first = performance.now(); onToken(n); },
      });
      const out = await model.generate({ ...inputs, max_new_tokens: MAX_NEW_TOKENS, do_sample: false, streamer, return_dict_in_generate: true });
      const t1 = performance.now();
      const text = tokenizer.batch_decode(out.sequences.slice(null, [nIn, null]), { skip_special_tokens: true })[0];
      // Free the KV cache now: left to the garbage collector it piles up in VRAM question after question
      release(out.past_key_values);
      release(out.sequences);
      release(inputs);
      const ttft = (first - t0) / 1000;
      return { text, stats: { ttft, prefill: nIn / ttft, decode: (n - 1) / ((t1 - first) / 1000), inTokens: nIn, outTokens: n } };
    },
    unload: () => model.dispose(),
  };
}

/* ── State and UI ───────────────────────────────────────────────────────── */

let gpu = null;          // { f16, info } once WebGPU is known to work
let engine = null;       // the loaded model
let choice = 'light';
let busy = false;
let published = null;    // ask/results.json
let local = {};          // benchmark results measured on this device, by model

const ui = {
  section: $('ask'),
  models: [...document.querySelectorAll('#ask .model')],
  load: $('ask-load'),
  status: $('ask-status'),
  bar: $('ask-bar'),
  form: $('ask-form'),
  input: $('ask-input'),
  suggest: $('ask-suggest'),
  out: $('ask-out'),
  bench: $('ask-bench'),
  benchBtn: $('ask-bench-run'),
};

function setStatus(text, progress) {
  ui.status.textContent = text || '';
  ui.bar.hidden = progress == null;
  if (progress != null) ui.bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
}

function renderStatic() {
  ui.load.textContent = t().load(choice);
  for (const b of ui.models) b.querySelector('.model-meta').textContent = `${MODELS[b.dataset.model].by}, ${sizeOf(b.dataset.model)}`;
  ui.benchBtn.textContent = t().benchRun;
  ui.suggest.textContent = '';
  for (const q of t().suggestions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = q;
    b.addEventListener('click', () => { ui.input.value = q; submit(); });
    ui.suggest.append(b);
  }
  renderTable();
}

function selectModel(key) {
  if (busy) return;
  choice = key;
  for (const b of ui.models) b.setAttribute('aria-checked', String(b.dataset.model === key));
  const loaded = engine && engine.key === key;
  ui.load.hidden = loaded;
  ui.load.disabled = !gpu || !buildOf(key);
  ui.form.hidden = ui.suggest.hidden = ui.benchBtn.hidden = !loaded;
  renderStatic();
  if (gpu && !buildOf(key)) setStatus(t().needsF16);
  else if (!busy && !loaded && ui.status.textContent === t().needsF16) setStatus('');
}

async function detectGpu() {
  try {
    const adapter = navigator.gpu && await navigator.gpu.requestAdapter();
    if (!adapter) return null;
    const info = adapter.info || {};
    return { f16: adapter.features.has('shader-f16'), info: [info.vendor, info.architecture].filter(Boolean).join(' ') };
  } catch (e) { return null; }
}

async function load(key = choice) {
  if (busy || !gpu || !buildOf(key)) return;
  busy = true;
  ui.load.disabled = true;
  try {
    if (engine) { await engine.unload(); engine = null; }
    setStatus(t().loading, 0);
    const onProgress = (p, compiling) => setStatus(compiling ? t().compiling : `${t().loading}, ${Math.round(p * 100)} %`, p);
    engine = await loadModel(key, onProgress);
    setStatus(t().ready(key));
  } catch (err) {
    console.error(err);
    engine = null;
    setStatus(`${t().failed}: ${err && err.message ? err.message : err}`);
  } finally {
    busy = false;
    ui.load.disabled = false;
    selectModel(key);
  }
}

// Ask one question; returns everything the benchmark needs.
async function ask(question, onToken = () => {}) {
  const picked = retrieve(question, excerpts());
  const messages = buildMessages(question, picked);
  const { text, stats } = await engine.generate(messages, onToken);
  return { question, picked: picked.map(c => c.id), raw: text, stats, ...check(text, picked, question) };
}

async function submit() {
  const q = ui.input.value.trim();
  if (!q || !engine || busy) return;
  busy = true;
  ui.input.disabled = true;
  ui.out.textContent = '';
  setStatus(t().reading);
  try {
    const r = await ask(q, n => setStatus(t().writing(n)));
    setStatus('');
    renderAnswer(r);
  } catch (err) {
    console.error(err);
    setStatus(`${t().failed}: ${err && err.message ? err.message : err}`);
    if (/lost|OrtRun/i.test(String(err && err.message))) { engine = null; selectModel(choice); }
  } finally {
    busy = false;
    ui.input.disabled = false;
  }
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function entryTitle(id) {
  const target = $(id);
  if (!target) return id;
  if (id === 'intro') return fr() ? 'Présentation' : 'Introduction';
  const h = target.querySelector('h3, strong, h2');
  return h ? h.textContent : id;
}

function renderAnswer(r) {
  const box = el('div', 'answer');
  box.append(el('p', 'answer-q', r.question));
  if (r.shown) {
    box.append(el('p', 'answer-text', r.answer));
    for (const c of r.cites) {
      const p = el('p', 'answer-src');
      const a = el('a', 'jump', entryTitle(c.id));
      a.href = `#${c.id}`;
      p.append(`${t().sources}: `, a, ` “${c.quote}”`);
      box.append(p);
    }
  } else {
    box.append(el('p', 'answer-text', t().notFound));
  }
  box.append(el('p', 'answer-stats', `${MODELS[engine.key].name}. ${t().stats(r.stats)}`));
  const det = el('details', 'answer-raw');
  det.append(el('summary', '', t().raw));
  const why = r.reason ? t().why[r.reason] : '';
  det.append(el('pre', '', `${r.raw.trim()}\n\n${why}\nExcerpts given to the model: ${r.picked.join(', ')}`));
  box.append(det);
  ui.out.append(box);
}

/* ── Benchmark ──────────────────────────────────────────────────────────── */

function score(q, r) {
  if (!q.answerable) return r.shown ? 'wrong' : 'ok';
  if (!r.shown) return 'miss';
  const ids = r.cites.map(c => c.id);
  const seen = norm(`${r.answer} ${r.cites.map(c => c.quote).join(' ')}`);
  const ok = q.ids.some(id => ids.includes(id)) && q.kw.some(k => seen.includes(norm(k)));
  return ok ? 'ok' : 'wrong';
}

const median = xs => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
};

async function runBench(onProgress = () => {}) {
  const questions = await (await fetch('ask/bench.json', { cache: 'no-cache' })).json();
  const rows = [];
  for (const [i, q] of questions.entries()) {
    onProgress(i + 1, questions.length);
    const r = await ask(q.q);
    rows.push({ q: q.q, set: q.set || 'main', answerable: q.answerable, result: score(q, r), shown: r.shown, answer: r.shown ? r.answer : '', cites: r.cites.map(c => c.id), reason: r.reason, stats: r.stats });
    if (window.__benchLog) window.__benchLog(i + 1, rows[rows.length - 1]); // headless runner only
  }
  // "main": the questions used while building the checks; "holdout": written before any model output was seen
  const summary = set => {
    const rs = rows.filter(r => r.set === set);
    const answerable = rs.filter(r => r.answerable), traps = rs.filter(r => !r.answerable);
    return {
      answered: { ok: answerable.filter(r => r.result === 'ok').length, total: answerable.length },
      refused: { ok: traps.filter(r => r.result === 'ok').length, total: traps.length },
      wrongShown: rs.filter(r => r.result === 'wrong').length,
    };
  };
  return {
    model: engine.key,
    name: MODELS[engine.key].name,
    runtime: RUNTIME,
    dtype: engine.dtype,
    download: buildOf(engine.key)[1],
    gpu: gpu && gpu.info,
    date: new Date().toISOString().slice(0, 10),
    ...summary('main'),
    holdout: summary('holdout'),
    ttft: median(rows.map(r => r.stats.ttft)),
    prefill: median(rows.map(r => r.stats.prefill)),
    decode: median(rows.map(r => r.stats.decode)),
    rows,
  };
}

function renderTable() {
  const cols = [];
  for (const key of ['light', 'quality']) {
    if (published && published[key]) cols.push({ head: MODELS[key].name, r: published[key], key });
  }
  for (const key of Object.keys(local)) cols.push({ head: t().thisDevice(key), r: local[key], key });
  if (Object.keys(local).length) {
    const a = el('a', 'bench-export', t().export);
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ device: navigator.userAgent, ...local }, null, 1)], { type: 'application/json' }));
    a.download = 'results.json';
    queueMicrotask(() => ui.bench.append(a));
  }
  const L = fr();
  const lines = [
    [L ? 'Téléchargement' : 'Download', c => `${c.r.download < 1000 ? c.r.download : fmt(c.r.download / 1000, 1)} ${c.r.download < 1000 ? (L ? 'Mo' : 'MB') : (L ? 'Go' : 'GB')} (${c.r.dtype})`],
    [L ? 'Bonnes réponses' : 'Correct answers', c => `${c.r.answered.ok} / ${c.r.answered.total}`],
    [L ? 'Pièges refusés' : 'Traps refused', c => `${c.r.refused.ok} / ${c.r.refused.total}`],
    [L ? 'Réponses fausses affichées' : 'Wrong answers shown', c => String(c.r.wrongShown)],
    [L ? 'Nouvelles questions : bonnes réponses' : 'New questions: correct answers', c => (c.r.holdout ? `${c.r.holdout.answered.ok} / ${c.r.holdout.answered.total}` : '?')],
    [L ? 'Nouvelles questions : pièges refusés' : 'New questions: traps refused', c => (c.r.holdout ? `${c.r.holdout.refused.ok} / ${c.r.holdout.refused.total}` : '?')],
    [L ? 'Nouvelles questions : réponses fausses' : 'New questions: wrong answers shown', c => (c.r.holdout ? String(c.r.holdout.wrongShown) : '?')],
    [L ? 'Premier token (médiane)' : 'First token (median)', c => `${fmt(c.r.ttft, 1)} s`],
    [L ? 'Lecture du prompt' : 'Prompt reading', c => `${fmt(c.r.prefill, 0)} tok/s`],
    [L ? 'Écriture' : 'Writing', c => `${fmt(c.r.decode, 1)} tok/s`],
  ];
  ui.bench.textContent = '';
  if (!cols.length) return;
  const table = el('table', 'bench-table');
  const head = el('tr');
  head.append(el('th', '', ''), ...cols.map(c => el('th', '', c.head)));
  table.append(head);
  for (const [label, cell] of lines) {
    const tr = el('tr');
    tr.append(el('th', '', label), ...cols.map(c => el('td', '', cell(c))));
    table.append(tr);
  }
  ui.bench.append(table);
  const ref = published && (published.quality || published.light);
  if (ref) {
    const day = new Date(`${ref.date}T12:00:00`).toLocaleDateString(L ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    ui.bench.append(el('p', 'bench-note', L
      ? `Mesuré le ${day} sur ${published.device}. ${ref.answered.total} questions dont la réponse est dans le CV et ${ref.refused.total} pièges dont la réponse n’y est pas : un piège est réussi quand la page affiche « le CV ne le dit pas ». Les vérifications ont été mises au point sur ces 40 questions, donc ce score est optimiste ; les 20 nouvelles questions ont été écrites avant d’avoir vu la moindre réponse du modèle.`
      : `Measured on ${day} on ${published.device}. ${ref.answered.total} questions answered by the CV and ${ref.refused.total} traps it does not answer: a trap passes when the page shows “the CV does not say”. The checks were tuned on these 40 questions, so that score is optimistic; the 20 new questions were written before seeing any model output.`));
    if (!published.quality) {
      ui.bench.append(el('p', 'bench-note', L
        ? 'Qwen3 4 bits n’apparaît pas encore : la machine de référence n’a pas de calcul 16 bits sur GPU. Lancez-le sur votre appareil ci-dessus pour comparer.'
        : 'Qwen3 4-bit is not listed yet: the reference machine has no 16-bit GPU shaders. Run it on your device above to compare.'));
    }
    const det = el('details', 'bench-rows');
    det.append(el('summary', '', L ? 'Voir toutes les questions et réponses' : 'See every question and answer'));
    for (const key of ['light', 'quality']) {
      if (!published[key]) continue;
      det.append(el('p', 'bench-model', MODELS[key].name));
      const ol = el('ol');
      for (const row of published[key].rows) {
        const li = el('li', `bench-${row.result}`);
        li.append(el('span', 'bench-q', row.q), el('span', 'bench-a', row.shown ? row.answer : (L ? 'Le CV ne le dit pas.' : 'The CV does not say.')));
        ol.append(li);
      }
      det.append(ol);
    }
    ui.bench.append(det);
  }
}

async function benchHere() {
  if (!engine || busy) return;
  busy = true;
  ui.benchBtn.disabled = true;
  try {
    local[engine.key] = await runBench((i, n) => setStatus(t().benchRunning(i, n), i / n));
    setStatus('');
    renderTable();
  } catch (err) {
    console.error(err);
    setStatus(`${t().failed}: ${err && err.message ? err.message : err}`);
    if (/lost|OrtRun/i.test(String(err && err.message))) { engine = null; busy = false; selectModel(choice); }
  } finally {
    busy = false;
    ui.benchBtn.disabled = false;
  }
}

/* ── Wiring ─────────────────────────────────────────────────────────────── */

async function init() {
  for (const b of ui.models) b.addEventListener('click', () => selectModel(b.dataset.model));
  ui.load.addEventListener('click', () => load());
  ui.form.addEventListener('submit', e => { e.preventDefault(); submit(); });
  ui.benchBtn.addEventListener('click', benchHere);
  document.addEventListener('langchange', renderStatic);

  try { published = await (await fetch('ask/results.json', { cache: 'no-cache' })).json(); } catch (e) { published = null; }
  gpu = await detectGpu();
  selectModel(choice);
  if (!gpu) {
    ui.load.disabled = true;
    setStatus(t().noGpu);
  }

  // Used by the headless runner that produces ask/results.json, and for debugging
  window.askBench = async key => {
    await load(key);
    if (!engine) throw new Error('model failed to load');
    return runBench();
  };
  window.askDebug = {
    load,
    ask: q => ask(q),
    retrieve: q => retrieve(q, excerpts()).map(c => c.id),
    prompt: q => buildMessages(q, retrieve(q, excerpts()))[0].content,
    // replay the final checks on a recorded answer (to tune the guard without running the model)
    support: (answer, ids, question) => {
      const all = excerpts(), byId = new Map(all.map(c => [c.id, c]));
      const cites = ids.map(id => ({ id }));
      return { negative: NEGATIVE.test(norm(answer)), coverage: coverage(question, cites, byId), ...support(answer, cites, question, byId) };
    },
  };
}

init();
