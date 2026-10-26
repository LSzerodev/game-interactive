// Configuracoes editaveis pelo painel. O schema abaixo descreve cada campo (o painel monta
// a tela a partir dele) e valida o que chega. O valor fica em src/config.js (o mesmo objeto
// para todos os modulos) e e salvo em private/settings.json, que vale mais do que o .env.
const fs = require('fs');
const path = require('path');

const AI_PROVIDERS = ['ollama', 'openai', 'gemini'];
const TTS_PROVIDERS = ['sapi', 'openai', 'gemini', 'elevenlabs', 'cartesia', 'fish', 'custom', 'xtts', 'chatterbox'];

// group: aba do painel | type: text | password | number | select | bool | textarea
// when: so aparece quando outro campo tem um dos valores (ex.: { AI_PROVIDER: ['openai'] })
const SCHEMA = [
  // ---- TikTok
  { key: 'TIKTOK_USERNAME', group: 'tiktok', type: 'text', label: 'Usuário do TikTok', help: 'Sem o @. A live desse usuário é monitorada.' },
  { key: 'TIKTOK_PROXY', group: 'tiktok', type: 'text', label: 'Proxy (opcional)', help: 'Ex.: socks5h://127.0.0.1:9050' },
  { key: 'CHARACTER_NAME', group: 'tiktok', type: 'text', label: 'Nome do personagem', help: 'Deixe vazio para a IA não citar nome.' },

  // ---- IA
  { key: 'AI_PROVIDER', group: 'ia', type: 'select', label: 'Quem escreve as respostas', options: [['ollama', 'Ollama (local, grátis)'], ['openai', 'OpenAI / compatível'], ['gemini', 'Google Gemini']] },
  { key: 'AI_TEMPERATURE', group: 'ia', type: 'number', label: 'Criatividade (0 a 1.2)', min: 0, max: 1.2, step: 0.1, help: 'Padrão 0.7. Acima de 1 a IA começa a falar coisas sem sentido.' },
  { key: 'REPLY_LENGTH', group: 'ia', type: 'select', label: 'Tamanho da resposta', options: [['curta', 'Curta (~1 frase)'], ['normal', 'Normal (até 2 frases)']] },
  { key: 'OLLAMA_URL', group: 'ia', type: 'text', label: 'Endereço do Ollama', when: { AI_PROVIDER: ['ollama'] } },
  { key: 'OLLAMA_MODEL', group: 'ia', type: 'text', label: 'Modelo do Ollama', help: 'Ex.: gemma4:e4b, llama3.2, qwen2.5', when: { AI_PROVIDER: ['ollama'] } },
  { key: 'OLLAMA_NUM_CTX', group: 'ia', type: 'number', label: 'Contexto do Ollama', min: 1024, step: 1024, help: 'Mudar recarrega o modelo.', when: { AI_PROVIDER: ['ollama'] } },
  { key: 'OPENAI_API_KEY', group: 'ia', type: 'password', secret: true, label: 'Chave da OpenAI', help: 'Também usada na voz da OpenAI. Gere em platform.openai.com/api-keys.', when: { AI_PROVIDER: ['openai'] } },
  { key: 'OPENAI_BASE_URL', group: 'ia', type: 'text', label: 'Endereço da API', help: 'Troque para usar Groq, OpenRouter, DeepSeek, LM Studio... (qualquer API no formato da OpenAI).', when: { AI_PROVIDER: ['openai'] } },
  { key: 'OPENAI_MODEL', group: 'ia', type: 'text', label: 'Modelo de texto', help: 'Recomendado: gpt-4o-mini (rápido e barato) ou gpt-4.1-mini. Os gpt-5 e o-series "pensam" antes e demoram mais.', when: { AI_PROVIDER: ['openai'] } },
  { key: 'GEMINI_API_KEY', group: 'ia', type: 'password', secret: true, label: 'Chave do Gemini', help: 'Gere de graça em aistudio.google.com/apikey. Também usada na voz do Gemini.', when: { AI_PROVIDER: ['gemini'] } },
  { key: 'GEMINI_MODEL', group: 'ia', type: 'text', label: 'Modelo de texto', help: 'Recomendado: gemini-2.5-flash ou gemini-2.5-flash-lite (o mais rápido, com limite grátis maior).', when: { AI_PROVIDER: ['gemini'] } },

  // ---- Voz
  // voices: o painel mostra o botao "Ver vozes" (lista do provedor; clicar escolhe a voz)
  { key: 'TTS_PROVIDER', group: 'voz', type: 'select', label: 'Quem fala', options: [['sapi', 'Voz do Windows (grátis, offline)'], ['openai', 'OpenAI (API)'], ['gemini', 'Google Gemini (API)'], ['elevenlabs', 'ElevenLabs (API)'], ['cartesia', 'Cartesia (API, a mais rápida)'], ['fish', 'Fish Audio (API, milhares de vozes)'], ['custom', 'Outra API (personalizada)'], ['xtts', 'XTTS: voz clonada local (uso não comercial)'], ['chatterbox', 'Chatterbox: voz clonada local (MIT)']] },
  { key: 'SAPI_VOICE', group: 'voz', type: 'text', voices: 'sapi', label: 'Voz do Windows', help: 'Parte do nome da voz instalada (ex.: Maria). Sem achar, usa qualquer pt-BR.', when: { TTS_PROVIDER: ['sapi'] } },
  { key: 'OPENAI_TTS_API_KEY', group: 'voz', type: 'password', secret: true, fallback: 'OPENAI_API_KEY', label: 'Chave da OpenAI (voz)', help: 'Vazio = usa a chave da OpenAI da aba IA. Gere em platform.openai.com/api-keys (a conta precisa ter créditos).', when: { TTS_PROVIDER: ['openai'] } },
  { key: 'OPENAI_TTS_BASE_URL', group: 'voz', type: 'text', label: 'Endereço da API de voz', help: 'Deixe https://api.openai.com/v1, a não ser que use um servidor de voz compatível.', when: { TTS_PROVIDER: ['openai'] } },
  { key: 'OPENAI_TTS_MODEL', group: 'voz', type: 'text', label: 'Modelo de voz', help: 'gpt-4o-mini-tts (o melhor), tts-1 (o mais rápido) ou tts-1-hd', when: { TTS_PROVIDER: ['openai'] } },
  { key: 'OPENAI_TTS_VOICE', group: 'voz', type: 'text', voices: 'openai', label: 'Voz', help: 'nova, alloy, coral, echo, onyx, shimmer...', when: { TTS_PROVIDER: ['openai'] } },
  { key: 'GEMINI_API_KEY', group: 'voz', type: 'password', secret: true, label: 'Chave do Gemini', help: 'A mesma da aba IA (salvar aqui salva lá também).', when: { TTS_PROVIDER: ['gemini'] } },
  { key: 'GEMINI_TTS_MODEL', group: 'voz', type: 'text', label: 'Modelo de voz', help: 'Ex.: gemini-2.5-flash-preview-tts', when: { TTS_PROVIDER: ['gemini'] } },
  { key: 'GEMINI_TTS_VOICE', group: 'voz', type: 'text', voices: 'gemini', label: 'Voz', help: 'Kore, Puck, Charon, Zephyr, Aoede, Fenrir, Leda, Orus...', when: { TTS_PROVIDER: ['gemini'] } },
  { key: 'ELEVENLABS_API_KEY', group: 'voz', type: 'password', secret: true, label: 'Chave da ElevenLabs', help: 'Gere em elevenlabs.io > Developers > API Keys (libere a permissão Text to Speech).', when: { TTS_PROVIDER: ['elevenlabs'] } },
  { key: 'ELEVENLABS_VOICE_ID', group: 'voz', type: 'text', voices: 'elevenlabs', label: 'Voz', help: 'O Voice ID (ex.: 21m00Tcm4TlvDq8ikWAM) ou o nome exato da voz na sua conta. Pode ser uma voz clonada sua.', when: { TTS_PROVIDER: ['elevenlabs'] } },
  { key: 'ELEVENLABS_MODEL', group: 'voz', type: 'text', label: 'Modelo', help: 'eleven_flash_v2_5 (padrão, o mais rápido) ou eleven_multilingual_v2 (mais natural, mais lento)', when: { TTS_PROVIDER: ['elevenlabs'] } },
  { key: 'CARTESIA_API_KEY', group: 'voz', type: 'password', secret: true, label: 'Chave da Cartesia', help: 'Gere em play.cartesia.ai/keys (começa com sk_car_).', when: { TTS_PROVIDER: ['cartesia'] } },
  { key: 'CARTESIA_VOICE_ID', group: 'voz', type: 'text', voices: 'cartesia', label: 'Voz', help: 'O ID da voz, o link dela (play.cartesia.ai/voices/...) ou o nome. Vazio = uma voz em português.', when: { TTS_PROVIDER: ['cartesia'] } },
  { key: 'CARTESIA_MODEL', group: 'voz', type: 'text', label: 'Modelo', help: 'sonic-3.6 (padrão) ou sonic-latest', when: { TTS_PROVIDER: ['cartesia'] } },
  { key: 'FISH_API_KEY', group: 'voz', type: 'password', secret: true, label: 'Chave da Fish Audio', help: 'Gere em fish.audio/app/api-keys (a conta precisa ter créditos de API).', when: { TTS_PROVIDER: ['fish'] } },
  { key: 'FISH_VOICE_ID', group: 'voz', type: 'text', voices: 'fish', label: 'Voz', help: 'O link da voz (fish.audio/m/...), o ID dela ou o nome. Vazio = a voz em português mais usada.', when: { TTS_PROVIDER: ['fish'] } },
  { key: 'FISH_MODEL', group: 'voz', type: 'text', label: 'Modelo', help: 's2.1-pro (padrão), s2.1-pro-free (camada grátis de desenvolvedor), s2-pro ou s1', when: { TTS_PROVIDER: ['fish'] } },
  { key: 'FISH_LATENCY', group: 'voz', type: 'select', label: 'Velocidade x qualidade', options: [['balanced', 'Equilibrado (começa a falar mais rápido)'], ['normal', 'Normal (melhor qualidade)'], ['low', 'Baixa latência (o mais rápido)']], when: { TTS_PROVIDER: ['fish'] } },
  { key: 'CUSTOM_TTS_URL', group: 'voz', type: 'text', label: 'Endereço da API (URL)', help: 'O endereço completo do pedido de voz. Pode usar {text}, {voice} e {key}.', when: { TTS_PROVIDER: ['custom'] } },
  { key: 'CUSTOM_TTS_METHOD', group: 'voz', type: 'select', label: 'Método', options: [['POST', 'POST (manda o corpo abaixo)'], ['GET', 'GET (tudo vai no endereço)']], when: { TTS_PROVIDER: ['custom'] } },
  { key: 'CUSTOM_TTS_API_KEY', group: 'voz', type: 'password', secret: true, label: 'Chave da API', help: 'Entra onde estiver escrito {key} (nos cabeçalhos ou no endereço).', when: { TTS_PROVIDER: ['custom'] } },
  { key: 'CUSTOM_TTS_VOICE', group: 'voz', type: 'text', label: 'Voz', help: 'Entra onde estiver escrito {voice}.', when: { TTS_PROVIDER: ['custom'] } },
  { key: 'CUSTOM_TTS_HEADERS', group: 'voz', type: 'textarea', label: 'Cabeçalhos (um por linha)', help: 'Formato "Nome: valor". Ex.: Authorization: Bearer {key}', when: { TTS_PROVIDER: ['custom'] } },
  { key: 'CUSTOM_TTS_BODY', group: 'voz', type: 'textarea', label: 'Corpo do pedido', help: 'Normalmente um JSON. {text} vira a fala (aspas e acentos já tratados).', when: { TTS_PROVIDER: ['custom'], CUSTOM_TTS_METHOD: ['POST'] } },
  { key: 'CUSTOM_TTS_FORMAT', group: 'voz', type: 'select', label: 'O que a API devolve', options: [['auto', 'Descobrir sozinho'], ['audio', 'O áudio direto (WAV ou PCM)'], ['json', 'Um JSON com o áudio em base64']], when: { TTS_PROVIDER: ['custom'] } },
  { key: 'CUSTOM_TTS_JSON_PATH', group: 'voz', type: 'text', label: 'Campo do áudio no JSON', help: 'Ex.: audio, audioContent, data.audio, results[0].audio', when: { TTS_PROVIDER: ['custom'], CUSTOM_TTS_FORMAT: ['auto', 'json'] } },
  { key: 'CUSTOM_TTS_SAMPLE_RATE', group: 'voz', type: 'number', label: 'Taxa do áudio PCM (Hz)', min: 8000, max: 48000, help: 'Só para PCM cru (sem cabeçalho WAV). Normalmente 24000.', when: { TTS_PROVIDER: ['custom'] } },
  { key: 'VOICE_REFERENCE_WAV', group: 'voz', type: 'text', label: 'Áudio de referência da voz', help: 'WAV de 6 a 30 s com a voz a clonar.', when: { TTS_PROVIDER: ['xtts', 'chatterbox'] } },
  { key: 'VOICE_AUTOSTART', group: 'voz', type: 'bool', label: 'Iniciar o servidor de voz junto', when: { TTS_PROVIDER: ['xtts', 'chatterbox'] } },
  { key: 'XTTS_URL', group: 'voz', type: 'text', label: 'Endereço do XTTS', when: { TTS_PROVIDER: ['xtts'] } },
  { key: 'CHATTERBOX_URL', group: 'voz', type: 'text', label: 'Endereço do Chatterbox', when: { TTS_PROVIDER: ['chatterbox'] } },
  { key: 'COQUI_TOS_AGREED', group: 'voz', type: 'bool', label: 'Aceito a Coqui Public Model License (uso não comercial)', when: { TTS_PROVIDER: ['xtts'] } },
  { key: 'SPEECH_MAX_GAP_SECONDS', group: 'voz', type: 'number', label: 'Maior pausa entre frases (s)', min: 0, max: 999, help: '0 = sem pausas (começa mais tarde) | 6 = padrão | 999 = toca cada frase assim que sai. Com voz por API pode deixar 999.' },
];

const SCHEMA_KEYS = new Map(SCHEMA.map((f) => [f.key, f]));
const { cleanKey } = require('./apierror');
const LOWER = new Set(['AI_PROVIDER', 'TTS_PROVIDER', 'REPLY_LENGTH']);

// Converte e valida um valor vindo do painel. Devolve { ok, value } ou { ok:false, error }.
function coerce(field, raw) {
  if (field.type === 'bool') return { ok: true, value: raw === true || raw === 'true' || raw === '1' || raw === 1 };
  if (field.type === 'number') {
    const n = Number(raw);
    if (!Number.isFinite(n)) return { ok: false, error: `${field.label}: número inválido` };
    if (field.min !== undefined && n < field.min) return { ok: false, error: `${field.label}: mínimo ${field.min}` };
    if (field.max !== undefined && n > field.max) return { ok: false, error: `${field.label}: máximo ${field.max}` };
    return { ok: true, value: n };
  }
  let v = String(raw ?? '').trim();
  if (field.secret) {
    v = cleanKey(v); // colada com espacos, aspas, "Bearer " ou "CHAVE=": guarda so a chave
    if (/[^\x21-\x7e]/.test(v)) return { ok: false, error: `${field.label}: a chave tem caracteres estranhos; copie de novo só a chave` };
  }
  if (LOWER.has(field.key)) v = v.toLowerCase();
  if (field.type === 'select' && !field.options.some(([o]) => o === v)) return { ok: false, error: `${field.label}: opção inválida` };
  if (/_URL$/.test(field.key) && v && !/^https?:\/\//i.test(v)) return { ok: false, error: `${field.label}: precisa começar com http:// ou https://` };
  // colou o endereco completo do pedido (".../v1/chat/completions"): guarda so a base
  // (a API personalizada e o contrario: ali o endereco e o do pedido inteiro)
  if (/_URL$/.test(field.key) && field.key !== 'CUSTOM_TTS_URL') v = v.replace(/\/(chat\/completions|audio\/speech)\/?$/i, '').replace(/\/+$/, '');
  if (field.type === 'textarea' && v.length > 8000) return { ok: false, error: `${field.label}: texto grande demais` };
  return { ok: true, value: v };
}

function applyValue(cfg, key, value) {
  if (key === 'AI_TEMPERATURE') value = Math.min(1.2, value); // versoes antigas aceitavam ate 2
  cfg[key] = key === 'VOICE_REFERENCE_WAV' ? path.resolve(cfg.ROOT, value || 'assets/voice/default.wav') : value;
}

// Aplica um objeto { CHAVE: valor } no cfg, ignorando o que nao esta no schema. Usado ao carregar o arquivo.
function applySettings(cfg, saved) {
  for (const [key, raw] of Object.entries(saved || {})) {
    const field = SCHEMA_KEYS.get(key);
    if (!field) continue;
    const r = coerce(field, raw);
    if (r.ok) applyValue(cfg, key, r.value);
  }
}

// Atualiza pelo painel. `clear` lista chaves secretas a apagar. Devolve { changed, errors }.
function update(cfg, patch, clear = []) {
  const errors = [];
  const changed = [];
  const pending = {};
  for (const [key, raw] of Object.entries(patch || {})) {
    const field = SCHEMA_KEYS.get(key);
    if (!field) continue;
    if (field.secret && String(raw ?? '').trim() === '') continue; // vazio = manter a chave atual
    const r = coerce(field, raw);
    if (!r.ok) errors.push(r.error);
    else pending[key] = r.value;
  }
  for (const key of clear) if (SCHEMA_KEYS.get(key)?.secret) pending[key] = '';
  if (errors.length) return { changed, errors };

  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(cfg.SETTINGS_FILE, 'utf8'));
  } catch {
    /* primeiro salvamento */
  }
  for (const [key, value] of Object.entries(pending)) {
    const before = cfg[key];
    applyValue(cfg, key, value);
    if (cfg[key] !== before) {
      changed.push(key);
      saved[key] = value; // so grava o que mudou: o resto continua valendo pelo .env / padrao
    }
  }
  fs.mkdirSync(path.dirname(cfg.SETTINGS_FILE), { recursive: true });
  fs.writeFileSync(cfg.SETTINGS_FILE, JSON.stringify(saved, null, 2));
  return { changed, errors };
}

// O que o painel recebe: nunca devolve as chaves, so se existem.
function publicView(cfg) {
  const values = {};
  const secretsSet = {};
  for (const f of SCHEMA) {
    if (f.secret) secretsSet[f.key] = Boolean(cfg[f.key]);
    else values[f.key] = cfg[f.key];
  }
  return { schema: SCHEMA, values, secretsSet };
}

module.exports = { SCHEMA, AI_PROVIDERS, TTS_PROVIDERS, applySettings, update, publicView };
