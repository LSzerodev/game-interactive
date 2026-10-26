# Usando IA e voz por API (sem Ollama)

Você escolhe **quem escreve as respostas** e **quem fala** separadamente, tudo pelo painel (`http://127.0.0.1:9393`).
Misture à vontade: por exemplo, Gemini para o texto e ElevenLabs para a voz.

> As chaves ficam **só no seu computador**, em `server/private/settings.json` (fora do Git). O painel nunca mostra a chave de volta: depois de salvar aparece só "salva", e você pode substituir ou remover.
> **Nunca** poste sua chave em prints, vídeos ou no GitHub. APIs são cobradas por uso (exceto planos grátis): confira os preços e coloque um limite de gastos na conta do provedor.

## IA (aba **IA** do painel)

| Provedor | Custo | Como conseguir a chave | Modelo sugerido |
|---|---|---|---|
| **Ollama** (local) | grátis, usa seu PC | instale em [ollama.com](https://ollama.com) e rode `ollama pull gemma4:e4b` (ou outro modelo) | `gemma4:e4b`, `llama3.2`, `qwen2.5` |
| **Google Gemini** | tem plano grátis (com limites) | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | `gemini-2.5-flash` ou `gemini-2.5-flash-lite` (mais rápido, limite grátis maior) |
| **OpenAI** | pago por uso (**precisa de créditos na API**) | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | `gpt-4o-mini` ou `gpt-4.1-mini` |
| **Compatível com OpenAI** (Groq, OpenRouter, DeepSeek, LM Studio...) | varia | a do serviço escolhido | o que o serviço oferecer |

**Passo a passo (exemplo Gemini):**
1. Aba **IA** → *Quem escreve as respostas* = **Google Gemini**.
2. Cole a chave em *Chave do Gemini*.
3. Clique **Salvar e testar**. Deve aparecer uma frase respondida pelo modelo. Se aparecer erro, a mensagem diz o motivo (chave inválida, sem créditos, modelo inexistente...).

**API compatível com a OpenAI:** escolha *OpenAI / compatível*, troque o *Endereço da API* (ex.: `https://api.groq.com/openai/v1`, `https://openrouter.ai/api/v1`, `http://127.0.0.1:1234/v1` para o LM Studio), cole a chave e o nome do modelo.

Outras opções da aba: *Criatividade* (0 a 1.2, padrão 0.7; acima de 1 a IA começa a falar coisas sem sentido) e *Tamanho da resposta* (curta é mais rápida e barata).

> ⚠️ **OpenAI: a assinatura do ChatGPT (Plus) NÃO serve para a API.** A API é cobrada à parte: sem saldo em [platform.openai.com/settings/organization/billing](https://platform.openai.com/settings/organization/billing) toda resposta dá erro e o personagem só fala frases prontas ("Fulano, valeu pelo comentário!"). O painel mostra **ERRO: ... SEM CRÉDITOS** no status da IA quando é isso.

**Modelos que "pensam" antes de responder** (gpt-5, o3, o4-mini, Gemini 2.5 Pro, Gemini 3) demoram mais. O servidor já pede o mínimo de raciocínio para eles, mas para live o mais rápido continua sendo `gpt-4o-mini` / `gemini-2.5-flash-lite`.

### Quando a IA não funciona

O status da IA (aba **Painel**) só fica verde depois que a API **responde de verdade**. Se der erro, o status e a aba **IA** mostram o motivo em português:

| Mensagem | O que fazer |
|---|---|
| **SEM CRÉDITOS de API** (OpenAI 429) | adicione saldo no billing da OpenAI e espere uns minutos |
| **chave inválida** (401) | copie a chave inteira de novo (OpenAI começa com `sk-`, Gemini com `AIza`) |
| **esse modelo não existe** (404) | confira o nome do modelo; teste com `gpt-4o-mini` / `gemini-2.5-flash` |
| **limite do plano grátis do Gemini** (429) | espere, troque para `gemini-2.5-flash-lite` ou ative o faturamento |
| **verificação da organização** (OpenAI 403) | verifique a organização na OpenAI ou use `gpt-4o-mini` |

Enquanto a IA estiver com erro, o personagem responde com frases prontas neutras (a live não fica muda).

## Voz (aba **Voz** do painel)

| Voz | Custo | Chave / config | Observação |
|---|---|---|---|
| **Windows (SAPI)** | grátis | nada | funciona offline, não clona |
| **OpenAI** | pago por uso | a chave da aba IA, ou uma própria só para a voz | modelos `gpt-4o-mini-tts`, `tts-1`, `tts-1-hd`; vozes `nova`, `alloy`, `coral`... Funciona mesmo se o texto vier do Groq/OpenRouter/Gemini |
| **Gemini** | plano grátis com limite **bem baixo** por dia | a mesma chave do Gemini | vozes `Kore`, `Puck`, `Charon`, `Zephyr`... |
| **ElevenLabs** | plano grátis limitado, depois pago | chave em *Developers → API Keys* (com a permissão **Text to Speech** liberada) + o **ID** ou o **nome** da voz | dá para usar uma **voz clonada sua**. Modelo padrão `eleven_flash_v2_5` (o mais rápido) |
| **Cartesia** | pago por uso (tem teste grátis) | chave em [play.cartesia.ai/keys](https://play.cartesia.ai/keys) (começa com `sk_car_`) | **a mais rápida para começar a falar**; muitas vozes em português e clonagem. Voz vazia = escolhe uma em português sozinha |
| **Fish Audio** | pago por uso | chave em [fish.audio/app/api-keys](https://fish.audio/app/api-keys) | milhares de vozes da comunidade: **cole o link de qualquer voz do site** (`fish.audio/m/...`). Modelo `s2.1-pro` (ou `s2.1-pro-free`) |
| **Outra API** | depende | o que a API pedir | qualquer API de voz por HTTP: veja abaixo |
| **XTTS / Chatterbox** | grátis, local | [VOZ-LOCAL.md](VOZ-LOCAL.md) | clonam sua voz, mas são lentos sem placa NVIDIA |

**Escolher a voz:** ao lado do campo *Voz* tem o botão **Ver vozes**. Ele lista as vozes do provedor (as suas e as em português) e um clique escolhe. O campo também aceita o **nome** da voz ou o **link** da página dela.

Clique **Salvar e testar** e o navegador toca a *Frase do teste* (dá para escrever a que quiser).

### Outra API (personalizada)

Para usar um serviço de voz que não está na lista (Azure, Google Cloud, um servidor seu...), escolha **Outra API (personalizada)**. Comece por um **modelo pronto** (Compatível com OpenAI, Azure Speech, Google Cloud TTS, JSON com base64) e troque o que estiver em MAIÚSCULAS.

| Campo | O que é |
|---|---|
| Endereço (URL) | o endereço do pedido de voz |
| Método | `POST` (manda o corpo) ou `GET` (tudo no endereço) |
| Chave da API / Voz | entram onde estiver escrito `{key}` / `{voice}` |
| Cabeçalhos | um por linha, `Nome: valor` (ex.: `Authorization: Bearer {key}`) |
| Corpo | normalmente um JSON; `{text}` vira a fala (aspas e acentos já tratados; em XML/SSML também) |
| O que a API devolve | o áudio direto (WAV ou PCM) ou um JSON com o áudio em base64 (diga em qual campo, ex.: `audioContent`) |

Exemplo de corpo:

```json
{
  "text": "{text}",
  "voice": "{voice}",
  "format": "wav"
}
```

> O jogo toca **WAV ou PCM**. Se a API só devolver MP3, peça `wav`/`pcm` no corpo (quase todas têm essa opção); o painel avisa quando vier MP3.

**Dica de velocidade:** com voz por API o áudio sai quase na hora. Na aba Voz, coloque *Maior pausa entre frases* em `999` para tocar cada frase assim que ficar pronta.

**Se a API falhar** durante a live (sem créditos, internet caiu), aquela fala sai com a voz do Windows. O status da voz no painel fica vermelho com o motivo, e a aba **Voz** diz o que fazer. Erros comuns da ElevenLabs:

- *sem a permissão "Text to Speech"*: ao criar a chave, a ElevenLabs deixa escolher permissões; edite a chave e libere **Text to Speech** (e **Voices: Read**, para achar a voz pelo nome).
- *essa voz exige plano pago*: no plano grátis a API não usa vozes da biblioteca da comunidade. Use uma voz padrão ou uma clonada sua.
- *atividade incomum*: a ElevenLabs bloqueia o plano grátis com VPN/proxy.

Se a aba **Voz** disser que *a chave salva parece ser de outro serviço*, você colou a chave no campo errado (ex.: a da Cartesia no campo da OpenAI). Cada provedor tem o seu campo de chave.

## Prompt do personagem e presentes

Aba **Personagem**: edite a personalidade (o prompt) e o mapa de presentes → reações sem mexer em arquivos. Use **Restaurar padrão** para voltar ao original.

## Trocar tudo sem painel

Prefere arquivos? Copie `server/.env.example` para `server/.env` e edite. O que for salvo pelo painel (`server/private/settings.json`) vale mais do que o `.env`.
