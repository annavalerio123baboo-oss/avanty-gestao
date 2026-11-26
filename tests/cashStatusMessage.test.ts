/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { CASH_STATUS_MESSAGES } from '../src/components/CashStatusMessageModal';
import { createDemoSeedData, PILOT_COMPANY_ID } from '../src/data/seedData';
import { closeCashSessionInSnapshot, openCashSessionInSnapshot } from '../src/utils/cashRegister';

test('Mensagens especiais de abertura e fechamento do caixa possuem os textos exatos exigidos', () => {
  assert.equal(CASH_STATUS_MESSAGES.opening.brand, 'AVANTY GESTÃO');
  assert.equal(
    CASH_STATUS_MESSAGES.opening.headline,
    '"O Senhor é meu pastor e nada me faltará."'
  );
  assert.equal(CASH_STATUS_MESSAGES.opening.reference, 'SALMOS 23:1');
  assert.equal(
    CASH_STATUS_MESSAGES.opening.subline,
    '"Que Deus abençoe seu dia e seu trabalho!"'
  );

  assert.equal(CASH_STATUS_MESSAGES.closing.brand, 'AVANTY GESTÃO');
  assert.equal(CASH_STATUS_MESSAGES.closing.headline, '"Caixa fechado!"');
  assert.equal(
    CASH_STATUS_MESSAGES.closing.subline,
    '"Obrigado, Deus, pela bênção de hoje!"'
  );
  assert.equal(
    CASH_STATUS_MESSAGES.closing.blessing,
    '"Que amanhã seja um novo dia de conquistas!"'
  );
});

test('Confirmação de abertura e fechamento só retorna sessão válida quando operação é salva com sucesso', () => {
  const base = createDemoSeedData();
  const snap = { ...base, cashSessions: [], cashMovements: [] };

  // Tentativa inválida de abertura (valor negativo) não retorna sessão confirmada
  const invalidOpen = openCashSessionInSnapshot(snap, PILOT_COMPANY_ID, {
    operador: 'Operador',
    valorInicial: -10,
  });
  assert.equal(invalidOpen.ok, false);
  assert.equal(invalidOpen.session, undefined);

  // Abertura válida confirma e gera sessão
  const validOpen = openCashSessionInSnapshot(snap, PILOT_COMPANY_ID, {
    operador: 'Operador',
    valorInicial: 100,
  });
  assert.equal(validOpen.ok, true);
  assert.ok(validOpen.session);

  // Tentativa inválida de fechamento (sessão inexistente / contagem negativa) não retorna sessão
  const invalidClose = closeCashSessionInSnapshot(validOpen.snapshot!, PILOT_COMPANY_ID, {
    sessionId: validOpen.session!.id,
    operador: 'Operador',
    valorContadoDinheiro: -5,
  });
  assert.equal(invalidClose.ok, false);
  assert.equal(invalidClose.session, undefined);

  // Fechamento válido confirma e preserva os cálculos intactos
  const validClose = closeCashSessionInSnapshot(validOpen.snapshot!, PILOT_COMPANY_ID, {
    sessionId: validOpen.session!.id,
    operador: 'Operador',
    valorContadoDinheiro: 100,
  });
  assert.equal(validClose.ok, true);
  assert.equal(validClose.session?.status, 'FECHADA');
  assert.equal(validClose.session?.resumoFechamento?.diferenca, 0);
});
