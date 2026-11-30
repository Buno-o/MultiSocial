## Novidades da v1.9.0 — auditoria de segurança

Corrigidas as falhas encontradas em uma auditoria com 19 ataques de teste (todos bloqueados agora):

- **Crítica — sites abrindo programas do Windows**: um site podia mandar o Windows abrir `file://…exe`, `ms-msdt:`, `search-ms:`, `vbscript:` e outros protocolos usados em ataques reais. Agora só links http(s) vão para o navegador; apps conhecidos (e-mail, telefone, Zoom, Teams, Spotify…) só abrem depois de você confirmar; o resto é bloqueado.
- **Alta — janela do app sequestrada**: arrastar um link/arquivo para a janela podia trocar a interface por outra página, que ganhava acesso às configurações. A interface agora nunca navega, e só aceita mensagens da própria interface.
- **Média — bloqueio por PIN**: janelas pop-up de sites não aparecem mais por cima com o app bloqueado. Nova opção "Esconder notificações com o app bloqueado". O PIN agora usa uma proteção bem mais lenta de adivinhar (scrypt reforçado).
- **Média — downloads**: a pasta de downloads só muda pela janela de escolher pasta; arquivos baixados recebem a marca "baixado da internet" (o Windows/SmartScreen avisa antes de executar); abrir um .exe/.bat/.ps1 etc. pede confirmação.
- **Atualizações**: o arquivo baixado é conferido com o SHA-256 informado pelo GitHub antes de instalar.
- **Baixas**: limite contra sites que fingem cliques em notificação para roubar o foco; limpeza de pastas só dentro da pasta de sessões do app.
- Electron atualizado para 45.5.0 (correções de segurança do Chromium).
