/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AuthGateScreen } from '../src/components/AuthGateScreen';
import { Layout } from '../src/components/Layout';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { GestaoProvider, useGestao } from '../src/context/GestaoContext';
import { createCleanCommercialSeedData, PILOT_COMPANY_ID } from '../src/data/seedData';
import {
  AUTH_SESSION_STORAGE_KEY,
  clearPersistedAuthSession,
  createLocalAuthSession,
  DEFAULT_SESSION_POLICY,
  loadPersistedAuthSession,
  persistAuthSession,
  touchSessionDescriptor,
} from '../src/services/authService';
import {
  loadSnapshotFromStorage,
  persistSnapshotToStorage,
  StorageLike,
} from '../src/services/repository';
import { AppDatabaseSnapshot, Company, Product, StockMovement } from '../src/types/domain';
import {
  authenticateWithPasswordInSnapshot,
  authenticateWithPinInSnapshot,
  createCompanyMemberInSnapshot,
  getAllowedCompanyIdsForUser,
  logoutInSnapshot,
  registerFirstOwnerInSnapshot,
  sanitizePermissionsForRole,
  switchCompanyInSnapshot,
} from '../src/utils/identityStore';

function createMockBrowserStorage(initialEntries?: Iterable<[string, string]>) {
  const store = new Map<string, string>(initialEntries);
  let setHook: ((key: string, value: string, count: number) => 'SILENT_DROP' | Error | null) | null =
    null;
  let setCount = 0;
  let clearCalled = false;

  const storage: StorageLike & { clear?: () => void } = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      setCount += 1;
      if (setHook) {
        const res = setHook(key, value, setCount);
        if (res === 'SILENT_DROP') {
          return;
        }
        if (res instanceof Error) {
          throw res;
        }
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      clearCalled = true;
      store.clear();
    },
  };

  return {
    store,
    storage,
    wasClearCalled: () => clearCalled,
    setWriteHook(
      fn: ((key: string, value: string, count: number) => 'SILENT_DROP' | Error | null) | null
    ) {
      setCount = 0;
      setHook = fn;
    },
  };
}

test('cadastro de produto grava permanentemente no localStorage e recupera após refresh e fechamento/reabertura', async () => {
  const { storage, store } = createMockBrowserStorage();
  const initialLoad = loadSnapshotFromStorage(storage);
  assert.equal(initialLoad.error, undefined);

  let snap = initialLoad.snapshot;
  const ownerReg = await registerFirstOwnerInSnapshot(snap, {
    companyId: PILOT_COMPANY_ID,
    nome: 'Fernanda Proprietária',
    email: 'fernanda@cantinho.com.br',
    password: 'OwnerPassword#2026',
    pin: '4829',
  });
  assert.equal(ownerReg.ok, true);
  snap = ownerReg.snapshot!;

  const productEan: Product = {
    id: 'prod_persist_ean_01',
    companyId: PILOT_COMPANY_ID,
    nome: 'Café Gourmet 500g',
    codigoAvt: 'AVT-0001',
    codigoBarras: '7891000200301',
    tipoIdentificacao: 'EAN',
    categoria: 'Mercearia',
    unidade: 'pct',
    precoCusto: 15.5,
    precoVenda: 24.9,
    estoqueAtual: 18,
    estoqueMinimo: 4,
    fornecedor: 'Torrefação Sul',
    ativo: true,
    updatedAt: '2026-11-29T12:00:00.000Z',
  };
  const productAvt: Product = {
    id: 'prod_persist_avt_02',
    companyId: PILOT_COMPANY_ID,
    nome: 'Bolo Caseiro de Fubá',
    codigoAvt: 'AVT-0002',
    codigoBarras: '',
    tipoIdentificacao: 'AVT',
    categoria: 'Padaria',
    unidade: 'un',
    precoCusto: 8,
    precoVenda: 18,
    estoqueAtual: 6,
    estoqueMinimo: 2,
    fornecedor: 'Produção Própria',
    ativo: true,
    updatedAt: '2026-11-29T12:01:00.000Z',
  };
  const initialMov: StockMovement = {
    id: 'mov_persist_01',
    companyId: PILOT_COMPANY_ID,
    productId: productEan.id,
    userId: ownerReg.account!.id,
    productName: productEan.nome,
    codigoBarras: productEan.codigoBarras,
    tipo: 'ENTRADA',
    quantidade: 18,
    estoqueAnterior: 0,
    estoquePosterior: 18,
    motivo: 'Estoque inicial no cadastro',
    createdAt: '2026-11-29T12:00:00.000Z',
  };

  snap = {
    ...snap,
    avtCounters: { ...(snap.avtCounters || {}), [PILOT_COMPANY_ID]: 2 },
    products: [productEan, productAvt],
    stockMovements: [initialMov],
  };

  const saveRes = persistSnapshotToStorage(storage, snap);
  assert.equal(saveRes.ok, true);

  // Confirma gravação direta na partição da empresa
  const rawPartition = JSON.parse(store.get(`avanty_gestao_company_v2_${PILOT_COMPANY_ID}`)!);
  assert.equal(rawPartition.products.length, 2);
  assert.equal(rawPartition.avtCounter, 2);

  // Simula atualização de página (F5)
  const afterRefresh = loadSnapshotFromStorage(storage);
  assert.equal(afterRefresh.error, undefined);
  assert.equal(afterRefresh.snapshot.products.length, 2);
  assert.equal(afterRefresh.snapshot.stockMovements.length, 1);
  assert.equal(afterRefresh.snapshot.avtCounters?.[PILOT_COMPANY_ID], 2);

  // Simula fechamento completo do navegador e reabertura (nova instância de armazenamento lendo as mesmas chaves gravadas)
  const reopenedBrowser = createMockBrowserStorage(Array.from(store.entries()));
  const afterReopen = loadSnapshotFromStorage(reopenedBrowser.storage);
  assert.equal(afterReopen.error, undefined);
  const recoveredEan = afterReopen.snapshot.products.find((p) => p.id === productEan.id);
  const recoveredAvt = afterReopen.snapshot.products.find((p) => p.id === productAvt.id);
  assert.equal(recoveredEan?.nome, 'Café Gourmet 500g');
  assert.equal(recoveredEan?.estoqueAtual, 18);
  assert.equal(recoveredAvt?.codigoAvt, 'AVT-0002');
  assert.equal(recoveredAvt?.estoqueAtual, 6);
  assert.equal(afterReopen.snapshot.stockMovements[0].id, initialMov.id);
});

test('sessão autenticada persiste após refresh e reabertura preservando usuário, papel e permissões, e encerra apenas no logout ou expiração', async () => {
  const { storage, store, wasClearCalled } = createMockBrowserStorage();
  let snap = loadSnapshotFromStorage(storage).snapshot;

  const ownerReg = await registerFirstOwnerInSnapshot(snap, {
    companyId: PILOT_COMPANY_ID,
    nome: 'Fernanda Proprietária',
    email: 'fernanda@cantinho.com.br',
    password: 'OwnerPassword#2026',
    pin: '4829',
  });
  assert.equal(ownerReg.ok, true);
  snap = ownerReg.snapshot!;

  const staffReg = await createCompanyMemberInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    ownerReg.account!.id,
    {
      nome: 'Lucas Caixa',
      email: 'lucas@cantinho.com.br',
      papel: 'OPERADOR_CAIXA',
      password: 'StaffPassword#2026',
      pin: '7391',
      permissions: {
        operarPdv: true,
        abrirFecharCaixa: true,
        gerenciarProdutosEstoque: false,
      },
    }
  );
  assert.equal(staffReg.ok, true);
  snap = staffReg.snapshot;
  assert.equal(persistSnapshotToStorage(storage, snap).ok, true);

  // 1. Login com senha (Proprietário ADMIN)
  const baseMs = Date.parse('2026-11-29T10:00:00.000Z');
  const loginRes = await authenticateWithPasswordInSnapshot(
    snap,
    'fernanda@cantinho.com.br',
    'OwnerPassword#2026',
    { now: new Date(baseMs).toISOString(), nowMs: baseMs }
  );
  assert.equal(loginRes.ok, true);
  snap = loginRes.snapshot;
  assert.equal(persistSnapshotToStorage(storage, snap).ok, true);

  const sessionDesc = createLocalAuthSession(loginRes.account!.id, 'PASSWORD', baseMs);
  assert.equal(persistAuthSession(storage, sessionDesc).ok, true);

  // Segurança: nenhum hash/segredo salvo na chave de sessão
  const rawStoredSession = store.get(AUTH_SESSION_STORAGE_KEY)!;
  assert.equal(rawStoredSession.includes('passwordDigest'), false);
  assert.equal(rawStoredSession.includes('pinDigest'), false);
  assert.equal(rawStoredSession.includes('recoveryKeyDigest'), false);

  // 2. Refresh após 15 minutos de atividade -> mantém sessão ativa e atualiza lastActivityAt
  const activeMs = baseMs + 15 * 60 * 1000;
  const touched = touchSessionDescriptor(sessionDesc, activeMs);
  assert.equal(persistAuthSession(storage, touched).ok, true);

  const reload10MinLater = loadPersistedAuthSession(
    storage,
    activeMs + 10 * 60 * 1000,
    DEFAULT_SESSION_POLICY
  );
  assert.equal(reload10MinLater.ok, true);
  assert.ok(reload10MinLater.session);
  assert.equal(reload10MinLater.session.userId, ownerReg.account!.id);
  assert.equal(reload10MinLater.session.authMethod, 'PASSWORD');

  // Recupera snapshot e valida papel e permissões restaurados
  const reopenedSnap = loadSnapshotFromStorage(storage).snapshot;
  const restoredUser = reopenedSnap.userAccounts!.find(
    (u) => u.id === reload10MinLater.session!.userId
  );
  const restoredMembership = reopenedSnap.companyMemberships!.find(
    (m) => m.companyId === reopenedSnap.activeCompanyId && m.userId === restoredUser?.id && m.ativo
  );
  assert.equal(restoredMembership?.papel, 'ADMIN');
  assert.equal(
    sanitizePermissionsForRole(restoredMembership!.papel, restoredMembership!.permissions)
      .gerenciarEmpresaConfig,
    true
  );

  // 3. Logout voluntário encerra sessão e exige novo login, preservando dados cadastrados
  snap = logoutInSnapshot(reopenedSnap, restoredUser!.id, PILOT_COMPANY_ID);
  assert.equal(persistSnapshotToStorage(storage, snap).ok, true);
  clearPersistedAuthSession(storage);
  assert.equal(wasClearCalled(), false);

  const afterLogoutReload = loadPersistedAuthSession(storage, activeMs + 11 * 60 * 1000);
  assert.equal(afterLogoutReload.session, null);

  // 4. Novo login por PIN como OPERADOR_CAIXA preserva papel restrito após refresh
  const pinLoginMs = Date.parse('2026-11-29T11:00:00.000Z');
  const pinLogin = await authenticateWithPinInSnapshot(
    snap,
    PILOT_COMPANY_ID,
    staffReg.account!.id,
    '7391',
    { now: new Date(pinLoginMs).toISOString(), nowMs: pinLoginMs }
  );
  assert.equal(pinLogin.ok, true);
  const pinSession = createLocalAuthSession(pinLogin.account!.id, 'PIN', pinLoginMs);
  assert.equal(persistAuthSession(storage, pinSession).ok, true);

  const restoredPin = loadPersistedAuthSession(storage, pinLoginMs + 5 * 60 * 1000);
  assert.equal(restoredPin.ok, true);
  assert.equal(restoredPin.session?.authMethod, 'PIN');
  assert.equal(restoredPin.session?.userId, staffReg.account!.id);

  // 5. Expiração por inatividade (30m após a última atividade gravada no reload) limpa sessão salva e informa motivo
  const lastPinActivityMs = pinLoginMs + 5 * 60 * 1000;
  const expiredIdle = loadPersistedAuthSession(
    storage,
    lastPinActivityMs + DEFAULT_SESSION_POLICY.idleTimeoutMs + 10_000,
    DEFAULT_SESSION_POLICY
  );
  assert.equal(expiredIdle.ok, false);
  assert.equal(expiredIdle.session, null);
  assert.match(expiredIdle.expiredMessage || '', /inatividade/i);
  assert.equal(store.has(AUTH_SESSION_STORAGE_KEY), false);

  // 6. Expiração absoluta do PIN (2h) mesmo com atividade contínua limpa sessão salva
  let rollingPin = createLocalAuthSession(staffReg.account!.id, 'PIN', pinLoginMs);
  rollingPin = touchSessionDescriptor(rollingPin, pinLoginMs + 115 * 60 * 1000);
  assert.equal(persistAuthSession(storage, rollingPin).ok, true);
  const expiredAbsolute = loadPersistedAuthSession(
    storage,
    pinLoginMs + DEFAULT_SESSION_POLICY.pinTtlMs + 1000,
    DEFAULT_SESSION_POLICY
  );
  assert.equal(expiredAbsolute.ok, false);
  assert.equal(expiredAbsolute.session, null);
  assert.match(expiredAbsolute.expiredMessage || '', /expir/i);
});

test('falhas de gravação (QuotaExceededError e falha silenciosa) e corrupção de JSON protegem dados existentes e retornam erro explícito', async () => {
  const { storage, store, setWriteHook } = createMockBrowserStorage();
  let snap = loadSnapshotFromStorage(storage).snapshot;

  const existingProd: Product = {
    id: 'prod_existing_safe_01',
    companyId: PILOT_COMPANY_ID,
    nome: 'Produto Seguro Anterior',
    codigoAvt: 'AVT-0001',
    codigoBarras: '7890001110001',
    tipoIdentificacao: 'EAN',
    categoria: 'Mercearia',
    unidade: 'un',
    precoCusto: 5,
    precoVenda: 10,
    estoqueAtual: 12,
    estoqueMinimo: 2,
    fornecedor: 'Distribuidora A',
    ativo: true,
    updatedAt: '2026-11-29T10:00:00.000Z',
  };
  snap = {
    ...snap,
    avtCounters: { ...(snap.avtCounters || {}), [PILOT_COMPANY_ID]: 1 },
    products: [existingProd],
  };
  assert.equal(persistSnapshotToStorage(storage, snap).ok, true);

  const beforeFailureEntries = Array.from(store.entries());

  // 1. QuotaExceededError ao tentar gravar novo produto faz rollback integral
  const newProd: Product = {
    ...existingProd,
    id: 'prod_should_not_save_02',
    nome: 'Produto Que Não Deve Salvar',
    codigoAvt: 'AVT-0002',
    codigoBarras: '7890001110002',
  };
  setWriteHook((key) => {
    if (key.startsWith('avanty_gestao_company_v2_')) {
      const err = new Error('Storage quota exceeded');
      err.name = 'QuotaExceededError';
      return err;
    }
    return null;
  });
  const quotaRes = persistSnapshotToStorage(storage, {
    ...snap,
    products: [newProd, ...snap.products],
  });
  assert.equal(quotaRes.ok, false);
  assert.match(quotaRes.error || '', /esgotado|localStorage/i);
  assert.deepEqual(Array.from(store.entries()), beforeFailureEntries);

  // 2. Falha silenciosa de gravação (setItem não lança erro mas não grava) é detectada pelo read-back check
  setWriteHook((key) => (key.startsWith('avanty_gestao_company_v2_') ? 'SILENT_DROP' : null));
  const silentRes = persistSnapshotToStorage(storage, {
    ...snap,
    products: [newProd, ...snap.products],
  });
  assert.equal(silentRes.ok, false);
  assert.match(silentRes.error || '', /confirmação de gravação/i);
  assert.deepEqual(Array.from(store.entries()), beforeFailureEntries);
  setWriteHook(null);

  // 3. Corrupção apenas no registro de auth preserva produtos da partição e sinaliza readCorrupted
  const rawAuthBackup = store.get('avanty_gestao_auth_v2')!;
  store.set('avanty_gestao_auth_v2', '{corrupted_json');
  const corruptedAuthLoad = loadSnapshotFromStorage(storage);
  assert.equal(corruptedAuthLoad.readCorrupted, true);
  assert.ok(corruptedAuthLoad.error);
  assert.equal(corruptedAuthLoad.snapshot.products.length, 1);
  assert.equal(corruptedAuthLoad.snapshot.products[0].id, existingProd.id);
  // Registro corrompido não foi silenciosamente sobrescrito
  assert.equal(store.get('avanty_gestao_auth_v2'), '{corrupted_json');
  store.set('avanty_gestao_auth_v2', rawAuthBackup);

  // 4. Corrupção em partição da empresa sinaliza readCorrupted e não sobrescreve meta/partição
  const partKey = `avanty_gestao_company_v2_${PILOT_COMPANY_ID}`;
  const rawPartBackup = store.get(partKey)!;
  store.set(partKey, 'not-valid-json');
  const corruptedPartLoad = loadSnapshotFromStorage(storage);
  assert.equal(corruptedPartLoad.readCorrupted, true);
  assert.ok(corruptedPartLoad.error);
  assert.equal(store.get(partKey), 'not-valid-json');
  store.set(partKey, rawPartBackup);

  // 5. Corrupção na chave de sessão limpa apenas a chave da sessão sem afetar produtos
  store.set(AUTH_SESSION_STORAGE_KEY, '{invalid-session');
  const corruptedSession = loadPersistedAuthSession(storage);
  assert.equal(corruptedSession.ok, false);
  assert.equal(corruptedSession.corrupted, true);
  assert.equal(corruptedSession.session, null);
  assert.equal(store.has(AUTH_SESSION_STORAGE_KEY), false);
  assert.equal(loadSnapshotFromStorage(storage).snapshot.products.length, 1);
});

test('isolamento multiempresa mantém produtos e sessão vinculados estritamente à empresa correta', async () => {
  const { storage } = createMockBrowserStorage();
  const seed = createCleanCommercialSeedData();

  const companyB: Company = {
    id: 'emp_filial_b',
    nomeFantasia: 'Filial Centro B',
    razaoSocial: 'Filial Centro B Ltda',
    cnpj: '11.222.333/0001-44',
    cidadeUf: 'Campinas / SP',
    telefone: '(19) 99999-0000',
    endereco: 'Rua Central, 100',
    responsavel: 'Proprietário B',
    ativa: true,
    createdAt: '2026-11-29T09:00:00.000Z',
  };

  let snap: AppDatabaseSnapshot = {
    ...seed,
    companies: [...seed.companies, companyB],
  };

  const ownerA = await registerFirstOwnerInSnapshot(snap, {
    companyId: PILOT_COMPANY_ID,
    nome: 'Proprietária A',
    email: 'owner-a@empresa.com',
    password: 'PasswordA#2026',
    pin: '1122',
  });
  assert.equal(ownerA.ok, true);
  snap = ownerA.snapshot!;

  const ownerB = await registerFirstOwnerInSnapshot(snap, {
    companyId: companyB.id,
    nome: 'Proprietário B',
    email: 'owner-b@empresa.com',
    password: 'PasswordB#2026',
    pin: '3344',
  });
  assert.equal(ownerB.ok, true);
  snap = ownerB.snapshot!;

  const prodA: Product = {
    id: 'prod_iso_a',
    companyId: PILOT_COMPANY_ID,
    nome: 'Produto Exclusivo Empresa A',
    codigoAvt: 'AVT-0001',
    codigoBarras: '7891111111111',
    tipoIdentificacao: 'EAN',
    categoria: 'Mercearia',
    unidade: 'un',
    precoCusto: 4,
    precoVenda: 9,
    estoqueAtual: 10,
    estoqueMinimo: 2,
    fornecedor: 'Fornecedor A',
    ativo: true,
    updatedAt: '2026-11-29T10:00:00.000Z',
  };
  const prodB: Product = {
    id: 'prod_iso_b',
    companyId: companyB.id,
    nome: 'Produto Exclusivo Empresa B',
    codigoAvt: 'AVT-0001',
    codigoBarras: '7891111111111',
    tipoIdentificacao: 'EAN',
    categoria: 'Mercearia',
    unidade: 'un',
    precoCusto: 6,
    precoVenda: 14,
    estoqueAtual: 20,
    estoqueMinimo: 3,
    fornecedor: 'Fornecedor B',
    ativo: true,
    updatedAt: '2026-11-29T10:00:00.000Z',
  };

  snap = {
    ...snap,
    activeCompanyId: companyB.id,
    avtCounters: { [PILOT_COMPANY_ID]: 1, [companyB.id]: 1 },
    products: [prodA, prodB],
  };

  assert.equal(persistSnapshotToStorage(storage, snap).ok, true);

  // Recarrega e verifica isolamento de dados e acesso por usuário
  const reloaded = loadSnapshotFromStorage(storage);
  assert.equal(reloaded.error, undefined);
  assert.equal(reloaded.snapshot.activeCompanyId, companyB.id);

  const prodsCompanyA = reloaded.snapshot.products.filter((p) => p.companyId === PILOT_COMPANY_ID);
  const prodsCompanyB = reloaded.snapshot.products.filter((p) => p.companyId === companyB.id);
  assert.deepEqual(prodsCompanyA.map((p) => p.id), ['prod_iso_a']);
  assert.deepEqual(prodsCompanyB.map((p) => p.id), ['prod_iso_b']);

  assert.deepEqual(getAllowedCompanyIdsForUser(reloaded.snapshot, ownerA.account!.id), [
    PILOT_COMPANY_ID,
  ]);
  assert.deepEqual(getAllowedCompanyIdsForUser(reloaded.snapshot, ownerB.account!.id), [
    companyB.id,
  ]);

  // Proprietário B não consegue alternar para Empresa A
  const deniedSwitch = switchCompanyInSnapshot(
    reloaded.snapshot,
    ownerB.account!.id,
    PILOT_COMPANY_ID
  );
  assert.equal(deniedSwitch.ok, false);
  assert.equal(deniedSwitch.snapshot.activeCompanyId, companyB.id);
});

function setupDomEnvironment(storage: StorageLike | null) {
  class FakeIFrame {}
  class FakeNode {
    nodeType: number;
    tagName: string;
    children: FakeNode[] = [];
    parentNode: FakeNode | null = null;
    style: Record<string, unknown> = {
      setProperty(k: string, v: string) {
        this[k] = v;
      },
      removeProperty(k: string) {
        delete this[k];
      },
    };
    options: unknown[] = [];
    value = '';
    checked = false;
    disabled = false;
    selectedIndex = 0;
    textContent = '';
    innerHTML = '';
    className = '';
    type = '';
    id = '';
    private attrs: Record<string, string> = {};
    private listeners: Record<string, Array<(e: unknown) => void>> = {};

    constructor(nodeType: number, tagName = '') {
      this.nodeType = nodeType;
      this.tagName = tagName.toUpperCase();
    }

    get ownerDocument() {
      return doc;
    }
    get firstChild(): FakeNode | null {
      return this.children[0] || null;
    }
    get nextSibling(): FakeNode | null {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
    }
    appendChild(child: FakeNode) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child: FakeNode, ref: FakeNode | null) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      if (!ref) {
        this.children.push(child);
        return child;
      }
      const idx = this.children.indexOf(ref);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    }
    removeChild(child: FakeNode) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(k: string, v: string) {
      this.attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'type') this.type = String(v);
    }
    getAttribute(k: string) {
      return this.attrs[k] ?? null;
    }
    removeAttribute(k: string) {
      delete this.attrs[k];
    }
    addEventListener(type: string, fn: (e: unknown) => void) {
      (this.listeners[type] ||= []).push(fn);
    }
    removeEventListener(type: string, fn: (e: unknown) => void) {
      if (this.listeners[type]) {
        this.listeners[type] = this.listeners[type].filter((f) => f !== fn);
      }
    }
    dispatchEvent(evt: { type: string }) {
      for (const fn of this.listeners[evt.type] || []) fn(evt);
      return true;
    }
    querySelectorAll(sel: string): FakeNode[] {
      const res: FakeNode[] = [];
      const walk = (n: FakeNode) => {
        for (const c of n.children) {
          if (matches(c, sel)) res.push(c);
          walk(c);
        }
      };
      walk(this);
      return res;
    }
    querySelector(sel: string): FakeNode | null {
      return this.querySelectorAll(sel)[0] || null;
    }
    focus() {}
    blur() {}
  }

  function matches(n: FakeNode, sel: string): boolean {
    if (sel.startsWith('#')) return n.id === sel.slice(1);
    if (sel.includes('[')) {
      const m = /^([a-z0-9]+)?\[([a-z-]+)="([^"]+)"\]$/i.exec(sel);
      if (m) {
        if (m[1] && n.tagName !== m[1].toUpperCase()) return false;
        return n.getAttribute(m[2]) === m[3];
      }
    }
    return n.tagName === sel.toUpperCase();
  }

  const winListeners: Record<string, Array<(e: unknown) => void>> = {};
  const docListeners: Record<string, Array<(e: unknown) => void>> = {};

  const win: {
    HTMLIFrameElement: typeof FakeIFrame;
    localStorage: StorageLike | null;
    addEventListener: (t: string, fn: (e: unknown) => void) => void;
    removeEventListener: (t: string, fn: (e: unknown) => void) => void;
    dispatchEvent: (e: { type: string; key?: string | null }) => boolean;
    setInterval: typeof globalThis.setInterval;
    clearInterval: typeof globalThis.clearInterval;
    setTimeout: typeof globalThis.setTimeout;
    clearTimeout: typeof globalThis.clearTimeout;
    scrollTo: () => void;
    navigator: { onLine: boolean; clipboard: { writeText: () => Promise<void> } };
    matchMedia: () => { matches: boolean; addEventListener: () => void; removeEventListener: () => void };
    document?: Record<string, unknown>;
  } = {
    HTMLIFrameElement: FakeIFrame,
    localStorage: storage,
    addEventListener: (t: string, fn: (e: unknown) => void) => {
      (winListeners[t] ||= []).push(fn);
    },
    removeEventListener: (t: string, fn: (e: unknown) => void) => {
      if (winListeners[t]) winListeners[t] = winListeners[t].filter((f) => f !== fn);
    },
    dispatchEvent: (e: { type: string }) => {
      for (const fn of winListeners[e.type] || []) fn(e);
      return true;
    },
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    scrollTo: () => {},
    navigator: { onLine: true, clipboard: { writeText: async () => {} } },
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  };

  const htmlEl = new FakeNode(1, 'html');
  const headEl = new FakeNode(1, 'head');
  const bodyEl = new FakeNode(1, 'body');
  const rootEl = new FakeNode(1, 'div');
  rootEl.id = 'root';
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);
  bodyEl.appendChild(rootEl);

  const doc: Record<string, unknown> = {
    nodeType: 9,
    defaultView: win,
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    visibilityState: 'visible',
    createElement: (tag: string) => new FakeNode(1, tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(1, tag),
    createTextNode: (t: string) => {
      const n = new FakeNode(3, '#text');
      n.textContent = t;
      return n;
    },
    createComment: () => new FakeNode(8, '#comment'),
    querySelector: (sel: string) => htmlEl.querySelector(sel),
    querySelectorAll: (sel: string) => htmlEl.querySelectorAll(sel),
    getElementById: (id: string) => htmlEl.querySelector(`#${id}`),
    addEventListener: (t: string, fn: (e: unknown) => void) => {
      (docListeners[t] ||= []).push(fn);
    },
    removeEventListener: (t: string, fn: (e: unknown) => void) => {
      if (docListeners[t]) docListeners[t] = docListeners[t].filter((f) => f !== fn);
    },
    activeElement: bodyEl,
  };
  win.document = doc;

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevNavigator = (globalThis as { navigator?: unknown }).navigator;

  (globalThis as { window?: unknown }).window = win;
  (globalThis as { document?: unknown }).document = doc;
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });

  return {
    rootEl,
    win,
    collectAllText(): string {
      const walk = (n: FakeNode): string => {
        if (n.nodeType === 3) return n.textContent || '';
        if (n.children.length === 0 && n.textContent) return n.textContent;
        return n.children.map(walk).join(' ');
      };
      return walk(rootEl).replace(/\s+/g, ' ').trim();
    },
    cleanup() {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
      if (prevNavigator !== undefined) {
        Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
      }
    },
  };
}

async function flushReactRender(ms = 60) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

test('fluxo completo React (AuthProvider + GestaoProvider + App): login por senha/PIN e produto persistem após desmontar e remontar (F5)', async () => {
  const { storage, store, setWriteHook } = createMockBrowserStorage();
  const dom = setupDomEnvironment(storage);
  const activeRoots = new Set<ReturnType<typeof createRoot>>();
  const mountRoot = () => {
    const r = createRoot(dom.rootEl as unknown as Element);
    activeRoots.add(r);
    return r;
  };
  const unmountRoot = (r: ReturnType<typeof createRoot>) => {
    r.unmount();
    activeRoots.delete(r);
  };

  try {
    let gestaoApi!: ReturnType<typeof useGestao>;
    let authApi!: ReturnType<typeof useAuth>;
    const mountAuthModes: string[] = [];

    const SpyConsumer: React.FC<{ trackRenders?: boolean }> = ({ trackRenders }) => {
      gestaoApi = useGestao();
      authApi = useAuth();
      if (trackRenders) {
        mountAuthModes.push(
          `${gestaoApi.isAuthenticatedForActiveCompany}:${authApi.session.mode}`
        );
      }
      return null;
    };

    const Harness: React.FC<{ trackRenders?: boolean }> = ({ trackRenders }) =>
      React.createElement(
        AuthProvider,
        null,
        React.createElement(
          GestaoProvider,
          null,
          React.createElement(SpyConsumer, { trackRenders })
        )
      );

    // 1. Mount inicial -> cadastra proprietário e faz login com senha -> cadastra produto e colaborador
    const root1 = mountRoot();
    root1.render(React.createElement(Harness));
    await flushReactRender();

    assert.equal(gestaoApi.isAuthenticatedForActiveCompany, false);

    const reg = await gestaoApi.registerFirstOwner(
      {
        companyId: PILOT_COMPANY_ID,
        nome: 'Fernanda Proprietária',
        email: 'fernanda@cantinho.com.br',
        password: 'OwnerPassword#2026',
        pin: '4829',
      },
      { deferSession: true }
    );
    assert.equal(reg.ok, true);
    await flushReactRender();

    const loginRes = await gestaoApi.loginWithPassword(
      'fernanda@cantinho.com.br',
      'OwnerPassword#2026',
      PILOT_COMPANY_ID
    );
    assert.equal(loginRes.ok, true);
    await flushReactRender();

    assert.equal(gestaoApi.isAuthenticatedForActiveCompany, true);
    assert.equal(authApi.session.mode, 'local_authenticated');
    assert.ok(store.get(AUTH_SESSION_STORAGE_KEY));

    const prodRes = gestaoApi.addProduct({
      nome: 'Bolo Real Persistido',
      codigoBarras: '',
      tipoIdentificacao: 'AVT',
      categoria: 'Padaria',
      unidade: 'un',
      precoCusto: 10,
      precoVenda: 22,
      estoqueAtual: 15,
      estoqueMinimo: 3,
      fornecedor: 'Cozinha Própria',
      ativo: true,
    });
    assert.equal(prodRes.ok, true);
    await flushReactRender();

    const memberRes = await gestaoApi.createCompanyMember({
      nome: 'João Operador',
      email: 'joao@cantinho.com.br',
      password: 'OperatorPass#2026',
      pin: '7391',
      papel: 'OPERADOR_CAIXA',
      permissions: { operarPdv: true, abrirFecharCaixa: false, verRelatorios: false },
    });
    assert.equal(memberRes.ok, true);
    await flushReactRender();
    const joaoId = gestaoApi.db.userAccounts!.find((u) => u.email === 'joao@cantinho.com.br')!.id;

    unmountRoot(root1);

    // 2. Remount simulando F5 completo: sessão deve restaurar imediatamente sem voltar ao login
    const root2 = mountRoot();
    root2.render(React.createElement(Harness, { trackRenders: true }));
    await flushReactRender();

    assert.equal(gestaoApi.isAuthenticatedForActiveCompany, true);
    assert.equal(authApi.authenticatedUserId, reg.ok ? gestaoApi.currentUser?.id : null);
    assert.equal(authApi.session.mode, 'local_authenticated');
    assert.equal(authApi.currentRole, 'ADMIN');
    assert.equal(gestaoApi.currentPermissions.gerenciarEmpresaConfig, true);
    assert.equal(gestaoApi.companyProducts.some((p) => p.nome === 'Bolo Real Persistido'), true);
    // Garante que nenhuma renderização intermediária desconectou o usuário no Gate
    assert.equal(
      mountAuthModes.every((entry) => entry.startsWith('true:')),
      true
    );
    unmountRoot(root2);

    const TestAppShell: React.FC = () => {
      const GateOrLayout: React.FC = () => {
        const { isAuthenticatedForActiveCompany } = useGestao();
        if (!isAuthenticatedForActiveCompany) {
          return React.createElement(AuthGateScreen);
        }
        return React.createElement(Layout, {
          activeScreen: 'dashboard',
          onNavigate: () => {},
          children: React.createElement('div', null, 'DASHBOARD_AT_HOME'),
        });
      };
      return React.createElement(
        AuthProvider,
        null,
        React.createElement(GestaoProvider, null, React.createElement(GateOrLayout))
      );
    };

    // 3. Monta o gate completo (<AuthGateScreen /> vs <Layout />) após F5 e confirma renderização direta no Painel
    const appRoot = mountRoot();
    appRoot.render(React.createElement(TestAppShell));
    await flushReactRender();
    const appText = dom.collectAllText();
    assert.equal(appText.includes('Painel Geral'), true);
    assert.equal(appText.includes('DASHBOARD_AT_HOME'), true);
    assert.equal(appText.includes('Identificação Individual de Usuários'), false);
    unmountRoot(appRoot);

    // 4. Testa cross-tab StorageEvent com { touch: false } sem causar loop de escrita
    let sessionWriteCount = 0;
    setWriteHook((key) => {
      if (key === AUTH_SESSION_STORAGE_KEY) sessionWriteCount += 1;
      return null;
    });
    const rootSync = mountRoot();
    rootSync.render(React.createElement(Harness));
    await flushReactRender();
    const writesAfterBoot = sessionWriteCount;
    dom.win.dispatchEvent({ type: 'storage', key: AUTH_SESSION_STORAGE_KEY });
    await flushReactRender();
    assert.equal(sessionWriteCount, writesAfterBoot);
    setWriteHook(null);

    // 5. Logout limpa apenas a chave de sessão; refresh retorna ao AuthGateScreen
    gestaoApi.logout();
    await flushReactRender();
    assert.equal(store.has(AUTH_SESSION_STORAGE_KEY), false);
    assert.equal(gestaoApi.isAuthenticatedForActiveCompany, false);
    unmountRoot(rootSync);

    const appAfterLogout = mountRoot();
    appAfterLogout.render(React.createElement(TestAppShell));
    await flushReactRender();
    const loggedOutText = dom.collectAllText();
    assert.equal(loggedOutText.includes('Identificação Individual de Usuários'), true);
    assert.equal(loggedOutText.includes('DASHBOARD_AT_HOME'), false);
    unmountRoot(appAfterLogout);

    // 6. Falha ao gravar avanty_gestao_session_v2 (QuotaExceededError / silent drop) impede login silencioso em memória
    const rootFail = mountRoot();
    rootFail.render(React.createElement(Harness));
    await flushReactRender();
    setWriteHook((key) => {
      if (key === AUTH_SESSION_STORAGE_KEY) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        return err;
      }
      return null;
    });
    const failedPinLogin = await gestaoApi.loginWithPin(PILOT_COMPANY_ID, joaoId, '7391');
    await flushReactRender();
    assert.equal(failedPinLogin.ok, false);
    assert.equal(gestaoApi.isAuthenticatedForActiveCompany, false);
    assert.equal(store.has(AUTH_SESSION_STORAGE_KEY), false);
    setWriteHook(null);

    // 7. Login válido com PIN persiste sessão restrita após refresh
    const pinOk = await gestaoApi.loginWithPin(PILOT_COMPANY_ID, joaoId, '7391');
    await flushReactRender();
    assert.equal(pinOk.ok, true);
    assert.equal(gestaoApi.isAuthenticatedForActiveCompany, true);
    unmountRoot(rootFail);

    const rootPinRefresh = mountRoot();
    rootPinRefresh.render(React.createElement(Harness));
    await flushReactRender();
    assert.equal(gestaoApi.isAuthenticatedForActiveCompany, true);
    assert.equal(authApi.authMethod, 'PIN');
    assert.equal(authApi.currentRole, 'OPERADOR_CAIXA');
    assert.equal(gestaoApi.currentPermissions.operarPdv, true);
    assert.equal(gestaoApi.currentPermissions.gerenciarEmpresaConfig, false);
    assert.equal(gestaoApi.companyProducts.some((p) => p.nome === 'Bolo Real Persistido'), true);
    unmountRoot(rootPinRefresh);
    await flushReactRender(20);
  } finally {
    for (const r of activeRoots) {
      r.unmount();
    }
    activeRoots.clear();
    await flushReactRender(20);
    dom.cleanup();
  }
});
