// Texto -> WAV. Provedores (TTS_PROVIDER no .env):
//   sapi       : vozes do Windows (System.Speech), offline, sem instalar nada
//   xtts       : Coqui XTTS v2 clonando VOICE_REFERENCE_WAV (licenca NAO comercial)
//   chatterbox : Chatterbox multilingue clonando VOICE_REFERENCE_WAV (MIT)
//   openai     : /v1/audio/speech (OPENAI_API_KEY; OPENAI_BASE_URL para APIs compativeis)
//   gemini     : Gemini TTS (GEMINI_API_KEY)
//   elevenlabs : ElevenLabs (ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID)
//   cartesia   : Cartesia Sonic (CARTESIA_API_KEY + CARTESIA_VOICE_ID)
//   fish       : Fish Audio (FISH_API_KEY + FISH_VOICE_ID)
//   custom     : qualquer outra API de voz, montada pelo painel (endereco, cabecalhos, corpo)
// Tudo isso e escolhido no painel (aba Voz). Se uma API falhar, aquela fala sai com a voz do Windows.
// xtts/chatterbox rodam em server/voice/voice_server.py (iniciado por voice_service.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const cfg = require('./config');
const log = require('./log');
const { tidyWav, readWav, toMono } = require('./lipsync');
const { apiError, isTransient } = require('./apierror');

const ACCENTS = {
  nao: 'não', voce: 'você', voces: 'vocês', tambem: 'também', ate: 'até', ja: 'já',
  alguem: 'alguém', ninguem: 'ninguém', alem: 'além', acao: 'ação', coracao: 'coração',
  emocao: 'emoção', historia: 'história', maca: 'maçã', macas: 'maçãs', agradeco: 'agradeço',
};

function prepareText(text, { xtts = false } = {}) {
  let t = String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  t = t.replace(/\b[A-Za-zÀ-ÿ]+\b/g, (w) => {
    const r = ACCENTS[w.toLowerCase()];
    if (!r) return w;
    return w[0] === w[0].toUpperCase() ? r[0].toUpperCase() + r.slice(1) : r;
  });
  t = t.replace(/\.{2,}|…+/g, ', ').replace(/(?<!\d)\.(?!\d)/g, ',').replace(/\s+([,!?;:])/g, '$1');
  t = t.replace(/([,!?;:]){2,}/g, '$1').replace(/\s+/g, ' ').trim().replace(/^[ ,;:]+|[ ,;:]+$/g, '');
  // XTTS pronuncia "ç" estranho e "x" de "explicar" como "ks"
  if (xtts) t = t.replace(/ç/g, 'ss').replace(/Ç/g, 'SS').replace(/\bexpl/gi, (m) => 'espl');
  return t;
}

function outFile() {
  fs.mkdirSync(cfg.AUDIO_DIR, { recursive: true });
  return path.join(cfg.AUDIO_DIR, `speech_${crypto.randomBytes(6).toString('hex')}.wav`);
}

function sapi(text, out) {
  const txt = out + '.txt';
  fs.writeFileSync(txt, text, 'utf8');
  const script = [
    'Add-Type -AssemblyName System.Speech;',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
    `$want = '${cfg.SAPI_VOICE.replace(/'/g, "''")}';`,
    '$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo };',
    '$pick = $v | Where-Object { $_.Name -like "*$want*" } | Select-Object -First 1;',
    "if (-not $pick) { $pick = $v | Where-Object { $_.Culture.Name -eq 'pt-BR' } | Select-Object -First 1 };",
    'if ($pick) { $s.SelectVoice($pick.Name) };',
    `$s.SetOutputToWaveFile('${out.replace(/'/g, "''")}');`,
    `$s.Speak([IO.File]::ReadAllText('${txt.replace(/'/g, "''")}', [Text.Encoding]::UTF8));`,
    '$s.Dispose();',
  ].join(' ');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 60000 }, (err) => {
      fs.rm(txt, () => {});
      err ? reject(err) : resolve(out);
    });
  });
}

// Servidor de voz local (server/voice/voice_server.py): XTTS v2 ou Chatterbox,
// os dois com a mesma API e clonando a voz de VOICE_REFERENCE_WAV.
async function cloned(engine, text, out) {
  if (!fs.existsSync(cfg.VOICE_REFERENCE_WAV)) throw new Error(`Voz de referencia ausente: ${cfg.VOICE_REFERENCE_WAV}`);
  const base = engine === 'chatterbox' ? cfg.CHATTERBOX_URL : cfg.XTTS_URL;
  const res = await fetch(`${base.replace(/\/$/, '')}/tts_to_audio/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, speaker_wav: cfg.VOICE_REFERENCE_WAV, language: 'pt' }),
    signal: AbortSignal.timeout(120000), // CPU: frases longas podem levar dezenas de segundos
  });
  if (!res.ok) throw new Error(`${engine} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  tidyWav(out); // tira silencios longos e o "resto" de som no final
  return out;
}

const trimUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Pedido para uma API de voz; tenta de novo uma vez se a rede/API falhar de passagem.
async function request(name, service, url, init, timeoutMs = 60000) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return res;
      throw await apiError(name, service, res);
    } catch (e) {
      if (attempt === 0 && isTransient(e)) {
        await sleep(600);
        continue;
      }
      if (e.name === 'TimeoutError') throw new Error(`${name} não respondeu em ${Math.round(timeoutMs / 1000)} s`);
      if (!e.status) throw new Error(`sem conexão com ${name} (${e.cause?.code || e.message}). Confira a internet`);
      throw e;
    }
  }
}

// Ultimo erro da voz por API: o painel mostra por que a fala saiu com a voz do Windows.
const health = { error: '' };

// PCM cru (16 bits, mono) -> arquivo WAV
function writePcmWav(out, pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(out, Buffer.concat([h, pcm]));
}

// A voz da OpenAI tem chave e endereco proprios (vazios = a chave da aba IA e a API oficial).
// Antes ela usava o endereco da aba IA: quem escrevia com Groq/OpenRouter ficava sem voz.
const ttsBase = () => trimUrl(cfg.OPENAI_TTS_BASE_URL || 'https://api.openai.com/v1');
const ttsKey = () => cfg.OPENAI_TTS_API_KEY || cfg.OPENAI_API_KEY;
const ttsQuirks = { instructions: true };

async function openai(text, out) {
  if (/api\.openai\.com/.test(ttsBase()) && !ttsKey()) throw new Error('chave da OpenAI não configurada (aba Voz do painel)');
  const model = String(cfg.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts').trim();
  for (let tries = 0; ; tries++) {
    const body = { model, voice: String(cfg.OPENAI_TTS_VOICE || 'nova').trim().toLowerCase(), input: text, response_format: 'wav' };
    // o gpt-4o-mini-tts aceita instrucoes de como falar: sem isso as vezes sai sotaque de Portugal
    if (/gpt-4o/.test(model) && ttsQuirks.instructions) body.instructions = 'Fale em português do Brasil, com sotaque brasileiro, animado e natural, como numa live.';
    try {
      const res = await request('OpenAI TTS', 'openai', `${ttsBase()}/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(ttsKey() ? { Authorization: `Bearer ${ttsKey()}` } : {}) },
        body: JSON.stringify(body),
      });
      fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
      return out;
    } catch (e) {
      if (tries === 0 && e.status === 400 && body.instructions && /instruction/i.test(e.apiMessage || '')) {
        ttsQuirks.instructions = false;
        continue;
      }
      throw e;
    }
  }
}

// Gemini devolve PCM 24 kHz em base64 dentro do JSON.
async function gemini(text, out) {
  if (!cfg.GEMINI_API_KEY) throw new Error('chave do Gemini não configurada (aba Voz do painel)');
  const model = String(cfg.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts').trim().replace(/^models\//, '');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await request('Gemini TTS', 'gemini', url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: String(cfg.GEMINI_TTS_VOICE || 'Kore').trim() } } },
      },
    }),
  });
  const part = ((await res.json()).candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
  if (!part) throw new Error('Gemini TTS não devolveu áudio');
  const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType || '')?.[1]) || 24000;
  writePcmWav(out, Buffer.from(part.inlineData.data, 'base64'), rate);
  return out;
}

// ElevenLabs: pcm_24000 evita decodificar MP3 (vem 16 bits, mono, 24 kHz).
// O campo aceita o ID da voz ou o NOME dela (colar o nome dava "voz nao encontrada").
const voiceIds = new Map();
async function elevenVoiceId() {
  const want = String(cfg.ELEVENLABS_VOICE_ID || '').trim();
  if (/^[A-Za-z0-9]{20}$/.test(want)) return want;
  const k = want.toLowerCase();
  if (voiceIds.has(k)) return voiceIds.get(k);
  const res = await request('ElevenLabs', 'elevenlabs', `https://api.elevenlabs.io/v2/voices?page_size=100&search=${encodeURIComponent(want)}`, { headers: { 'xi-api-key': cfg.ELEVENLABS_API_KEY } }, 20000);
  const voices = (await res.json()).voices || [];
  const hit = voices.find((v) => v.name.toLowerCase() === k) || voices.find((v) => v.name.toLowerCase().startsWith(k));
  if (!hit) throw new Error(`ElevenLabs: não achei a voz "${want}" na sua conta. Copie o Voice ID em elevenlabs.io > Voices (botão "ID")`);
  voiceIds.set(k, hit.voice_id);
  return hit.voice_id;
}

async function elevenlabs(text, out) {
  if (!cfg.ELEVENLABS_API_KEY) throw new Error('chave da ElevenLabs não configurada (aba Voz do painel)');
  const model = String(cfg.ELEVENLABS_MODEL || 'eleven_flash_v2_5').trim();
  const res = await request('ElevenLabs', 'elevenlabs', `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(await elevenVoiceId())}?output_format=pcm_24000`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'xi-api-key': cfg.ELEVENLABS_API_KEY },
    body: JSON.stringify({ text, model_id: model }),
  });
  let pcm = Buffer.from(await res.arrayBuffer());
  if (pcm.length < 100) throw new Error('ElevenLabs não devolveu áudio');
  if (pcm.length % 2) pcm = pcm.subarray(0, pcm.length - 1); // amostras de 16 bits: tamanho par
  writePcmWav(out, pcm, 24000);
  return out;
}

// Grava qualquer WAV como PCM 16 bits mono, o formato que o jogo toca (as APIs as vezes mandam
// float 32 bits, 24 bits ou estereo, que o Godot tocaria como chiado).
function writeWav16(out, buf) {
  const wav = readWav(buf);
  if (wav.format === 1 && wav.bits === 16 && wav.channels === 1) return fs.writeFileSync(out, buf);
  const mono = toMono(wav);
  const pcm = Buffer.alloc(mono.length * 2);
  for (let i = 0; i < mono.length; i++) pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(mono[i] * 32767))), i * 2);
  writePcmWav(out, pcm, wav.rate);
}

// Audio que chegou de uma API: WAV (com cabecalho) ou PCM 16 bits cru. MP3/OGG o jogo nao toca.
// `raw`: sabemos que vem PCM cru (nao procura MP3: uma amostra -1 comeca com os mesmos bytes FF FB).
function saveAudio(out, buf, rate, name, { raw = false } = {}) {
  const head = buf.subarray(0, 4).toString('latin1');
  if (head === 'RIFF') return writeWav16(out, buf);
  const mp3 = head.startsWith('ID3') || (buf[0] === 0xff && [0xfb, 0xf3, 0xf2, 0xfa].includes(buf[1]));
  if (!raw && (mp3 || head === 'OggS' || head === 'fLaC'))
    throw new Error(`${name} devolveu MP3/OGG, e o jogo só toca WAV ou PCM. Peça o formato "wav" ou "pcm" na configuração da API`);
  if (buf.length < 200) throw new Error(`${name} não devolveu áudio`);
  writePcmWav(out, buf.length % 2 ? buf.subarray(0, buf.length - 1) : buf, rate);
}

// Muita gente cola o link da pagina da voz em vez do ID: tira o ID de dentro do link.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const FISH_ID = /\b[0-9a-f]{32}\b/i;

// ---- Cartesia (play.cartesia.ai): voz rapida (~100 ms para comecar), muitas vozes em portugues.
const cartesiaHeaders = () => ({ Authorization: `Bearer ${cfg.CARTESIA_API_KEY}`, 'Cartesia-Version': cfg.CARTESIA_VERSION });
const cartesiaIds = new Map();
async function cartesiaVoiceId() {
  const want = String(cfg.CARTESIA_VOICE_ID || '').trim();
  const id = UUID.exec(want);
  if (id) return id[0];
  const k = want.toLowerCase();
  if (cartesiaIds.has(k)) return cartesiaIds.get(k);
  // vazio = a primeira voz em portugues; senao procura pelo nome
  const q = want ? `q=${encodeURIComponent(want)}&limit=50` : 'language=pt&limit=1';
  const res = await request('Cartesia', 'cartesia', `https://api.cartesia.ai/voices?${q}`, { headers: cartesiaHeaders() }, 20000);
  const voices = (await res.json()).data || [];
  const hit = want ? voices.find((v) => v.name.toLowerCase() === k) || voices.find((v) => v.name.toLowerCase().startsWith(k)) : voices[0];
  if (!hit) throw new Error(`Cartesia: não achei a voz "${want}". Escolha uma em "Ver vozes" ou copie o ID em play.cartesia.ai/voices`);
  if (!want) log.info('voz', `Cartesia: sem voz escolhida, usando "${hit.name}" (português)`);
  cartesiaIds.set(k, hit.id);
  return hit.id;
}

async function cartesia(text, out) {
  if (!cfg.CARTESIA_API_KEY) throw new Error('chave da Cartesia não configurada (aba Voz do painel)');
  const res = await request('Cartesia', 'cartesia', 'https://api.cartesia.ai/tts/bytes', {
    method: 'POST',
    headers: { ...cartesiaHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model_id: String(cfg.CARTESIA_MODEL || 'sonic-3.6').trim(),
      transcript: text,
      voice: { id: await cartesiaVoiceId() },
      language: 'pt',
      output_format: { container: 'raw', encoding: 'pcm_s16le', sample_rate: 24000 },
    }),
  });
  saveAudio(out, Buffer.from(await res.arrayBuffer()), 24000, 'Cartesia', { raw: true });
  return out;
}

// ---- Fish Audio (fish.audio): milhares de vozes da comunidade e clonagem; a voz e o "reference_id".
const fishHeaders = () => ({ Authorization: `Bearer ${cfg.FISH_API_KEY}` });
const fishIds = new Map();
async function fishVoiceId() {
  const want = String(cfg.FISH_VOICE_ID || '').trim();
  const id = FISH_ID.exec(want);
  if (id) return id[0];
  const k = want.toLowerCase();
  if (fishIds.has(k)) return fishIds.get(k);
  // vazio = a voz em portugues mais usada; senao procura pelo nome (as suas primeiro)
  const lists = want
    ? [`self=true&title=${encodeURIComponent(want)}&page_size=20`, `title=${encodeURIComponent(want)}&page_size=20&sort_by=task_count`]
    : ['language=pt&page_size=1&sort_by=task_count'];
  let hit = null;
  for (const q of lists) {
    const res = await request('Fish Audio', 'fish', `https://api.fish.audio/model?${q}`, { headers: fishHeaders() }, 20000);
    const items = ((await res.json()).items || []).filter((m) => m.state === 'trained' || !m.state);
    hit = want ? items.find((m) => m.title.toLowerCase() === k) || items.find((m) => m.title.toLowerCase().startsWith(k)) : items[0];
    if (hit) break;
  }
  if (!hit) throw new Error(`Fish Audio: não achei a voz "${want}". Escolha uma em "Ver vozes" ou cole o link da voz (fish.audio/m/...)`);
  if (!want) log.info('voz', `Fish Audio: sem voz escolhida, usando "${hit.title}" (português)`);
  fishIds.set(k, hit._id);
  return hit._id;
}

async function fish(text, out) {
  if (!cfg.FISH_API_KEY) throw new Error('chave da Fish Audio não configurada (aba Voz do painel)');
  const res = await request('Fish Audio', 'fish', 'https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: { ...fishHeaders(), 'Content-Type': 'application/json', model: String(cfg.FISH_MODEL || 's2.1-pro').trim() },
    body: JSON.stringify({
      text,
      reference_id: await fishVoiceId(),
      format: 'wav',
      sample_rate: 24000,
      language: 'pt',
      latency: cfg.FISH_LATENCY || 'balanced', // "balanced" comeca a falar mais rapido que o padrao
      normalize: true,
    }),
  }, 90000);
  saveAudio(out, Buffer.from(await res.arrayBuffer()), 24000, 'Fish Audio');
  return out;
}

// ---- API personalizada: qualquer servico de voz por HTTP. No painel a pessoa escreve o endereco,
// os cabecalhos e o corpo do pedido usando {text} (a fala), {voice} (a voz) e {key} (a chave).
// A resposta pode ser WAV, PCM 16 bits cru ou um JSON com o audio em base64.
const xmlEscape = (s) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
function fillTemplate(template, vars, escape = (s) => s) {
  return String(template || '').replace(/\{(text|voice|key)\}/g, (_, k) => escape(String(vars[k] ?? '')));
}

function parseHeaders(text, vars) {
  const headers = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*([^:#\s][^:]*):\s*(.*)$/.exec(line);
    if (m) headers[m[1].trim()] = fillTemplate(m[2].trim(), vars);
  }
  return headers;
}

// "audio", "data.audio", "results[0].audio" -> valor dentro do JSON
function pickPath(obj, p) {
  return String(p || '')
    .split(/\.|\[(\d+)\]/)
    .filter(Boolean)
    .reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function customRequest(text) {
  const vars = { text, voice: cfg.CUSTOM_TTS_VOICE, key: cfg.CUSTOM_TTS_API_KEY };
  if (!cfg.CUSTOM_TTS_URL) throw new Error('falta o endereço da API personalizada (aba Voz do painel)');
  const url = fillTemplate(cfg.CUSTOM_TTS_URL, vars, encodeURIComponent);
  const headers = parseHeaders(cfg.CUSTOM_TTS_HEADERS, vars);
  const method = cfg.CUSTOM_TTS_METHOD === 'GET' ? 'GET' : 'POST';
  let body;
  if (method === 'POST') {
    const tpl = String(cfg.CUSTOM_TTS_BODY || '').trim();
    const type = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
    if (/xml/i.test(type) || tpl.startsWith('<')) body = fillTemplate(tpl, vars, xmlEscape); // ex.: SSML da Azure
    else if (/^[{[]/.test(tpl)) {
      body = fillTemplate(tpl, vars, (s) => JSON.stringify(s).slice(1, -1)); // aspas e acentos seguros no JSON
      try {
        JSON.parse(body);
      } catch (e) {
        throw new Error(`o corpo da API personalizada não é um JSON válido (${e.message}). Confira vírgulas e aspas`);
      }
      if (!type) headers['Content-Type'] = 'application/json';
    } else body = fillTemplate(tpl, vars);
  }
  return { url, init: { method, headers, body } };
}

async function custom(text, out) {
  const { url, init } = customRequest(text);
  const res = await request('API de voz personalizada', 'custom', url, init);
  const buf = Buffer.from(await res.arrayBuffer());
  const rate = Number(cfg.CUSTOM_TTS_SAMPLE_RATE) || 24000;
  let format = cfg.CUSTOM_TTS_FORMAT || 'auto';
  if (format === 'auto') format = /json/i.test(res.headers.get('content-type') || '') || buf[0] === 0x7b ? 'json' : 'audio';
  if (format !== 'json') {
    saveAudio(out, buf, rate, 'A API personalizada');
    return out;
  }
  let j;
  try {
    j = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('a API personalizada devolveu um JSON inválido');
  }
  const value = pickPath(j, cfg.CUSTOM_TTS_JSON_PATH || 'audio');
  if (typeof value !== 'string' || !value) {
    throw new Error(`não achei o áudio no campo "${cfg.CUSTOM_TTS_JSON_PATH || 'audio'}" do JSON. Campos que vieram: ${Object.keys(j).slice(0, 8).join(', ')}`);
  }
  saveAudio(out, Buffer.from(value.replace(/^data:[^,]*,/, ''), 'base64'), rate, 'A API personalizada');
  return out;
}

const API_VOICES = { openai, gemini, elevenlabs, cartesia, fish, custom };

// ------------------------------------------------------------ "Ver vozes" do painel

const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
const GEMINI_VOICES = {
  Zephyr: 'clara', Puck: 'animada', Charon: 'informativa', Kore: 'firme', Fenrir: 'empolgada', Leda: 'jovem', Orus: 'firme', Aoede: 'leve',
  Callirrhoe: 'tranquila', Autonoe: 'clara', Enceladus: 'sussurrada', Iapetus: 'clara', Umbriel: 'tranquila', Algieba: 'suave', Despina: 'suave',
  Erinome: 'clara', Algenib: 'rouca', Rasalgethi: 'informativa', Laomedeia: 'animada', Achernar: 'macia', Alnilam: 'firme', Schedar: 'equilibrada',
  Gacrux: 'madura', Pulcherrima: 'direta', Achird: 'amigável', Zubenelgenubi: 'casual', Vindemiatrix: 'gentil', Sadachbia: 'viva',
  Sadaltager: 'conhecedora', Sulafat: 'calorosa',
};

function sapiVoices() {
  const script = 'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.Name + "|" + $_.VoiceInfo.Gender }';
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 20000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve([]);
      resolve(String(stdout).split(/\r?\n/).filter(Boolean).map((l) => {
        const [name, culture, gender] = l.split('|');
        return { id: name.replace(/^Microsoft\s+/i, '').replace(/\s+Desktop$/i, ''), name, info: `${culture} · ${gender === 'Female' ? 'feminina' : 'masculina'}`, pt: /^pt/i.test(culture) };
      }).sort((a, b) => b.pt - a.pt));
    });
  });
}

// Vozes que a pessoa pode escolher para o provedor (usa a chave salva; a chave nunca volta ao navegador).
async function listVoices(provider) {
  if (provider === 'sapi') return { voices: await sapiVoices() };
  if (provider === 'openai') return { voices: OPENAI_VOICES.map((v) => ({ id: v, name: v })), note: 'Todas falam português. marin e cedar só funcionam com o gpt-4o-mini-tts.' };
  if (provider === 'gemini') return { voices: Object.entries(GEMINI_VOICES).map(([id, info]) => ({ id, name: id, info })), note: 'Todas falam português.' };
  if (provider === 'elevenlabs') {
    if (!cfg.ELEVENLABS_API_KEY) throw new Error('salve a chave da ElevenLabs primeiro');
    const res = await request('ElevenLabs', 'elevenlabs', 'https://api.elevenlabs.io/v2/voices?page_size=100', { headers: { 'xi-api-key': cfg.ELEVENLABS_API_KEY } }, 20000);
    const voices = ((await res.json()).voices || []).map((v) => ({ id: v.voice_id, name: v.name, info: { premade: 'padrão', cloned: 'clonada sua', professional: 'profissional', generated: 'criada' }[v.category] || v.category || '' }));
    return { voices, note: 'Vozes da sua conta. Todas falam português com os modelos multilíngues.' };
  }
  if (provider === 'cartesia') {
    if (!cfg.CARTESIA_API_KEY) throw new Error('salve a chave da Cartesia primeiro');
    const get = async (q) => ((await (await request('Cartesia', 'cartesia', `https://api.cartesia.ai/voices?${q}`, { headers: cartesiaHeaders() }, 20000)).json()).data || []);
    const [mine, pt] = await Promise.all([get('is_owner=true&limit=100'), get('language=pt&limit=100')]);
    const seen = new Set();
    const voices = [...mine, ...pt].filter((v) => !seen.has(v.id) && seen.add(v.id)).map((v) => ({
      id: v.id,
      name: v.name,
      info: [v.is_owner ? 'sua' : '', { feminine: 'feminina', masculine: 'masculina' }[v.gender] || '', (v.accents || []).map((a) => a.locale).join(', ') || v.language || ''].filter(Boolean).join(' · '),
    }));
    return { voices, note: 'Suas vozes e as vozes em português da Cartesia.' };
  }
  if (provider === 'fish') {
    if (!cfg.FISH_API_KEY) throw new Error('salve a chave da Fish Audio primeiro');
    const get = async (q) => ((await (await request('Fish Audio', 'fish', `https://api.fish.audio/model?${q}`, { headers: fishHeaders() }, 20000)).json()).items || []);
    const [mine, pt] = await Promise.all([get('self=true&page_size=50'), get('language=pt&page_size=60&sort_by=task_count')]);
    const seen = new Set();
    const voices = [...mine, ...pt].filter((m) => !seen.has(m._id) && seen.add(m._id) && (m.state === 'trained' || !m.state)).map((m) => ({
      id: m._id,
      name: m.title,
      info: [mine.includes(m) ? 'sua' : '', m.task_count ? `${m.task_count.toLocaleString('pt-BR')} usos` : ''].filter(Boolean).join(' · '),
    }));
    return { voices, note: 'Suas vozes e as vozes em português mais usadas da Fish Audio. Qualquer voz do site serve: cole o link dela (fish.audio/m/...).' };
  }
  return { voices: [], note: 'Este provedor não tem lista de vozes.' };
}

async function synthesize(text) {
  const provider = cfg.TTS_PROVIDER;
  const clean = prepareText(text, { xtts: provider === 'xtts' });
  if (!clean) throw new Error('Texto vazio');
  const out = outFile();
  if (provider === 'xtts' || provider === 'chatterbox') {
    try {
      return await cloned(provider, clean, out);
    } catch (e) {
      // a live nao fica muda: cai para a voz do Windows nesta fala
      log.warn('voz', `${provider} falhou (${e.message}); usei a voz do Windows nesta fala`);
      return sapi(prepareText(text), out);
    }
  }
  if (API_VOICES[provider]) {
    try {
      const file = await API_VOICES[provider](clean, out);
      health.error = '';
      return file;
    } catch (e) {
      // o mesmo erro a cada frase so encheria o log: o motivo aparece uma vez (e fica na aba Voz)
      if (health.error !== e.message) log.error('voz', `${provider} falhou: ${e.message}`);
      health.error = e.message;
      log.warn('voz', `usei a voz do Windows nesta fala (${provider} falhou)`);
      return sapi(clean, out);
    }
  }
  return sapi(clean, out);
}

// Botao "Testar" do painel: gera uma frase (a que a pessoa escreveu, ou a padrao) com as configuracoes atuais.
async function test(phrase) {
  const t = Date.now();
  const text = String(phrase || '').replace(/\s+/g, ' ').trim().slice(0, 300) || 'Olá! Este é um teste de voz.';
  const clean = prepareText(text, { xtts: cfg.TTS_PROVIDER === 'xtts' });
  const out = outFile();
  const provider = cfg.TTS_PROVIDER;
  if (provider === 'xtts' || provider === 'chatterbox') await cloned(provider, clean, out);
  else if (API_VOICES[provider]) {
    try {
      await API_VOICES[provider](clean, out);
      health.error = '';
    } catch (e) {
      health.error = e.message;
      throw e;
    }
  } else await sapi(clean, out);
  return { file: out, seconds: +((Date.now() - t) / 1000).toFixed(1), provider };
}

// Cada fala gera um WAV (e um .txt, na voz do Windows) em runs/audio. Numa live longa isso enche o disco:
// apaga o que tem mais de 30 min (o jogo toca cada audio logo depois de gerado).
function cleanOldAudio(maxAgeMs = 30 * 60 * 1000) {
  let files;
  try {
    files = fs.readdirSync(cfg.AUDIO_DIR);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const f of files) {
    if (!/\.(wav|txt)$/i.test(f)) continue;
    const p = path.join(cfg.AUDIO_DIR, f);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > maxAgeMs) {
        fs.unlinkSync(p);
        removed++;
      }
    } catch {
      /* em uso ou ja apagado: tenta na proxima */
    }
  }
  return removed;
}

const isApiVoice = (p = cfg.TTS_PROVIDER) => Boolean(API_VOICES[p]);

module.exports = {
  synthesize,
  prepareText,
  test,
  cleanOldAudio,
  isApiVoice,
  listVoices,
  customRequest,
  health: () => ({ ...health }),
  // mudou a voz/chave no painel: o erro antigo e os IDs achados pelo nome ja nao valem
  resetHealth: () => {
    health.error = '';
    for (const m of [voiceIds, cartesiaIds, fishIds]) m.clear();
  },
};
