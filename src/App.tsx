import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  ClipboardCheck,
  LayoutDashboard,
  LogOut,
  Settings,
  Wrench,
} from 'lucide-react';
import type { AuthUser, EvaluationReport, UserRole } from '../shared/types';
import { AdminSettingsView } from './components/AdminSettingsView';
import { BrandLogo } from './components/BrandLogo';
import { CorrectiveActionsView } from './components/CorrectiveActionsView';
import { DashboardView } from './components/DashboardView';
import { EvaluateDepartmentView } from './components/EvaluateDepartmentView';
import { LoginView } from './components/LoginView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReportsAnalyticsView } from './components/ReportsAnalyticsView';
import { SplashScreen } from './components/SplashScreen';
import { apiRequest, setAuthToken } from './lib/api';

type NavView = 'dashboard' | 'evaluate' | 'reports' | 'actions' | 'admin';

const ROLE_AR: Record<UserRole, string> = {
  admin: 'مدير النظام',
  production_manager: 'مسؤول الإنتاج',
  supervisor: 'مشرف قسم',
};

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: any): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'حدث خطأ غير متوقع أثناء عرض الصفحة',
    };
  }

  componentDidCatch(error: any) {
    console.error('App render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF7F0] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-2xl border border-[#E6DCC8] p-6 text-center space-y-4 shadow-sm">
            <h2 className="text-lg font-bold text-[#9E1B2B]">تعذر عرض هذه الشاشة</h2>
            <p className="text-xs text-[#6B4B3A] break-words">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
                window.location.reload();
              }}
              className="w-full rounded-xl bg-[#9E1B2B] py-2.5 text-sm font-semibold text-white hover:bg-[#7F1422] transition"
            >
              إعادة تحميل النظام
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [bootstrapped, setBootstrapped] = useState(true);
  const [accounts, setAccounts] = useState<
    Array<{ username: string; fullName: string; role: UserRole }>
  >([]);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [activeView, setActiveView] = useState<NavView>('dashboard');
  const [evalDeptId, setEvalDeptId] = useState<number | undefined>(undefined);
  const [editingReportId, setEditingReportId] = useState<number | null>(null);
  const [prefillActionReport, setPrefillActionReport] = useState<EvaluationReport | null>(null);

  const checkSession = async () => {
    setInitializing(true);
    try {
      const statusRes = await apiRequest<{
        bootstrapped: boolean;
        accounts: Array<{ username: string; fullName: string; role: UserRole }>;
      }>('/api/auth/status');
      setBootstrapped(statusRes?.bootstrapped ?? true);
      setAccounts(Array.isArray(statusRes?.accounts) ? statusRes.accounts : []);

      try {
        const meRes = await apiRequest<{ user?: AuthUser }>('/api/auth/me');
        setUser(meRes?.user ?? null);
      } catch {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setInitializing(false);
    }
  };

  useEffect(() => {
    checkSession();
  }, []);

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    } finally {
      setAuthToken(null);
      setUser(null);
      setActiveView('dashboard');
      await checkSession();
    }
  };

  const navItems: Array<{ id: NavView; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: 'لوحة التحكم', icon: <LayoutDashboard className="w-5 h-5" /> },
    { id: 'evaluate', label: 'تقييم الأقسام', icon: <ClipboardCheck className="w-5 h-5" /> },
    { id: 'reports', label: 'التقارير والتحليلات', icon: <BarChart3 className="w-5 h-5" /> },
    { id: 'actions', label: 'الإجراءات التصحيحية', icon: <Wrench className="w-5 h-5" /> },
  ];

  if (user?.role === 'admin') {
    navItems.push({
      id: 'admin',
      label: 'إدارة النظام',
      icon: <Settings className="w-5 h-5" />,
    });
  }

  return (
    <AppErrorBoundary>
      <SplashScreen />
      <OfflineIndicator />

      {initializing ? (
        <div className="min-h-screen flex items-center justify-center bg-[#FAF7F0] text-sm font-medium text-[#6B4B3A]">
          جاري تهيئة إنتاج المذاق — فريق الإنتاج...
        </div>
      ) : !user ? (
        <LoginView
          bootstrapped={bootstrapped}
          accounts={accounts}
          onAuthenticated={(u) => {
            setUser(u);
            setActiveView(u.role === 'supervisor' ? 'evaluate' : 'dashboard');
          }}
        />
      ) : (
        <div className="min-h-screen bg-[#FAF7F0] text-[#2A150B] flex flex-col lg:flex-row">
          {/* Desktop Right Sidebar — Heritage Brown & Gold Luxury Chrome */}
          <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:right-0 bg-[#3B1E10] text-[#FAF7F0] border-l border-[#C88A1E]/30 z-30 shadow-xl">
            <div className="p-5 border-b border-[#C88A1E]/25">
              <BrandLogo size="md" variant="dark" />
            </div>

            <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto">
              {navItems.map((item) => {
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'evaluate') {
                        setEvalDeptId(undefined);
                        setEditingReportId(null);
                      }
                      setActiveView(item.id);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition whitespace-nowrap ${
                      active
                        ? 'bg-[#9E1B2B] text-white border border-[#E5A93B]/45 shadow-sm'
                        : 'text-[#FAF7F0]/85 hover:bg-[#4A200D] hover:text-[#E5A93B]'
                    }`}
                  >
                    <span className={active ? 'text-[#E5A93B]' : 'text-[#C88A1E]'}>{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-4 border-t border-[#C88A1E]/25 bg-[#2E160B]/60 space-y-3">
              <PWAInstallButton darkSurface />
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#FAF7F0] truncate">{user.fullName}</div>
                  <div className="text-[11px] text-[#E5A93B]">{ROLE_AR[user.role]}</div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="تسجيل الخروج"
                  className="p-2 rounded-lg text-[#E6DCC8]/80 hover:bg-[#9E1B2B] hover:text-white transition"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          </aside>

          {/* Mobile Sticky Header — Heritage Brown with BrandLogo */}
          <header className="no-print lg:hidden sticky top-0 z-30 bg-[#3B1E10] text-[#FAF7F0] border-b border-[#C88A1E]/40 pt-safe shadow-sm">
            <div className="px-3.5 h-14 flex items-center justify-between gap-2">
              <BrandLogo size="sm" variant="dark" showSubtitle={false} />
              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden xs:inline-block text-[11px] text-[#E5A93B] font-semibold truncate max-w-[110px]">
                  {user.fullName}
                </span>
                <PWAInstallButton compact darkSurface />
                <button
                  type="button"
                  onClick={handleLogout}
                  className="p-2 rounded-lg text-[#FAF7F0]/85 hover:bg-[#9E1B2B] hover:text-white min-h-[40px] min-w-[40px] flex items-center justify-center transition"
                  aria-label="تسجيل الخروج"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          </header>

          {/* Main Workspace Content */}
          <main className="flex-1 lg:pr-64 pb-24 lg:pb-10">
            {/* Persistent Desktop Brand & Context Bar — Ensures Logo Visibility on Every Page */}
            <div className="no-print hidden lg:flex items-center justify-between px-8 py-3 bg-white/90 backdrop-blur-sm border-b border-[#E6DCC8] sticky top-0 z-20">
              <BrandLogo size="sm" variant="light" />
              <div className="flex items-center gap-4 text-xs">
                <span className="text-[#6B4B3A] font-medium">
                  إنتاج المذاق · المسار الحالي:{' '}
                  <strong className="text-[#3B1E10]">
                    {navItems.find((i) => i.id === activeView)?.label}
                  </strong>
                </span>
                <span className="h-4 w-px bg-[#E6DCC8]" aria-hidden="true" />
                <span className="font-semibold text-[#4A200D]">
                  {user.fullName}{' '}
                  <span className="text-[#9E1B2B]">({ROLE_AR[user.role]})</span>
                </span>
              </div>
            </div>

            <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
              {activeView === 'dashboard' && (
                <DashboardView
                  user={user}
                  onStartEvaluation={(deptId) => {
                    setEvalDeptId(deptId);
                    setEditingReportId(null);
                    setActiveView('evaluate');
                  }}
                  onOpenCorrectiveActions={() => setActiveView('actions')}
                  onOpenReports={() => setActiveView('reports')}
                />
              )}

              {activeView === 'evaluate' && (
                <EvaluateDepartmentView
                  user={user}
                  initialDepartmentId={evalDeptId}
                  editingReportId={editingReportId}
                  onDoneEditing={() => {
                    setEditingReportId(null);
                    setEvalDeptId(undefined);
                  }}
                  onReportSubmitted={() => {
                    setEditingReportId(null);
                  }}
                />
              )}

              {activeView === 'reports' && (
                <ReportsAnalyticsView
                  user={user}
                  onEditReport={(reportId) => {
                    setEditingReportId(reportId);
                    setActiveView('evaluate');
                  }}
                  onCreateCorrectiveActionFromReport={(report) => {
                    setPrefillActionReport(report);
                    setActiveView('actions');
                  }}
                />
              )}

              {activeView === 'actions' && (
                <CorrectiveActionsView
                  user={user}
                  prefillFromReport={prefillActionReport}
                  onClearPrefill={() => setPrefillActionReport(null)}
                />
              )}

              {activeView === 'admin' && user.role === 'admin' && <AdminSettingsView />}
            </div>
          </main>

          {/* Mobile Bottom Tab Navigation */}
          <nav
            className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#E6DCC8] pb-safe shadow-lg"
            aria-label="التنقل الرئيسي"
          >
            <div
              className={`grid ${
                navItems.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
              } h-16 items-center`}
            >
              {navItems.map((item) => {
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'evaluate') {
                        setEvalDeptId(undefined);
                        setEditingReportId(null);
                      }
                      setActiveView(item.id);
                    }}
                    className={`relative flex flex-col items-center justify-center gap-1 h-full px-1 transition ${
                      active ? 'text-[#9E1B2B] font-bold' : 'text-[#6B4B3A]'
                    }`}
                  >
                    {active && (
                      <span
                        className="absolute top-0 inset-x-3 h-0.5 rounded-b-full bg-[#C88A1E]"
                        aria-hidden="true"
                      />
                    )}
                    {item.icon}
                    <span className="text-[10px] leading-tight truncate max-w-full">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      )}
    </AppErrorBoundary>
  );
}
