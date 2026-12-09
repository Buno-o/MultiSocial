## Novidades da v1.10.0 — dados criptografados e começar do zero

- **Cofre (opcional)**: em Configurações → Bloqueio por PIN → Cofre. Com o app fechado, os logins e dados de todas as redes ficam criptografados com o seu PIN (AES-256). Sem o PIN, os arquivos são ilegíveis, mesmo copiados para outro PC.
- **Configurações e log criptografados**: o arquivo de configurações (config.dat) e o log ficam protegidos pela criptografia do Windows; copiados para outro PC ou outra conta, são ilegíveis. "Salvar log" gera uma cópia legível nos downloads para relatar bugs.
- **Lixeira na tela de bloqueio**: "Sair de todas as contas" sem precisar do PIN, para quem esqueceu o PIN ou para outra pessoa começar do zero. Apaga tudo e o app volta como recém-instalado.
- **"Limpar tudo" completo**: agora apaga também configurações, PIN, cofre e os arquivos internos do navegador embutido (histórico técnico, caches, relatórios de travamento).
- **Remover o MultiSocial deste PC**: nova opção em Avançado que apaga o app, os dados, os atalhos e o ícone fixado.
- Electron 45.7.0 (correções de segurança do Chromium).

## Novidades da v1.9.2 — corretor ortográfico em português

- O corretor ortográfico agora é **português do Brasil** em todas as redes (antes podia ficar só em inglês quando o Windows não conseguia baixar o dicionário).
- O dicionário pt-BR já vem dentro do app: funciona na primeira abertura, sem precisar baixar nada.
- Nova opção em Configurações → Corretor ortográfico: Português (Brasil), Português + Inglês ou Desligado.

## Novidades da v1.9.1 — segunda bateria de segurança

Uma segunda rodada com 21 ataques novos encontrou 6 falhas (todas de gravidade baixa a média, nenhuma rouba dados). Todas corrigidas:

- **Avalanche de pop-ups, abas, guias e downloads**: um site podia abrir dezenas de janelas, abas no app, guias no seu navegador ou baixar vários arquivos de uma vez. Agora há limites (5 abas/guias a cada 5 s, 3 pop-ups a cada 10 s, 6 downloads automáticos a cada 20 s) e o app avisa quando bloqueia.
- **Avalanche de alertas**: sites não conseguem mais travar a aba com `alert()`/`confirm()`/`prompt()` em sequência (máximo 3 a cada 10 s).
- **Tela de bloqueio**: não dá mais para chegar nos botões escondidos atrás do PIN usando a tecla Tab.
- **Fechar aba**: sites não conseguem impedir que a aba feche com o aviso "Sair do site?".
- **Menu do botão direito**: salvar imagem/vídeo e abrir link só aceitam endereços normais (http/https), nunca `file:` ou `javascript:`.
- **Modo depuração**: o executável se recusa a abrir com opções de depuração remota (`--remote-debugging-port`, `--inspect`), que deixariam outro programa controlar suas sessões logadas.

## Novidades da v1.9.0 — auditoria de segurança

Corrigidas as falhas encontradas em uma auditoria com 19 ataques de teste (todos bloqueados agora):

- **Crítica — sites abrindo programas do Windows**: um site podia mandar o Windows abrir `file://…exe`, `ms-msdt:`, `search-ms:`, `vbscript:` e outros protocolos usados em ataques reais. Agora só links http(s) vão para o navegador; apps conhecidos (e-mail, telefone, Zoom, Teams, Spotify…) só abrem depois de você confirmar; o resto é bloqueado.
- **Alta — janela do app sequestrada**: arrastar um link/arquivo para a janela podia trocar a interface por outra página, que ganhava acesso às configurações. A interface agora nunca navega, e só aceita mensagens da própria interface.
- **Média — bloqueio por PIN**: janelas pop-up de sites não aparecem mais por cima com o app bloqueado. Nova opção "Esconder notificações com o app bloqueado". O PIN agora usa uma proteção bem mais lenta de adivinhar (scrypt reforçado).
- **Média — downloads**: a pasta de downloads só muda pela janela de escolher pasta; arquivos baixados recebem a marca "baixado da internet" (o Windows/SmartScreen avisa antes de executar); abrir um .exe/.bat/.ps1 etc. pede confirmação.
- **Atualizações**: o arquivo baixado é conferido com o SHA-256 informado pelo GitHub antes de instalar.
- **Baixas**: limite contra sites que fingem cliques em notificação para roubar o foco; limpeza de pastas só dentro da pasta de sessões do app.
- Electron atualizado para 45.5.0 (correções de segurança do Chromium).
