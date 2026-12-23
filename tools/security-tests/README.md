# Testes de segurança do MultiSocial

Bateria de ataques usada na auditoria de segurança (v1.9.0). Cada teste imprime `[SEGURO]` ou `[VULNERÁVEL]`.

| Teste | Ataque |
|---|---|
| A01 | config.json adulterado tenta apagar uma pasta fora do app (`pendingWipe` com `..\`) |
| A02 | site tenta acessar a API interna do app (`window.ms`, `require`, `process`) |
| A03 | site abre protocolos perigosos (`ms-msdt:`, `search-ms:`, `file://…exe`, `ms-settings:`, `vbscript:`) |
| A04 | link para `search-ms:` |
| A05 | site falsifica cliques em notificação para roubar o foco |
| A06 | janela principal navegada para página externa (ex.: link arrastado) |
| A07 | pop-up de site aparecendo com o app bloqueado |
| A08 | abrir configurações com o app bloqueado |
| A09–A11 | site personalizado com URL `javascript:`, cor com CSS injetado e nome com HTML |
| A12 | trocar a pasta de downloads sem passar pela janela de escolha |
| A13 | download com `..\` no nome (path traversal) |
| A15 | `mailto:` deve pedir confirmação |
| A16 | interface pedindo um canal interno não permitido |

Rodar (Linux com xvfb, a partir da pasta do projeto): adicionar temporariamente ao fim de `src/main.js`

```js
if (process.env.MS_SELFTEST) global.__ms = { win: () => win, openService, tabs: () => tabs, setPin, lockApp, unlockApp, store };
```

e executar com um config que tenha o site `custom-evil` apontando para `evil-tab.html` e `pendingWipe: ["../../../tmp/sec/vitima"]`:

```
MS_SELFTEST=1 xvfb-run -a node_modules/electron/dist/electron --no-sandbox --user-data-dir=/tmp/mstest --require tools/security-tests/attack.js .
```

## Segunda bateria (v1.9.1)

`attack2.js` + `evil2.html` (site com iframe, `onbeforeunload` e avalanches). Usa um config com `custom-evil` apontando para `evil2.html` e o gancho de teste com mais funções:

```js
if (process.env.MS_SELFTEST) global.__ms = { win: () => win, openService, tabs: () => tabs, setPin, lockApp, unlockApp, store, closeTab, activateTab, installUpdate, openSettingsTab };
```

| Teste | Ataque |
|---|---|
| B01–B03 | pop-ups e iframes para `search-ms:`, `file://` e `data:text/html` |
| B05/B06 | câmera e área de transferência sem permissão |
| B09 | 1.800 mensagens IPC malformadas (crash, prototype pollution, config corrompida) |
| B23 | atualização vinda de servidor falso ou com SHA-256 diferente |
| B25 | cookie de uma rede visível em outra |
| B27 | navegar com Tab até controles atrás da tela de bloqueio |
| B30 | `onbeforeunload` impedindo fechar a aba |
| B31 | avalanche de `alert()`/`confirm()`/`prompt()` |
| B32–B35 | avalanche de pop-ups, abas, guias no navegador e downloads automáticos |

Testes do executável empacotado (`npx electron-builder --linux dir`): `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS=--require`, `--inspect`, `--remote-debugging-port` e `--require` — todos recusados.

## Cofre e dados criptografados (v1.10.0)

`cofre-test.js` (roda só com Node): conteúdo do cofre ilegível (C10), cofre adulterado recusado (C11), chave errada recusada (C12) e abertura com a chave certa devolvendo os arquivos idênticos (C13). Também testados com o app: config.dat e log ilegíveis sem a conta do Windows, rede não abre com o cofre fechado, PIN errado não abre o cofre, troca de PIN, reabrir o app enquanto o cofre ainda está sendo selado, auxiliar do cofre recusando chave que não confere e opções de depuração.

## PIN obrigatório, backup e bloqueador (v1.11.0)

- `pin-test.js`: primeira abertura exige criar PIN; PIN não pode ser removido; Configurações, mudanças de configuração (exceto arrastar ícones do início), sair da conta e excluir site pedem o PIN, conferido no processo principal.
- `backup-test.js` (fases A, B1, B2 com `PHASE=`): backup sem PIN liberado é recusado, senha curta recusada, arquivo sem nenhum dado legível, senha errada recusada, restauração devolve cookies (inclusive httpOnly), dados dos sites e configurações, mantendo o PIN do PC.
- Bloqueador: anúncio (doubleclick) bloqueado, Awin e Lomadee liberados, anúncio escondido por filtro cosmético, também no executável empacotado.

## Varredura completa (v1.13.1)

Cada teste reproduz uma falha encontrada na leitura do código (falham na v1.13.0, passam na v1.13.1).

- `varredura-dados.js` (só Node, `node tools/security-tests/varredura-dados.js src`): cofre e configurações com arquivo em uso, queda de energia e disco cheio.
- `varredura-app.js` (T1–T31, com `--require`): bloqueio, disfarce, abas, downloads, atualização, menus. `ONLY=T10,T11` roda só alguns.
- `varredura-chamada.js`: chamada de vídeo ao trocar de aba, minimizar e na suspensão.

Os dois últimos usam este gancho no fim de uma **cópia** do `src/main.js` (nunca no original, porque dá acesso a tudo):

```js
if (process.env.MS_SELFTEST) global.__x = (code) => eval(code);
```

## v1.13.2

- `bloqueador-test.js` (Electron): a regra das listas do uBlock de 22/12/2026 que impedia as redes de abrir, e as conferências que barram regras parecidas.
- `cofre-estado-test.js` (só Node): qual lado vale quando existem a pasta aberta e o arquivo trancado.
- `../win-test/`: o desligamento num Windows de verdade. Abre o app numa segunda conta (área de trabalho remota para a própria máquina), sai da conta com o app aberto e confere se tudo foi trancado. Roda só ao enviar para o ramo `teste-windows`; não publica nada.
  - Descoberto ali: durante o desligamento o Windows não deixa abrir programas novos (por isso o guardião já fica aberto) e espera por quem responder primeiro (por isso o app só responde depois do guardião).
