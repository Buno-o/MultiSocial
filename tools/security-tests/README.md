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
