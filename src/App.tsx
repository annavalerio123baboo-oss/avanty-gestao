/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { AuthGateScreen } from './components/AuthGateScreen';
import { Layout } from './components/Layout';
import { AuthProvider } from './context/AuthContext';
import { GestaoProvider, useGestao } from './context/GestaoContext';
import { CashRegisterScreen } from './screens/CashRegisterScreen';
import { CompaniesScreen } from './screens/CompaniesScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { FinanceScreen } from './screens/FinanceScreen';
import { ProductsScreen } from './screens/ProductsScreen';
import { ReportsScreen } from './screens/ReportsScreen';
import { SalesScreen } from './screens/SalesScreen';
import { ScreenId } from './types/domain';

function AppContent() {
  const { isAuthenticatedForActiveCompany, currentPermissions } = useGestao();
  const [activeScreen, setActiveScreen] = useState<ScreenId>('dashboard');

  useEffect(() => {
    if (!isAuthenticatedForActiveCompany) {
      setActiveScreen('dashboard');
    }
  }, [isAuthenticatedForActiveCompany]);

  useEffect(() => {
    if (activeScreen === 'reports' && !currentPermissions.verRelatorios) {
      setActiveScreen('dashboard');
    }
  }, [activeScreen, currentPermissions.verRelatorios]);

  if (!isAuthenticatedForActiveCompany) {
    return <AuthGateScreen />;
  }

  const handleNavigate = (screen: ScreenId) => {
    setActiveScreen(screen);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <Layout activeScreen={activeScreen} onNavigate={handleNavigate}>
      {activeScreen === 'dashboard' && <DashboardScreen onNavigate={handleNavigate} />}
      {activeScreen === 'sales' && <SalesScreen onNavigate={handleNavigate} />}
      {activeScreen === 'cash_register' && <CashRegisterScreen onNavigate={handleNavigate} />}
      {activeScreen === 'products' && <ProductsScreen />}
      {activeScreen === 'finance' && <FinanceScreen />}
      {activeScreen === 'reports' && <ReportsScreen />}
      {activeScreen === 'companies' && <CompaniesScreen />}
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <GestaoProvider>
        <AppContent />
      </GestaoProvider>
    </AuthProvider>
  );
}
