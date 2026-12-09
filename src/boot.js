// Ponto de entrada: o processo auxiliar do cofre não carrega o app (sem janela, sem sessões).
const { app } = require('electron');
// Segurança: --remote-debugging-port/--inspect deixariam outro programa controlar o app.
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'inspect', 'inspect-brk', 'remote-allow-origins'].some((sw) => app.commandLine.hasSwitch(sw))) {
  console.error('MultiSocial: opções de depuração não são permitidas.');
  app.exit(1);
  process.exit(1);
}
if (process.argv.includes('--ms-vault-seal')) require('./vault-helper');
else require('./main');
