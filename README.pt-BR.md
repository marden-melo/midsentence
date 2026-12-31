<img src="https://raw.githubusercontent.com/marden-melo/midsentence/main/assets/cover.webp" alt="Uma frase cortada: a receita caiu 4%, o relatório está pronto. O resto, não publique antes da reunião, está riscado. Embaixo, o relatório do midsentence." width="100%">

# midsentence

Ache as respostas de IA que terminaram no meio, e veja se o seu app Node.js usou como se estivessem completas.

[![CI](https://github.com/marden-melo/midsentence/actions/workflows/ci.yml/badge.svg)](https://github.com/marden-melo/midsentence/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/midsentence)](https://www.npmjs.com/package/midsentence)

[English](https://github.com/marden-melo/midsentence/blob/main/README.md)

Um modelo tem um limite de tokens. Quando chega nele, para, mesmo no meio de uma frase ou dos argumentos de uma ferramenta. A chamada termina com 200 do mesmo jeito, e o único sinal é um campo chamado `finish_reason` ou `stop_reason`. Se ninguém lê esse campo, meia resposta passa por inteira.

```sh
npx midsentence --cut 7 -- node examples/summary.js
```

[Este servidor pequeno](https://github.com/marden-melo/midsentence/blob/main/examples/summary.js) pede um resumo a [um modelo de mentira](https://github.com/marden-melo/midsentence/blob/main/examples/model.js). A resposta inteira é "Revenue fell 4%. The report is ready. Do not publish it before the board meets." (a receita caiu 4%, o relatório está pronto, não publique antes da reunião). Com o limite em 7 tokens:

```
200: Revenue fell 4%. The report is ready.

midsentence  Node.js 22.24.0, 1 AI answer

Used as if it were complete
  GET /summary  pretend-1 got to the limit of 7 tokens, after 37 characters
    the app answered 200 to its client, with no sign of it
    asked at examples/summary.js:9
```

A saída é real. O texto lê bem, veio com 200, e sumiu justamente o "não publique".

## Teste no seu app

```sh
npx midsentence -- npm run dev
```

Nada muda no seu código. Use o app, pare, e veja quais respostas não estavam completas e o que o app fez em seguida.

Chegar ao limite é raro no seu computador e comum com pessoas de verdade, então provoque:

```sh
npx midsentence --cut 30 -- npm run dev
```

O `--cut` baixa o limite de cada pergunta, então o modelo que você já usa para ali de verdade. É a resposta real da API, e custa menos que uma normal. O `--drop 5` encerra cada streaming depois de 5 pedaços, como quando a conexão cai no caminho.

## O que ele acha

| A resposta                      | Como ele sabe                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------- |
| chegou ao limite                | `length`, `max_tokens`, `max_output_tokens`, `MAX_TOKENS`...                     |
| terminou sem dizer que terminou | O streaming fechou e não disse por quê. Muitos apps tratam como fim normal       |
| foi recusada ou filtrada        | `content_filter`, `refusal`, `SAFETY`...                                         |
| está vazia                      | Terminou bem e não tem nada, como quando todos os tokens foram para o raciocínio |

E o que o app fez com ela, que é o que importa:

- **Usou como se estivesse completa (`Used as if it were complete`):** rodou uma ferramenta com metade dos argumentos, colocou o texto na pergunta para outro modelo, ou respondeu 200 sem nenhum sinal do problema.
- **Percebeu (`the app noticed`):** perguntou de novo, disse ao modelo que a ferramenta falhou, avisou quem pediu ou respondeu com erro.
- **Nada mostra o que o app fez:** como em um script que não atende ninguém.

## Acontece com os outros

- [Um app de chat salvou meia nota](https://github.com/lobehub/lobehub/issues/24584), que terminava em "Do NOT publish before the board me", e o modelo foi avisado de que estava salva.
- [Um kit de agentes gravou 16 das 40 linhas de um arquivo](https://github.com/NVIDIA/NeMo-Agent-Toolkit/issues/2550) e escreveu "Done."
- [Um agente rodou `write_file` com argumentos vazios](https://github.com/NousResearch/hermes-agent/issues/6638), sem erro nenhum.
- [Um app de computador aceita resumos cortados](https://github.com/janhq/jan/issues/9824) da conversa e segue a partir deles.

## Como corrigir

Olhe como a resposta terminou antes de usar:

```js
const { choices } = await openai.chat.completions.create({ model, messages })
const [{ message, finish_reason }] = choices

if (finish_reason === 'length') {
  // Pergunte de novo com um limite maior, peça para continuar ou diga que não está completa.
}
```

| API              | Onde                         | Completa quando é                         |
| ---------------- | ---------------------------- | ----------------------------------------- |
| OpenAI chat      | `choices[0].finish_reason`   | `stop` ou `tool_calls`                    |
| OpenAI responses | `status`                     | `completed`                               |
| Anthropic        | `stop_reason`                | `end_turn`, `tool_use` ou `stop_sequence` |
| Gemini           | `candidates[0].finishReason` | `STOP`                                    |
| Ollama           | `done_reason`                | `stop`                                    |
| Vercel AI SDK    | `finishReason`               | `stop` ou `tool-calls`                    |

- **Nunca rode uma ferramenta** se a resposta foi cortada e os argumentos não são um JSON válido. Trocar por `{}` faz ela rodar com os valores padrão.
- **No streaming,** se ele acabou e nada disso chegou, ele caiu. Não é um fim normal.

## Mantenha corrigido

Ele sai com 1 quando uma resposta foi usada como se estivesse completa, então pode rodar os seus testes no CI.

| Opção             |                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `--cut <tokens>`  | Baixa o limite de cada pergunta para este número de tokens                                                 |
| `--drop <pieces>` | Encerra cada streaming depois deste número de pedaços                                                      |
| `--allow <text>`  | O que pode ser cortado: parte de uma rota, arquivo, modelo ou ferramenta, como `POST /title`. Pode repetir |
| `--strict`        | Falha também quando nada mostra o que o app fez                                                            |
| `--json`          | Mostra o relatório em JSON. O que o seu comando escreve vai para o stderr                                  |

| Código de saída | Significado                                             |
| --------------- | ------------------------------------------------------- |
| `0`             | Todas as respostas estavam completas, ou o app percebeu |
| `1`             | Uma resposta foi usada como se estivesse completa       |
| `2`             | Não houve resposta, ou o midsentence não pôde ver tudo  |

Se o seu comando falhar, o código de saída dele é mantido.

## Testado com

Os SDKs da OpenAI (chat e responses), da Anthropic e o Vercel AI, o axios, e o `fetch` com os formatos do Gemini e do Ollama, contra um servidor que fala como cada um. Também com Next.js 16.5 (`next dev` and `next start`) e Node.js 22.19 a 26.

Serviços que copiam os endereços dessas APIs, como Azure OpenAI, OpenRouter, Groq e vLLM, são reconhecidos pelo endereço. Não testei cada um.

## Limites

- **"Sem nenhum sinal" depende de palavras.** Ele procura `finish_reason`, "truncated", "incompleto", "tente novamente" e outras no que o app respondeu, em inglês e português. Se o seu app diz de outro jeito, use `--allow`.
- **Ele não julga o texto.** Uma resposta inteira também pode estar errada.
- **`--cut` e `--drop` só funcionam com `fetch`,** que os SDKs acima usam. Com axios e `node:http` ele só observa. Ele avisa quando não pôde mudar uma pergunta.
- **Com `--cut`, um modelo que raciocina pode gastar todos os tokens pensando,** e algumas APIs recusam um limite menor que o do raciocínio.
- **Ele não vê** WebSockets, as APIs de tempo real, o AWS Bedrock, nem um modelo que roda dentro do seu processo.
- **Um processo não é visto** se um script troca o `NODE_OPTIONS` ou se ele começa com um ambiente sem essa variável. O relatório lista esses em `Not watched`.

Ele guarda nomes de modelos e ferramentas, lugares do seu código, rotas sem ids e contagens. O que as pessoas e os modelos dizem nunca é escrito, e nada é enviado a lugar nenhum. Não tem dependências, e é para desenvolvimento e testes.

Precisa do Node.js 22.19, 24 ou mais novo.

## Como contribuir

O [CONTRIBUTING.md](https://github.com/marden-melo/midsentence/blob/main/CONTRIBUTING.md) mostra onde está cada coisa. Se o midsentence acusar um app que tinha percebido, abra uma issue: esse é o erro que mais importa aqui.

## Apoie

O midsentence é grátis e vai continuar sendo. Se ele ajudou você, dá para [apoiar pelo Mercado Pago](https://link.mercadopago.com.br/hangup) no Brasil, ou [pelo GitHub Sponsors](https://github.com/sponsors/marden-melo) de qualquer país.

## Licença

[MIT](https://github.com/marden-melo/midsentence/blob/main/LICENSE)
