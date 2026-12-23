## Novidades da v1.13.2 — redes que não carregavam e cofre no desligamento

**Bloqueador de anúncios**
- **Corrigido: WhatsApp, Instagram, Facebook, Gmail e outras redes ficavam presas na tela inicial com o bloqueador ligado.** Uma regra nova das listas do uBlock, de 22/12, era lida errado e bloqueava arquivos dos próprios sites. Seus logins não foram afetados.
- Para não acontecer de novo, toda lista nova passa por testes antes de ser usada: não pode bloquear os arquivos essenciais das redes, nem o que já carregava bem nos sites que você usa, nem esconder a página inteira. Lista com defeito fica de fora, e as outras continuam valendo.
- As peças que montam as redes principais agora passam sempre, mesmo que uma regra diga o contrário.

**Cofre (criptografia dos dados das redes)**
- **Os dados agora são trancados também quando o Windows desliga, reinicia ou sai da conta com o app aberto.** Antes, nesses casos, eles ficavam destrancados no disco. O Windows espera alguns segundos até terminar.
- Também tranca se o app travar ou for encerrado à força. Se faltar luz, tranca na próxima abertura, mesmo antes do PIN.
- Corrigida uma falha rara em que uma sobra de cache fazia o app descartar o login guardado no cofre.
- Com o cofre ligado, um processo pequeno fica aberto junto (cerca de 75 MB de memória).

## Novidades da v1.13.1 — visual preto e ícone na barra de tarefas

- **Ícone da barra de tarefas**: o Windows continuava mostrando o ícone antigo, mesmo desafixando e fixando de novo, porque guarda o desenho em cache. Agora o app usa um arquivo de ícone próprio para cada desenho e corrige sozinho os atalhos e o ícone fixado.
- **Visual novo, bem preto**, com destaques no verde neon do ícone (abas, botões, tela de bloqueio, configurações e barra de mídia). O tema claro continua, com o verde combinando.
- **Chave claro/escuro** na barra de cima, ao lado da engrenagem: um clique troca o tema, sem pedir o PIN.
- A caixa de pesquisa da tela inicial não fica mais espremida quando há muitos sites.

**Varredura completa do código** — falhas encontradas e corrigidas:

*Seus dados*
- Cofre: queda de energia, arquivo em uso ou disco cheio na hora de abrir ou fechar não apagam mais os logins.
- Configurações: agora há uma cópia de segurança (também criptografada). Se faltar luz bem na hora de gravar, o app se recupera sozinho em vez de voltar zerado.
- Dois downloads com o mesmo nome ao mesmo tempo: um apagava o outro. Agora ficam os dois.
- Excluir um site personalizado apaga também o login e os dados dele do disco.
- Fechar o app com um download em andamento avisa antes.

*Chamadas, envios e rascunhos*
- Trocar de aba, minimizar ou deixar o app em segundo plano não interrompe mais chamada de vídeo, envio de arquivo nem resposta de IA sendo escrita.
- Aba com texto digitado e não enviado não é mais suspensa.

*Bloqueio e modo disfarce*
- Bloquear ou disfarçar também fecha o vídeo flutuante (PiP) e as ferramentas de desenvolvedor, e pausa os vídeos das redes sem "2º plano".
- No disfarce, janelas soltas ficam mudas, janelas novas ficam escondidas, avisos de download não aparecem e o título continua o da planilha.
- Janelas soltas não somem mais quando se usa o disfarce com o app bloqueado.
- O aviso de atualização espera você usar o app, em vez de trazer a janela para a frente.
- PIN errado ao ligar ou desligar o cofre também conta no limite de tentativas.

*Uso do dia a dia*
- Com o PIN das Configurações vencido, os botões pediam o PIN e depois não faziam nada. Agora concluem sozinhos.
- Janela salva num monitor que não existe mais volta para a tela.
- Trocar de aba ou recriar a página em tela cheia não cobre mais a barra de abas.
- Aba silenciada continua muda depois de suspensa; abrir o menu de uma aba suspensa não a carrega; "Fechar outras abas" não carrega as que vai fechar.
- Logos e listas do bloqueador que falharam sem internet tentam de novo sozinhas.
- Página sem conexão guarda o endereço certo para tentar de novo.
- Link de outra rede aberto "em nova aba" usa o login daquela rede; PDFs e arquivos gerados pelos sites abrem em janela; link de e-mail tem menu próprio.
- Ctrl+Tab pula as Configurações quando o PIN venceu; "Fixar no dock" aceita 7 itens; zoom sempre salvo por rede; Ctrl+Shift+N move a aba, igual ao menu.
- Se a interface travar, ela recarrega sozinha.

## Novidades da v1.13.0 — ícone novo e notificações sem texto

- **Esconder o texto das notificações** (Configurações → Notificações): ligado, mostra só quem enviou e "Nova notificação"; desligado, mostra o texto da mensagem. Vale na hora para todas as redes. Vem desligado.
- Ícone novo: escudo neon com balão de conversa (privacidade + mensagens). Se o Windows ainda mostrar o ícone antigo na barra de tarefas, desafixe e fixe o app de novo.

## Novidades da v1.12.0 — novos sites, modo disfarce e proteção do PIN

- **Novos sites**: Outlook, Messenger, Google Drive, SoundCloud, YouTube Music, Deezer, Steam, Mercado Livre, Shopee, AliExpress, Amazon e KaBuM!.
- **Modo disfarce**: um atalho (Ctrl+Shift+H, dá para trocar) troca a janela inteira por uma planilha (ou uma imagem sua), silencia as redes e esconde as notificações. O mesmo atalho volta. Funciona em qualquer tela do app, até bloqueado. Configurações → Modo disfarce.
- **Apagar tudo após 15 PINs errados seguidos**: a tela do PIN mostra o contador ("Tentativas erradas: 3 de 15"). O contador continua mesmo fechando o app ou reiniciando o PC e só zera com o PIN certo. Dá para desligar nas Configurações.
- Correções: trocar o PIN agora tem o mesmo limite de tentativas do desbloqueio; "Criar backup" e "Atualizar listas" avisam quando é preciso confirmar o PIN; "Links no app" também vale com a opção de links externos desligada.

## Novidades da v1.11.0 — PIN obrigatório, backup, bloqueador de anúncios e menos processador

- **PIN obrigatório**: na primeira abertura o app pede para criar um PIN (anote e guarde!). Ele protege as Configurações, o backup, "Sair da conta" e excluir sites. O app **não** se bloqueia sozinho, a não ser que você ative isso nas Configurações. Esqueceu o PIN? "Esqueci o PIN" ou a lixeira da tela de bloqueio apagam tudo e o app começa do zero.
- **Backup** (Configurações → Backup): salva num arquivo protegido por senha os logins de todas as redes, os dados dos sites (como as conversas do WhatsApp Web) e as configurações. Serve para outro computador ou depois de formatar. A maioria das redes volta logada direto; algumas (Google, Instagram) podem pedir para confirmar que é você.
- **Bloqueador de anúncios** (pergunta na primeira abertura): as mesmas listas do uBlock Origin (anúncios, privacidade, malware, avisos de cookies, widgets sociais e Brasil), sem as de "Aborrecimentos" (que quebram funções dos sites), com exceção para links de afiliados (Awin, Lomadee, Mercado Livre, KaBuM). Dá para desligar numa rede pelo botão direito na aba ou no ícone.
- **Links no app** (Configurações → Redes sociais): desligado numa rede, os links dela que chegam de outras redes abrem sempre no navegador padrão (ex.: link do YouTube recebido no WhatsApp ou no Instagram). Dentro da própria rede, a navegação continua normal.
- **Menos processador em segundo plano**: com o app minimizado ou bloqueado, as redes que não são mensageiros são congeladas (zero processador) e o som parado das páginas é pausado. WhatsApp, Telegram, Discord, Gmail e redes marcadas como "Ativa" continuam avisando normalmente.
- O círculo de carregamento que girava escondido atrás das páginas (gastando processador o tempo todo) foi corrigido.
- "Uso de memória e processador" mostra quanto cada rede gasta.
- Correções encontradas pelos testes: regras de links mais consistentes, github.com só abre no app nas páginas de login, reordenar abas não perde abas, acessibilidade nos campos.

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
