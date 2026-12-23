// Testes de firestore.rules no emulador. Rodar: npm test (nesta pasta).
// RULES_FILE=<caminho> testa outro arquivo de regras (ex.: o de outra branch).
const { test, before, beforeEach, after, describe } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  initializeTestEnvironment, assertSucceeds, assertFails,
} = require('@firebase/rules-unit-testing');
const {
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField,
  writeBatch, runTransaction, query, where, orderBy, Timestamp, setLogLevel,
} = require('firebase/firestore');

setLogLevel('silent'); // negações esperadas poluem a saída

// O emulador isola dados e regras por projeto: PROJECT permite rodadas em paralelo.
const PROJECT = process.env.PROJECT || 'demo-vida-ativa';
const DATE = '2030-01-01';
const ID = `s1_${DATE}`;

let env, ana, bia, admin, anon;

const booking = (over = {}) => ({
  slotId: 's1', date: DATE, userId: 'ana', status: 'pending',
  createdAt: Timestamp.now(), startTime: '10:00', price: 60,
  userDisplayName: 'Ana', paymentMethod: 'on_arrival', ...over,
});
const without = (obj, key) => { const c = { ...obj }; delete c[key]; return c; };
const cancel = () => ({ status: 'cancelled', cancelledAt: Timestamp.now() });
const seedAll = (docs) => env.withSecurityRulesDisabled((c) => {
  const b = writeBatch(c.firestore());
  for (const [p, data] of Object.entries(docs)) b.set(doc(c.firestore(), p), data);
  return b.commit();
});
const seed = (p, data) => seedAll({ [p]: data });
const setMode = (confirmationMode) => seed('config/booking', { confirmationMode, pixEnabled: true });
const slot = (over = {}) => ({ date: DATE, startTime: '10:00', price: 60, isActive: true, ...over });

before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: {
      rules: fs.readFileSync(
        process.env.RULES_FILE || path.join(__dirname, '..', 'firestore.rules'), 'utf8'),
    },
  });
  ana = env.authenticatedContext('ana').firestore();
  bia = env.authenticatedContext('bia').firestore();
  admin = env.authenticatedContext('chefe').firestore();
  anon = env.unauthenticatedContext().firestore();
});
after(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await seedAll({
    'users/ana': { email: 'a@x', displayName: 'Ana', role: 'client' },
    'users/bia': { email: 'b@x', displayName: 'Bia', role: 'client' },
    'users/chefe': { email: 'c@x', displayName: 'Chefe', role: 'admin' },
    'slots/s1': slot(),
    'config/booking': {
      confirmationMode: 'manual', pixEnabled: true,
      mpAccessTokenConfigured: true, mpWebhookSecretConfigured: true,
    },
    'config/mercadopago': { accessToken: 'fake', webhookSecret: 'fake' },
  });
});

describe('config', () => {
  test('PROIBIDO: comum lê config/mercadopago', () =>
    assertFails(getDoc(doc(ana, 'config/mercadopago'))));
  test('PROIBIDO: admin lê config/mercadopago', () =>
    assertFails(getDoc(doc(admin, 'config/mercadopago'))));
  test('PROIBIDO: comum lista a coleção config', () =>
    assertFails(getDocs(collection(ana, 'config'))));
  test('PROIBIDO: anônimo lê config', async () => {
    await assertFails(getDoc(doc(anon, 'config/booking')));
    await assertFails(getDoc(doc(anon, 'config/mercadopago')));
  });
  test('PROIBIDO: comum escreve chaves ou indicador', async () => {
    await assertFails(setDoc(doc(ana, 'config/mercadopago'), { accessToken: 'x' }));
    await assertFails(setDoc(doc(ana, 'config/booking'), { confirmationMode: 'auto' }));
  });
  test('ok: comum lê booking, pricing e sports', async () => {
    for (const id of ['booking', 'pricing', 'sports']) {
      await assertSucceeds(getDoc(doc(ana, 'config', id)));
    }
  });
  test('ok: admin salva chaves e indicador juntos, sem ler as chaves', () => {
    const b = writeBatch(admin);
    b.set(doc(admin, 'config/mercadopago'), { accessToken: 'novo' }, { merge: true });
    b.set(doc(admin, 'config/booking'), { mpAccessTokenConfigured: true }, { merge: true });
    return assertSucceeds(b.commit());
  });
});

describe('users', () => {
  const novo = (role) => ({ email: 'n@x', displayName: 'Novo', role });
  const novoDb = () => env.authenticatedContext('novo').firestore();

  test('PROIBIDO: cadastro já como admin', () =>
    assertFails(setDoc(doc(novoDb(), 'users/novo'), novo('admin'))));
  test('PROIBIDO: cadastro sem role', () =>
    assertFails(setDoc(doc(novoDb(), 'users/novo'), without(novo(''), 'role'))));
  test('PROIBIDO: comum muda o próprio role (update)', () =>
    assertFails(updateDoc(doc(ana, 'users/ana'), { role: 'admin' })));
  test('PROIBIDO: comum muda o próprio role (set por cima)', () =>
    assertFails(setDoc(doc(ana, 'users/ana'), novo('admin'))));
  test('PROIBIDO: comum apaga o próprio role', () =>
    assertFails(updateDoc(doc(ana, 'users/ana'), { role: deleteField() })));
  test('PROIBIDO: comum altera, promove ou lê outro usuário', async () => {
    await assertFails(updateDoc(doc(ana, 'users/bia'), { role: 'admin' }));
    await assertFails(updateDoc(doc(ana, 'users/bia'), { phone: '1' }));
    await assertFails(getDoc(doc(ana, 'users/bia')));
  });
  test('PROIBIDO: criar documento para outro uid', () =>
    assertFails(setDoc(doc(ana, 'users/outro'), novo('client'))));
  test('ok: cadastro como client, e regravação igual (corrida do cadastro)', async () => {
    const db = novoDb();
    await assertSucceeds(setDoc(doc(db, 'users/novo'), novo('client')));
    await assertSucceeds(setDoc(doc(db, 'users/novo'), { ...novo('client'), phone: '119' }));
  });
  test('ok: comum muda e apaga o próprio telefone', async () => {
    await assertSucceeds(updateDoc(doc(ana, 'users/ana'), { phone: '119' }));
    await assertSucceeds(updateDoc(doc(ana, 'users/ana'), { phone: deleteField() }));
  });
  test('ok: admin lista, promove e rebaixa', async () => {
    await assertSucceeds(getDocs(query(collection(admin, 'users'), orderBy('displayName'))));
    await assertSucceeds(updateDoc(doc(admin, 'users/ana'), { role: 'admin' }));
    await assertSucceeds(updateDoc(doc(admin, 'users/ana'), { role: 'client' }));
  });
});

describe('bookings: criar', () => {
  const create = (data, id = ID) => setDoc(doc(ana, 'bookings', id), data);

  test('PROIBIDO: confirmed no modo manual', () =>
    assertFails(create(booking({ status: 'confirmed' }))));
  test('PROIBIDO: confirmed sem config/booking', async () => {
    await env.withSecurityRulesDisabled((c) => deleteDoc(doc(c.firestore(), 'config/booking')));
    await assertFails(create(booking({ status: 'confirmed' })));
  });
  test('PROIBIDO: Pix confirmed ou pending, mesmo no modo automático', async () => {
    await setMode('automatic');
    await assertFails(create(booking({ paymentMethod: 'pix', status: 'confirmed' })));
    await assertFails(create(booking({ paymentMethod: 'pix', status: 'pending' })));
  });
  test('PROIBIDO: sem forma de pagamento ou com forma inventada', async () => {
    await setMode('automatic');
    await assertFails(create(without(booking({ status: 'confirmed' }), 'paymentMethod')));
    await assertFails(create(booking({ status: 'confirmed', paymentMethod: 'gratis' })));
  });
  test('PROIBIDO: preço diferente do slot, ou ausente', async () => {
    await assertFails(create(booking({ price: 0.01 })));
    await assertFails(create(booking({ price: 0.01, paymentMethod: 'pix', status: 'pending_payment' })));
    await assertFails(create(without(booking(), 'price')));
  });
  test('PROIBIDO: usar slot barato com data, hora ou id de outro', async () => {
    await seed('slots/barato', slot({ startTime: '06:00', price: 10 }));
    await assertFails(create(booking({ slotId: 'barato', startTime: '06:00', price: 10 })));
    await assertFails(create(booking({ slotId: 'barato', price: 10 }), `barato_${DATE}`));
    await assertFails(create(
      booking({ slotId: 'barato', startTime: '06:00', price: 10, date: '2030-01-02' }),
      'barato_2030-01-02'));
  });
  test('PROIBIDO: slot inexistente', () =>
    assertFails(create(booking({ slotId: 'nada' }), `nada_${DATE}`)));
  test('PROIBIDO: campos do servidor e campos extras', async () => {
    await assertFails(create(booking({ paymentId: 'x' })));
    await assertFails(create(booking({ expiresAt: Timestamp.now() })));
    await assertFails(create(booking({ confirmedAt: Timestamp.now() })));
  });
  test('PROIBIDO: tipos que quebram a leitura da agenda', async () => {
    await assertFails(create(booking({ createdAt: 'ontem' })));
    await assertFails(create(booking({ userDisplayName: 1 })));
  });
  test('PROIBIDO: em nome de outro, ou anônimo', async () => {
    await assertFails(create(booking({ userId: 'bia' })));
    await assertFails(setDoc(doc(anon, 'bookings', ID), booking()));
  });
  test('ok: pagamento no local, modo manual', () => assertSucceeds(create(booking())));
  test('ok: confirmação automática no local ("automatic" e "auto")', async () => {
    await setMode('automatic');
    await assertSucceeds(create(booking({ status: 'confirmed' })));
    await env.withSecurityRulesDisabled((c) => deleteDoc(doc(c.firestore(), 'bookings', ID)));
    await setMode('auto');
    await assertSucceeds(create(booking({ status: 'confirmed' })));
  });
  test('ok: Pix pending_payment', () =>
    assertSucceeds(create(booking({ paymentMethod: 'pix', status: 'pending_payment' }))));
  test('ok: campos opcionais', () =>
    assertSucceeds(create(booking({ participants: 'Ana, Bob', sport: 'Vôlei', recurrenceGroupId: 'g' }))));
  test('ok: slot gravado como double 60.0, reserva como 60', async () => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    const res = await fetch(
      `http://${host}/v1/projects/${PROJECT}/databases/(default)/documents/slots/s1`, {
        method: 'PATCH',
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: {
          date: { stringValue: DATE }, startTime: { stringValue: '10:00' },
          price: { doubleValue: 60 }, isActive: { booleanValue: true },
        } }),
      });
    if (!res.ok) throw new Error(await res.text());
    await assertSucceeds(create(booking()));
  });
  test('ok: recorrente — transações paralelas, cada data com o preço do seu slot', async () => {
    const day = (i) => `2030-02-${String(i + 1).padStart(2, '0')}`;
    await seedAll(Object.fromEntries(Array.from({ length: 12 }, (_, i) =>
      [`slots/r${i}`, slot({ date: day(i), price: 50 + i })])));
    await Promise.all(Array.from({ length: 12 }, async (_, i) => {
      const date = day(i);
      const ref = doc(ana, 'bookings', `r${i}_${date}`);
      await assertSucceeds(runTransaction(ana, async (tx) => {
        await tx.get(ref);
        tx.set(ref, booking({ slotId: `r${i}`, date, price: 50 + i, recurrenceGroupId: 'g' }));
      }));
    }));
  });
});

describe('bookings: alterar a própria', () => {
  const upd = (data, db = ana) => updateDoc(doc(db, 'bookings', ID), data);

  test('PROIBIDO: dono se confirma', async () => {
    for (const [paymentMethod, status] of [['on_arrival', 'pending'], ['pix', 'pending_payment']]) {
      await seed(`bookings/${ID}`, booking({ paymentMethod, status }));
      await assertFails(upd({ status: 'confirmed' }));
    }
  });
  test('PROIBIDO: dono se confirma mesmo no modo automático', async () => {
    await setMode('automatic');
    await seed(`bookings/${ID}`, booking({ paymentMethod: 'pix', status: 'pending_payment' }));
    await assertFails(upd({ status: 'confirmed' }));
    await assertFails(setDoc(doc(ana, 'bookings', ID), booking({ status: 'confirmed' })));
  });
  test('PROIBIDO: dono muda preço, dono, data ou pagamento', async () => {
    await seed(`bookings/${ID}`, booking());
    for (const d of [{ price: 1 }, { userId: 'bia' }, { date: '2030-01-02' },
      { paymentId: 'x' }, { paymentMethod: 'pix' }, { ...cancel(), price: 1 }]) {
      await assertFails(upd(d));
    }
  });
  test('PROIBIDO: dono reativa reserva cancelada como confirmed', async () => {
    await seed(`bookings/${ID}`, booking({ status: 'cancelled' }));
    await assertFails(upd({ status: 'confirmed' }));
  });
  test('PROIBIDO: dono marca rejected, refunded ou expired', async () => {
    await seed(`bookings/${ID}`, booking());
    for (const status of ['rejected', 'refunded', 'expired']) await assertFails(upd({ status }));
  });
  test('PROIBIDO: dono apaga a reserva', async () => {
    await seed(`bookings/${ID}`, booking({ status: 'confirmed' }));
    await assertFails(deleteDoc(doc(ana, 'bookings', ID)));
  });
  test('PROIBIDO: outro usuário altera, cancela ou apaga', async () => {
    await seed(`bookings/${ID}`, booking());
    await assertFails(upd(cancel(), bia));
    await assertFails(upd({ participants: 'x' }, bia));
    await assertFails(deleteDoc(doc(bia, 'bookings', ID)));
  });
  test('ok: dono cancela reserva ativa', async () => {
    for (const status of ['pending', 'confirmed', 'pending_payment']) {
      await seed(`bookings/${ID}`, booking({ status }));
      await assertSucceeds(upd(cancel()));
    }
  });
  test('ok: dono cancela reserva antiga, sem campos novos e sem slot', async () => {
    await seed('bookings/velho_2030-01-01', {
      slotId: 'velho', date: DATE, userId: 'ana', status: 'confirmed', createdAt: Timestamp.now(),
    });
    await assertSucceeds(updateDoc(doc(ana, 'bookings/velho_2030-01-01'), cancel()));
  });
  test('ok: dono muda e apaga participantes', async () => {
    await seed(`bookings/${ID}`, booking({ status: 'confirmed' }));
    await assertSucceeds(upd({ participants: 'Ana, Bob' }));
    await assertSucceeds(upd({ participants: deleteField() }));
  });
  test('ok: dono e admin cancelam grupo recorrente de 52 em um lote', async () => {
    for (const db of [ana, admin]) {
      await seedAll(Object.fromEntries(Array.from({ length: 52 }, (_, i) =>
        [`bookings/g${i}`, booking({ slotId: `g${i}`, recurrenceGroupId: 'g' })])));
      const b = writeBatch(db);
      for (let i = 0; i < 52; i++) b.update(doc(db, `bookings/g${i}`), cancel());
      await assertSucceeds(b.commit());
    }
  });
});

describe('bookings: nova reserva de horário liberado', () => {
  const take = (over = {}) =>
    setDoc(doc(bia, 'bookings', ID), booking({ userId: 'bia', userDisplayName: 'Bia', ...over }));

  test('ok: outro usuário assume horário liberado', async () => {
    for (const status of ['cancelled', 'rejected', 'expired', 'refunded']) {
      await seed(`bookings/${ID}`, booking({ status, paymentId: 'velho', cancelledAt: Timestamp.now() }));
      await assertSucceeds(take());
    }
  });
  test('ok: assume com Pix, e com confirmação automática no local', async () => {
    await seed(`bookings/${ID}`, booking({ status: 'cancelled' }));
    await assertSucceeds(take({ paymentMethod: 'pix', status: 'pending_payment' }));
    await setMode('automatic');
    await seed(`bookings/${ID}`, booking({ status: 'cancelled' }));
    await assertSucceeds(take({ status: 'confirmed' }));
  });
  test('ok: o próprio dono reserva de novo', async () => {
    await seed(`bookings/${ID}`, booking({ status: 'cancelled' }));
    await assertSucceeds(setDoc(doc(ana, 'bookings', ID), booking()));
  });
  test('PROIBIDO: assumir horário ainda ocupado', async () => {
    for (const status of ['pending', 'confirmed', 'pending_payment']) {
      await seed(`bookings/${ID}`, booking({ status }));
      await assertFails(take());
    }
  });
  test('PROIBIDO: assumir já confirmed, ou com outro preço', async () => {
    await seed(`bookings/${ID}`, booking({ status: 'cancelled' }));
    await assertFails(take({ status: 'confirmed' }));
    await assertFails(take({ price: 1 }));
  });
});

describe('bookings: admin', () => {
  test('ok: confirma, rejeita, cancela e apaga reserva de cliente', async () => {
    for (const d of [{ status: 'confirmed' }, { status: 'rejected' }, cancel()]) {
      await seed(`bookings/${ID}`, booking());
      await assertSucceeds(updateDoc(doc(admin, 'bookings', ID), d));
    }
    await assertSucceeds(deleteDoc(doc(admin, 'bookings', ID)));
  });
  test('ok: admin reserva para si', () =>
    assertSucceeds(setDoc(doc(admin, 'bookings', ID), booking({ userId: 'chefe' }))));
  test('ok: usuários leem reservas do dia', () =>
    assertSucceeds(getDocs(query(collection(bia, 'bookings'), where('date', '==', DATE)))));
});
