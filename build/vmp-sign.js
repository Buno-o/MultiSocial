// Assinatura VMP (Verified Media Path) do Widevine, exigida pela Netflix, Prime Video, Disney+,
// Max etc. para tocar vídeo protegido. Feita pelo serviço EVS da castLabs (conta gratuita).
// No Windows precisa ser depois de qualquer assinatura de código, por isso roda no afterSign.
// Sem conta EVS configurada (EVS_ACCOUNT_NAME), o build continua, mas o streaming pago não toca.
const { execFileSync } = require('child_process');

exports.default = async function vmpSign(context) {
  if (!['win32', 'darwin'].includes(context.electronPlatformName)) return;
  if (!process.env.EVS_ACCOUNT_NAME) {
    console.log('  • VMP: conta EVS não configurada, pulando assinatura (streaming com DRM não vai tocar)');
    return;
  }
  const py = process.platform === 'win32' ? 'python' : 'python3';
  console.log('  • VMP: assinando', context.appOutDir);
  execFileSync(py, ['-m', 'castlabs_evs.vmp', 'sign-pkg', context.appOutDir], { stdio: 'inherit' });
  execFileSync(py, ['-m', 'castlabs_evs.vmp', 'verify-pkg', context.appOutDir], { stdio: 'inherit' });
};
