// Texto -> WAV. Provedores (TTS_PROVIDER no .env):
//   sapi       : vozes do Windows (System.Speech), offline, sem instalar nada
//   xtts       : Coqui XTTS v2 clonando VOICE_REFERENCE_WAV (licenca NAO comercial)
//   chatterbox : Chatterbox multilingue clonando VOICE_REFERENCE_WAV (MIT)
//   openai     : /v1/audio/speech (OPENAI_API_KEY; OPENAI_BASE_URL para APIs compativeis)
//   gemini     : Gemini TTS (GEMINI_API_KEY)
//   elevenlabs : ElevenLabs (ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID)
// Tudo isso e escolhido no painel (aba Voz). Se uma API falhar, aquela fala sai com a voz do Windows.
// xtts/chatterbox rodam em server/voice/voice_server.py (iniciado por voice_service.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const cfg = require('./config');
const log = require('./log');
const { tidyWav } = require('./lipsync');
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

const API_VOICES = { openai, gemini, elevenlabs };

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

// Botao "Testar" do painel: gera uma frase curta com as configuracoes atuais.
async function test() {
  const t = Date.now();
  const clean = prepareText('Olá! Este é um teste de voz.', { xtts: cfg.TTS_PROVIDER === 'xtts' });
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
  health: () => ({ ...health }),
  resetHealth: () => {
    health.error = '';
  },
};
