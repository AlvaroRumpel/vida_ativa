/**
 * backfill_mp_flags.js
 *
 * Grava em config/booking os indicadores mpAccessTokenConfigured e
 * mpWebhookSecretConfigured a partir das chaves já salvas em config/mercadopago.
 * Imprime só true/false, nunca o valor das chaves. Pode rodar mais de uma vez.
 *
 * Rodar ANTES de publicar o app que lê os indicadores; sem eles o Pix some da tela.
 *
 * Uso: node backfill_mp_flags.js --project <id> [--dry-run] [--key <arquivo>]
 */
const admin = require('firebase-admin');
const path = require('path');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : process.argv[i + 1];
};
const projectId = arg('--project');
if (!projectId) {
  console.error('Uso: node backfill_mp_flags.js --project <id> [--dry-run] [--key <arquivo>]');
  process.exit(1);
}

admin.initializeApp({
  projectId,
  // O emulador não usa credencial.
  ...(process.env.FIRESTORE_EMULATOR_HOST ? {} : {
    credential: admin.credential.cert(path.resolve(__dirname, arg('--key') || 'service-account.json')),
  }),
});

async function main() {
  const config = admin.firestore().collection('config');
  const keys = (await config.doc('mercadopago').get()).data() || {};
  const isSet = (v) => typeof v === 'string' && v.trim() !== '';
  const flags = {
    mpAccessTokenConfigured: isSet(keys.accessToken),
    mpWebhookSecretConfigured: isSet(keys.webhookSecret),
  };
  console.log(`${projectId}:`, flags);
  if (process.argv.includes('--dry-run')) return console.log('dry-run: nada gravado');
  await config.doc('booking').set(flags, { merge: true });
  console.log('config/booking atualizado');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
