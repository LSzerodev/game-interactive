// Erros das APIs (OpenAI, Gemini, ElevenLabs e compativeis) em portugues, com o que fazer.
// A chave nunca aparece nas mensagens. O erro guarda status/code/param para quem chamou
// decidir se da para tentar de novo de outro jeito (ex.: modelo que nao aceita "temperature").
const oneLine = (s, n = 220) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

async function readError(res) {
  let body = '';
  try {
    body = await res.text();
  } catch {
    /* sem corpo */
  }
  let j = null;
  try {
    j = JSON.parse(body);
    if (Array.isArray(j)) j = j[0]; // o Gemini as vezes manda [ { error } ]
  } catch {
    /* nao e JSON */
  }
  const err = (j && (j.error || j.detail)) || {};
  const message = typeof err === 'string' ? err : err.message || (j && j.message) || body;
  const code = typeof err === 'object' ? String(err.code || err.status || err.type || '') : '';
  const param = typeof err === 'object' ? String(err.param || '') : '';
  return { message: oneLine(typeof message === 'string' ? message : JSON.stringify(message)), code, param };
}

// O que dizer para cada erro comum (status HTTP + codigo devolvido pela API).
function hintFor(service, status, code, message) {
  const m = `${code} ${message}`.toLowerCase();
  if (service === 'openai') {
    if (/insufficient_quota|exceeded your current quota|billing/.test(m))
      return 'sua conta da OpenAI está SEM CRÉDITOS de API. A assinatura do ChatGPT (Plus) não vale para a API: adicione saldo em platform.openai.com/settings/organization/billing e espere alguns minutos';
    if (status === 401) return 'chave inválida: copie a chave inteira de novo em platform.openai.com/api-keys (ela começa com sk-) e confira se não foi apagada';
    if (status === 404 || /model_not_found|does not exist|do not have access/.test(m)) return 'esse modelo não existe ou a sua conta não tem acesso a ele: teste com gpt-4o-mini';
    if (status === 403 && /verif/.test(m)) return 'a OpenAI pede a verificação da organização para esse modelo (platform.openai.com/settings/organization/general) ou use gpt-4o-mini';
    if (status === 403) return 'a chave não tem permissão para isso (em platform.openai.com/api-keys, deixe a permissão da chave como "All")';
  }
  if (service === 'gemini') {
    if (/api_key_invalid|api key not valid|api key expired/.test(m)) return 'chave do Gemini inválida: gere outra em aistudio.google.com/apikey e cole a chave inteira';
    if (status === 429 || /resource_exhausted|quota/.test(m))
      return 'limite do plano grátis do Gemini atingido (pedidos por minuto ou por dia). Espere um pouco, ou use o modelo gemini-2.5-flash-lite (limite maior), ou ative o faturamento no Google AI Studio';
    if (status === 404 || /not found|not supported for/.test(m)) return 'esse modelo não existe (ou não faz isso): use gemini-2.5-flash para texto e gemini-2.5-flash-preview-tts para voz';
    if (status === 403 || /permission_denied|location is not supported/.test(m)) return 'a chave não tem permissão (ou a API não está liberada no seu país/projeto)';
  }
  if (service === 'elevenlabs') {
    if (/missing_permissions/.test(m)) return 'a chave da ElevenLabs foi criada sem a permissão "Text to Speech": em elevenlabs.io > Developers > API Keys, edite a chave e libere Text to Speech (e Voices: Read)';
    if (/quota_exceeded|credits/.test(m)) return 'os créditos da ElevenLabs acabaram este mês';
    if (/paid_plan_required|payment_required|free_users_not_allowed|library voice/.test(m) || status === 402)
      return 'essa voz exige plano pago da ElevenLabs (o plano grátis não usa vozes da biblioteca pela API). Use uma voz padrão ou uma clonada sua';
    if (/voice_not_found|voice_id/.test(m) || status === 404) return 'não achei essa voz: copie o "Voice ID" na página da voz (elevenlabs.io > Voices > ... > Copy voice ID)';
    if (/detected_unusual_activity|unusual activity/.test(m)) return 'a ElevenLabs bloqueou o plano grátis por "atividade incomum" (VPN/proxy ou várias contas). Desligue a VPN ou use um plano pago';
    if (status === 401) return 'chave inválida: copie a chave inteira de novo em elevenlabs.io > Developers > API Keys';
  }
  if (service === 'cartesia') {
    if (status === 401 || status === 403) return 'chave da Cartesia inválida: gere outra em play.cartesia.ai/keys (começa com sk_car_)';
    if (status === 402 || /credit|quota|insufficient|limit exceeded/.test(m)) return 'os créditos da Cartesia acabaram (veja o plano em play.cartesia.ai)';
    if (status === 404 || /voice.*not found|not found.*voice/.test(m)) return 'voz não encontrada: escolha uma em "Ver vozes" ou copie o ID em play.cartesia.ai/voices';
    if (/model/.test(m)) return 'modelo da Cartesia inválido: use sonic-3.6 ou sonic-latest';
    if (/version/.test(m)) return 'a Cartesia mudou a versão da API: atualize o Live 3D ou defina CARTESIA_VERSION no .env';
  }
  if (service === 'fish') {
    if (status === 401 || status === 403) return 'chave da Fish Audio inválida: gere outra em fish.audio/app/api-keys';
    if (status === 402 || /balance|credit|insufficient|payment/.test(m)) return 'sem saldo de API na Fish Audio: adicione créditos em fish.audio/app/billing ou use o modelo s2.1-pro-free';
    if (status === 404 || /reference|model not found/.test(m)) return 'voz não encontrada: escolha uma em "Ver vozes" ou cole o link da voz (fish.audio/m/...)';
  }
  if (service === 'custom') {
    if (status === 401 || status === 403) return 'a API recusou a chave: confira a chave e se os cabeçalhos usam {key} do jeito que a API pede';
    if (status === 404) return 'endereço não encontrado: confira a URL da API';
    if (status === 400 || status === 422) return 'a API não entendeu o pedido: confira o corpo (nomes dos campos) na documentação dela';
  }
  if (status === 401 || status === 403) return 'chave inválida ou sem permissão';
  if (status === 402) return 'sem créditos ou o plano não permite isso';
  if (status === 429) return 'limite de uso atingido ou sem créditos; espere um pouco';
  if (status >= 500) return 'a API está com problema ou sobrecarregada agora; tente de novo em instantes';
  return '';
}

// Le a resposta com erro e devolve um Error pronto para mostrar no painel/log.
async function apiError(name, service, res) {
  const { message, code, param } = await readError(res);
  const hint = hintFor(service, res.status, code, message);
  const e = new Error(`${name} HTTP ${res.status}${hint ? `: ${hint}` : ''}${message ? ` (resposta: ${oneLine(message, 160)})` : ''}`);
  Object.assign(e, { status: res.status, code, param, apiMessage: message, hint });
  return e;
}

// Pode valer a pena tentar de novo do mesmo jeito? (rede caiu, API sobrecarregada)
const isTransient = (e) => !e.status ? e.name !== 'TimeoutError' && e.name !== 'AbortError' : e.status >= 500 || e.status === 408;

// Limpa o que costuma vir junto quando se cola uma chave: espacos, aspas, "Bearer ", "CHAVE=".
function cleanKey(raw) {
  let v = String(raw ?? '').trim();
  for (let i = 0; i < 3; i++) {
    v = v
      .replace(/^[A-Z0-9_]+\s*=\s*/, '')
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/^bearer\s+/i, '')
      .trim();
  }
  return v.replace(/\s+/g, '');
}

module.exports = { apiError, isTransient, cleanKey, hintFor };
