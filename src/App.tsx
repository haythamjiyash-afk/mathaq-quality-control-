import React, { useEffect, useRef, useState } from 'react';
import {
  Award,
  Bell,
  CheckCheck,
  ClipboardCheck,
  Factory,
  FileBarChart2,
  FileText,
  Home,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreHorizontal,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type { AuthUser, DashboardData, EvaluationReport, UserRole } from '../shared/types';
import { AdminSettingsView, type AdminTab } from './components/AdminSettingsView';
import { BrandLogo } from './components/BrandLogo';
import { CorrectiveActionsView } from './components/CorrectiveActionsView';
import { DashboardView } from './components/DashboardView';
import { EmployeeEvaluationView } from './components/EmployeeEvaluationView';
import { EmployeeIncentivesView } from './components/EmployeeIncentivesView';
import { EmployeeManagementView } from './components/EmployeeManagementView';
import { EmployeeReportsView } from './components/EmployeeReportsView';
import { EvaluateDepartmentView } from './components/EvaluateDepartmentView';
import { FoodSafetyQualityView } from './components/FoodSafetyQualityView';
import { LoginView } from './components/LoginView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProductionPlanningView } from './components/ProductionPlanningView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReportsAnalyticsView } from './components/ReportsAnalyticsView';
import { SplashScreen } from './components/SplashScreen';
import { apiRequest, fetchAuthStatus, setAuthToken } from './lib/api';
import {
  markAllEvaluationsAsRead,
  markEvaluationAsRead,
  subscribeToEvaluations,
  type SupervisorEvaluationRecord,
} from './services/evaluationSync';

export interface EmployeeEvaluationActionPrefill {
  employeeEvaluationId: number;
  evaluationNumber: string;
  employeeName: string;
  employeeCode: string;
  departmentId: number;
  supervisorName: string;
  workDate: string;
  problemDescription: string;
}

type NavView =
  | 'home'
  | 'dashboard'
  | 'production_planning'
  | 'food_safety'
  | 'evaluate'
  | 'reports'
  | 'actions'
  | 'emp_evaluate'
  | 'emp_reports'
  | 'emp_incentives'
  | 'employees'
  | 'admin';

export interface ScopedAuthUser extends AuthUser {
  assignedSections?: string[];
  displayName?: string;
}

const ROLE_AR: Record<UserRole, string> = {
  admin: 'مدير النظام',
  production_manager: 'مسؤول الإنتاج',
  supervisor: 'مشرف قسم',
  hr: 'الموارد البشرية',
};

const SECTION_SCOPE_STORAGE_KEY = 'mathaq_user_section_scopes_v1';

function normalizeArabicToken(value: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ');
}

function formatRelativeTime(timestampMs: number): string {
  if (!timestampMs || timestampMs <= 0) return 'سابقاً';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `منذ ${diffMin} د`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `منذ ${diffHours} س`;
  const diffDays = Math.floor(diffHours / 24);
  return `منذ ${diffDays} ي`;
}

const DEFAULT_USER_SECTIONS: Record<string, string[]> = {
  // هيثم جياش
  haitham_j: [
    'المضغوط والشواية',
    'الفحم والمضبي',
    'البروست والبيتزا',
    'تجميع الأرز',
  ],
  haytham_jayash: [
    'المضغوط والشواية',
    'الفحم والمضبي',
    'البروست والبيتزا',
    'تجميع الأرز',
  ],
  'haytham.jayash': [
    'المضغوط والشواية',
    'الفحم والمضبي',
    'البروست والبيتزا',
    'تجميع الأرز',
  ],
  'هيثم جياش': [
    'المضغوط والشواية',
    'الفحم والمضبي',
    'البروست والبيتزا',
    'تجميع الأرز',
  ],
  'هيثم احمد محمد جياش': [
    'المضغوط والشواية',
    'الفحم والمضبي',
    'البروست والبيتزا',
    'تجميع الأرز',
  ],

  // أكرم الجرادي / الحرادي
  akram: [
    'السفري',
    'المحروقات',
    'العصائر',
  ],
  akram_aljaradi: [
    'السفري',
    'المحروقات',
    'العصائر',
  ],
  'akram.aljaradi': [
    'السفري',
    'المحروقات',
    'العصائر',
  ],
  'أكرم الجرادي': [
    'السفري',
    'المحروقات',
    'العصائر',
  ],
  'اكرم الجرادي': [
    'السفري',
    'المحروقات',
    'العصائر',
  ],
  'اكرم الحرادى': [
    'السفري',
    'المحروقات',
    'العصائر',
  ],
  'أكرم الحرادي': [
    'السفري',
    'المحروقات',
    'العصائر',
  ],

  // هيثم عيسى
  haitham_e: [
    'الأرز والدجاج والسخان',
    'اللحوم',
    'فرن الخبز',
    'تقطيع الدجاج',
    'تقطيع الخضار',
    'الإدامات',
    'تغذية الموظفين',
    'المطبخ المركزي',
  ],
  haytham_essa: [
    'الأرز والدجاج والسخان',
    'اللحوم',
    'فرن الخبز',
    'تقطيع الدجاج',
    'تقطيع الخضار',
    'الإدامات',
    'تغذية الموظفين',
    'المطبخ المركزي',
  ],
  'haytham.essa': [
    'الأرز والدجاج والسخان',
    'اللحوم',
    'فرن الخبز',
    'تقطيع الدجاج',
    'تقطيع الخضار',
    'الإدامات',
    'تغذية الموظفين',
    'المطبخ المركزي',
  ],
  'هيثم عيسى': [
    'الأرز والدجاج والسخان',
    'اللحوم',
    'فرن الخبز',
    'تقطيع الدجاج',
    'تقطيع الخضار',
    'الإدامات',
    'تغذية الموظفين',
    'المطبخ المركزي',
  ],

  // حسام المحيا
  husam: [
    'التجميع الحار المحلي',
    'التجميع البارد المحلي',
    'تجميع العوائل',
    'الحلويات',
  ],
  hussam_almahya: [
    'التجميع الحار المحلي',
    'التجميع البارد المحلي',
    'تجميع العوائل',
    'الحلويات',
  ],
  'hussam.almahya': [
    'التجميع الحار المحلي',
    'التجميع البارد المحلي',
    'تجميع العوائل',
    'الحلويات',
  ],
  'حسام المحيا': [
    'التجميع الحار المحلي',
    'التجميع البارد المحلي',
    'تجميع العوائل',
    'الحلويات',
  ],
};

function readStoredScopes(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(SECTION_SCOPE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function attachUserSectionScope(rawUser: AuthUser): ScopedAuthUser {
  const userWithSections = rawUser as ScopedAuthUser;
  if (rawUser.role === 'admin' || rawUser.role === 'production_manager' || rawUser.role === 'hr') {
    return { ...userWithSections, assignedSections: [] };
  }

  if (Array.isArray((userWithSections as any)?.departmentNames)) {
    const serverSections = Array.from(
      new Set((userWithSections as any).departmentNames)
    ).filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    return {
      ...userWithSections,
      assignedSections: serverSections,
    };
  }

  const candidateKeys = [
    userWithSections.username,
    userWithSections.fullName,
    userWithSections.displayName,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => normalizeArabicToken(v));

  const storedScopes = readStoredScopes();
  let storedSections: string[] = [];
  for (const [k, list] of Object.entries(storedScopes)) {
    if (candidateKeys.includes(normalizeArabicToken(k)) && Array.isArray(list)) {
      storedSections = [...storedSections, ...list];
    }
  }

  let defaultSections: string[] = [];
  for (const [k, list] of Object.entries(DEFAULT_USER_SECTIONS)) {
    if (candidateKeys.includes(normalizeArabicToken(k)) && Array.isArray(list)) {
      defaultSections = [...defaultSections, ...list];
    }
  }

  const fromUserProp: string[] = Array.isArray(userWithSections.assignedSections)
    ? userWithSections.assignedSections
    : [];

  const merged = Array.from(
    new Set([...fromUserProp, ...storedSections, ...defaultSections])
  ).filter((s) => typeof s === 'string' && s.trim().length > 0);

  return {
    ...userWithSections,
    assignedSections: merged,
  };
}

function ChangePasswordDialog({
  isOpen,
  onClose,
  userName,
}: {
  isOpen: boolean;
  onClose: () => void;
  userName: string;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!isOpen) return null;

  const inputType = showPasswords ? 'text' : 'password';

  const handleClose = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPasswords(false);
    setError(null);
    setSuccess(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const trimmedNew = newPassword.trim();
    if (trimmedNew.length < 6) {
      setError('يجب أن تكون كلمة المرور الجديدة 6 أحرف على الأقل');
      return;
    }
    if (currentPassword === trimmedNew) {
      setError('اختر كلمة مرور جديدة مختلفة عن كلمة المرور الحالية');
      return;
    }
    if (trimmedNew !== confirmPassword.trim()) {
      setError('تأكيد كلمة المرور الجديدة غير متطابق');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok?: boolean; message?: string }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({
            currentPassword,
            newPassword: trimmedNew,
          }),
        }
      );

      setSuccess(res?.message || 'تم تحديث كلمة المرور بنجاح');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setError(err?.message || 'تعذر تغيير كلمة المرور، تحقق من كلمة المرور الحالية');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#FFFDF7] border-2 border-[#E2B24E] shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-gradient-to-r from-[#8F1523] to-[#570912] text-white flex items-center justify-between border-b border-[#E2B24E]/50">
          <div>
            <h2 className="text-base font-extrabold text-[#F7D070]">تغيير كلمة المرور</h2>
            <p className="text-[11px] text-[#FAF0DC]/85 mt-0.5">الحساب: {userName}</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="إغلاق نافذة تغيير كلمة المرور"
            className="p-1.5 rounded-lg text-[#FAF3E3]/80 hover:bg-white/10 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5 text-[#3A1C0E]">
          <div>
            <label className="block text-xs font-bold mb-1">كلمة المرور الحالية</label>
            <input
              type={inputType}
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-xl border border-[#DFC086] bg-white px-3 py-2 text-sm focus:border-[#8E1422] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold mb-1">كلمة المرور الجديدة (6 أحرف فأكثر)</label>
            <input
              type={inputType}
              required
              minLength={6}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-xl border border-[#DFC086] bg-white px-3 py-2 text-sm focus:border-[#8E1422] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold mb-1">تأكيد كلمة المرور الجديدة</label>
            <input
              type={inputType}
              required
              minLength={6}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded-xl border border-[#DFC086] bg-white px-3 py-2 text-sm focus:border-[#8E1422] focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-[#5E3A24] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showPasswords}
              onChange={(e) => setShowPasswords(e.target.checked)}
              className="rounded border-[#DFC086] text-[#8E1422]"
            />
            إظهار كلمات المرور أثناء الكتابة
          </label>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-bold text-red-700">
              {error}
            </div>
          )}

          {success && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-bold text-emerald-800">
              {success}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-xl border border-[#DFC086] bg-[#FAF3E3] px-4 py-2 text-xs font-bold text-[#5E3A24] hover:bg-[#F3E5C8] transition"
            >
              إغلاق
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-gradient-to-b from-[#A31929] to-[#6E0D18] border border-[#E5B856]/60 px-5 py-2 text-xs font-extrabold text-white hover:brightness-105 disabled:opacity-60 transition"
            >
              {submitting ? 'جاري الحفظ...' : 'حفظ كلمة المرور'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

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
        <div className="min-h-screen bg-[#FAF3E3] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#FFFDF7] rounded-2xl border border-[#E5C992] p-6 text-center space-y-4 shadow-sm">
            <h2 className="text-lg font-bold text-[#8E1422]">تعذر عرض هذه الشاشة</h2>
            <p className="text-xs text-[#5E3A24] break-words">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
                window.location.reload();
              }}
              className="w-full rounded-xl bg-gradient-to-b from-[#A61B2B] to-[#6E0D18] py-2.5 text-sm font-semibold text-white hover:brightness-105 transition"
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
  const [needsCredentialRecovery, setNeedsCredentialRecovery] = useState(false);
  const [accounts, setAccounts] = useState<
    Array<{ username: string; fullName: string; role: UserRole }>
  >([]);
  const [user, setUser] = useState<ScopedAuthUser | null>(null);
  const [authServerError, setAuthServerError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<NavView>('home');
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTab>('departments');
  const [evalDeptId, setEvalDeptId] = useState<number | undefined>(undefined);
  const [editingReportId, setEditingReportId] = useState<number | null>(null);
  const [prefillActionReport, setPrefillActionReport] = useState<EvaluationReport | null>(null);
  const [prefillEmployeeAction, setPrefillEmployeeAction] =
    useState<EmployeeEvaluationActionPrefill | null>(null);
  const [homeDashboard, setHomeDashboard] = useState<DashboardData | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);

  const canViewNotifications = Boolean(
    user && user.role !== 'supervisor' && user.role !== 'hr'
  );
  const [evaluationsFeed, setEvaluationsFeed] = useState<SupervisorEvaluationRecord[]>([]);
  const [showNotificationsDrawer, setShowNotificationsDrawer] = useState(false);
  const [liveToast, setLiveToast] = useState<SupervisorEvaluationRecord | null>(null);
  const knownIdsRef = useRef<Set<string>>(new Set());

  const checkSession = async () => {
    setInitializing(true);
    setAuthServerError(null);
    try {
      const statusRes = await fetchAuthStatus();
      setBootstrapped(statusRes.bootstrapped);
      setNeedsCredentialRecovery(Boolean(statusRes.needsCredentialRecovery));
      setAccounts(statusRes.accounts);

      if (statusRes.dbReady === false) {
        setUser(null);
        setAuthServerError(
          'تعذر التحقق من سلامة قاعدة البيانات الحالية. تم إيقاف الدخول لحماية البيانات، يرجى مراجعة مدير النظام أو استعادة النسخة الاحتياطية.'
        );
        return;
      }

      if (statusRes.needsCredentialRecovery) {
        setUser(null);
        return;
      }

      try {
        const meRes = await apiRequest<{ user?: AuthUser }>('/api/auth/me');
        setUser(meRes?.user ? attachUserSectionScope(meRes.user) : null);
      } catch (meErr: any) {
        setUser(null);
        // Only treat 401/403 as a normal unauthenticated/expired session.
        // Network failures or 5xx errors should be surfaced instead of looking like first-time setup.
        const status = typeof meErr?.status === 'number' ? meErr.status : 0;
        if (status !== 401 && status !== 403) {
          setAuthServerError(
            meErr?.message ||
              'تعذر التحقق من الجلسة الحالية بسبب مشكلة في الخادم، يرجى إعادة المحاولة.'
          );
        }
      }
    } catch (err: any) {
      setUser(null);
      setAccounts([]);
      setBootstrapped(true);
      setNeedsCredentialRecovery(false);
      setAuthServerError(
        err?.message || 'تعذر الاتصال بخادم المصادقة، يرجى التحقق من تشغيل خادم الإنتاج والمحاولة مرة أخرى.'
      );
    } finally {
      setInitializing(false);
    }
  };

  useEffect(() => {
    checkSession();
  }, []);

  useEffect(() => {
    if (!user || activeView !== 'home') return;
    let cancelled = false;
    apiRequest<DashboardData>('/api/dashboard')
      .then((res) => {
        if (!cancelled) {
          setHomeDashboard(res);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHomeDashboard(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user, activeView]);

  useEffect(() => {
    if (!canViewNotifications) {
      setEvaluationsFeed([]);
      setLiveToast(null);
      setShowNotificationsDrawer(false);
      knownIdsRef.current = new Set();
      return;
    }

    let isFirstSnapshot = true;

    const unsubscribe = subscribeToEvaluations(
      (records) => {
        setEvaluationsFeed(records);

        if (isFirstSnapshot) {
          isFirstSnapshot = false;
          knownIdsRef.current = new Set(records.map((r) => r.id));
          return;
        }

        const newlyArrived = records.filter((item) => !knownIdsRef.current.has(item.id));
        records.forEach((item) => knownIdsRef.current.add(item.id));

        if (newlyArrived.length > 0) {
          const latest = newlyArrived[0];
          const currentActor = normalizeArabicToken(user?.fullName || user?.username || '');
          const sender = normalizeArabicToken(latest.supervisorName || '');
          if (!currentActor || sender !== currentActor) {
            setLiveToast(latest);
          }
        }
      },
      (err) => {
        console.warn('Firestore real-time subscription notice:', err.message);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [canViewNotifications, user]);

  useEffect(() => {
    if (!liveToast) return;
    const timer = window.setTimeout(() => {
      setLiveToast(null);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [liveToast]);

  const unreadEvaluations = canViewNotifications
    ? evaluationsFeed.filter((item) => !item.isRead)
    : [];
  const unreadCount = unreadEvaluations.length;

  const handleMarkSingleAsRead = async (id: string) => {
    if (!canViewNotifications) return;
    try {
      await markEvaluationAsRead(id);
    } catch (err) {
      console.error('Failed to mark evaluation as read:', err);
    }
  };

  const handleMarkAllAsRead = async () => {
    if (!canViewNotifications) return;
    const ids = unreadEvaluations.map((item) => item.id);
    if (ids.length === 0) return;
    try {
      await markAllEvaluationsAsRead(ids);
    } catch (err) {
      console.error('Failed to mark all evaluations as read:', err);
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    } finally {
      setAuthToken(null);
      setUser(null);
      setHomeDashboard(null);
      setPrefillActionReport(null);
      setPrefillEmployeeAction(null);
      setShowMoreMenu(false);
      setShowNotificationsDrawer(false);
      setShowChangePasswordModal(false);
      setActiveView('home');
      await checkSession();
    }
  };

  const navigateTo = (view: NavView) => {
    if (view === 'admin' && user?.role !== 'admin') {
      setShowMoreMenu(false);
      setShowNotificationsDrawer(false);
      setActiveView('home');
      return;
    }
    if (view === 'emp_incentives' && user?.role === 'supervisor') {
      setShowMoreMenu(false);
      setActiveView('emp_evaluate');
      return;
    }
    if (
      user?.role === 'hr' &&
      ['dashboard', 'production_planning', 'evaluate', 'reports', 'actions', 'emp_evaluate'].includes(view)
    ) {
      setShowMoreMenu(false);
      setActiveView('emp_incentives');
      return;
    }
    if (view === 'admin') {
      setAdminInitialTab('departments');
    }
    if (view === 'evaluate') {
      setEvalDeptId(undefined);
      setEditingReportId(null);
    }
    setShowMoreMenu(false);
    setShowMobileSidebar(false);
    setShowNotificationsDrawer(false);
    setActiveView(view);
  };

  const desktopNavItems: Array<{ id: NavView; label: string; icon: React.ReactNode }> =
    user?.role === 'hr'
      ? [
          { id: 'home', label: 'الرئيسية', icon: <Home className="w-5 h-5" /> },
          { id: 'emp_incentives', label: 'ترشيح الموظفين للحوافز', icon: <Award className="w-5 h-5" /> },
          { id: 'emp_reports', label: 'تقارير الموظفين', icon: <FileBarChart2 className="w-5 h-5" /> },
          { id: 'employees', label: 'بيانات الموظفين', icon: <Users className="w-5 h-5" /> },
        ]
      : [
          { id: 'home', label: 'الرئيسية', icon: <Home className="w-5 h-5" /> },
          { id: 'dashboard', label: 'لوحة التحكم', icon: <LayoutDashboard className="w-5 h-5" /> },
          { id: 'production_planning', label: 'تخطيط الإنتاج اليومي', icon: <Factory className="w-5 h-5" /> },
          { id: 'food_safety', label: 'سلامة الغذاء والجودة', icon: <ShieldCheck className="w-5 h-5" /> },
          { id: 'emp_evaluate', label: 'تقييم الموظفين اليومي', icon: <UserCheck className="w-5 h-5" /> },
          {
            id: 'employees',
            label: user?.role === 'admin' ? 'إدارة الموظفين' : 'بيانات الموظفين',
            icon: <Users className="w-5 h-5" />,
          },
          { id: 'reports', label: 'التقارير والتحليلات', icon: <FileText className="w-5 h-5" /> },
          { id: 'emp_reports', label: 'تقارير الموظفين', icon: <FileBarChart2 className="w-5 h-5" /> },
          ...(user?.role === 'admin' || user?.role === 'production_manager'
            ? [{ id: 'emp_incentives' as NavView, label: 'ترشيح الموظفين للحوافز', icon: <Award className="w-5 h-5" /> }]
            : []),
          { id: 'actions', label: 'الإجراءات التصحيحية', icon: <Wrench className="w-5 h-5" /> },
          { id: 'evaluate', label: 'تقييم الأقسام (أرشيف قديم)', icon: <ClipboardCheck className="w-5 h-5" /> },
        ];

  if (user?.role === 'admin') {
    desktopNavItems.push({
      id: 'admin',
      label: 'الإعدادات',
      icon: <Settings className="w-5 h-5" />,
    });
  }

  const scopedSectionsLabel =
    user && user.role === 'supervisor' && user.assignedSections && user.assignedSections.length > 0
      ? user.assignedSections.join(' · ')
      : null;

  return (
    <AppErrorBoundary>
      <SplashScreen />
      <OfflineIndicator />

      {initializing ? (
        <div className="min-h-screen flex items-center justify-center bg-[#FAF3E3] text-sm font-semibold text-[#5E3A24]">
          جاري التحقق من الجلسة والاتصال بالخادم...
        </div>
      ) : !user ? (
        <LoginView
          bootstrapped={bootstrapped}
          needsCredentialRecovery={needsCredentialRecovery}
          accounts={accounts}
          serverError={authServerError}
          onRetryServerCheck={checkSession}
          onAuthenticated={(u) => {
            const scopedUser = attachUserSectionScope(u);
            setUser(scopedUser);
            setActiveView(
              scopedUser.role === 'supervisor'
                ? 'emp_evaluate'
                : scopedUser.role === 'hr'
                  ? 'emp_incentives'
                  : 'home'
            );
          }}
        />
      ) : (
        <div className="min-h-screen bg-[#FAF3E3] text-[#3A1C0E] flex flex-col lg:flex-row print:block print:min-h-0 print:bg-white">
          <ChangePasswordDialog
            isOpen={showChangePasswordModal}
            onClose={() => setShowChangePasswordModal(false)}
            userName={user.fullName}
          />

          {/* تنبيه وصول تقييم جديد لحظياً (لغير المشرفين فقط) */}
          {canViewNotifications && liveToast && (
            <div className="no-print fixed top-16 lg:top-16 left-4 right-4 sm:left-auto sm:right-6 sm:w-96 z-50 bg-[#3A1214] text-[#FAF3E3] border-2 border-[#E5B856] rounded-2xl p-3.5 shadow-2xl flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="text-[11px] font-bold text-[#F7D070]">
                  تقييم جديد ورد الآن · {liveToast.department}
                </div>
                <div className="text-xs font-semibold text-white truncate">
                  بواسطة: {liveToast.supervisorName} — النتيجة: {liveToast.score}
                </div>
                {liveToast.notes && (
                  <div className="text-[11px] text-[#FAF0DC]/85 line-clamp-2">
                    {liveToast.notes}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    handleMarkSingleAsRead(liveToast.id);
                    setLiveToast(null);
                    setShowNotificationsDrawer(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#E5B856] text-[#3A1214] text-[11px] font-extrabold hover:brightness-105 transition"
                >
                  عرض
                </button>
                <button
                  type="button"
                  onClick={() => setLiveToast(null)}
                  aria-label="إغلاق التنبيه"
                  className="p-1 rounded-lg text-[#FAF3E3]/75 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Desktop Right Sidebar */}
          <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:right-0 bg-[#3A1214] text-[#FAF3E3] border-l border-[#D8A33E]/35 z-30 shadow-xl">
            <div className="p-5 border-b border-[#D8A33E]/25">
              <BrandLogo size="md" variant="dark" />
            </div>

            <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto">
              {desktopNavItems.map((item) => {
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition whitespace-nowrap ${
                      active
                        ? 'bg-gradient-to-r from-[#9E1726] to-[#6E0D18] text-[#F7D070] border border-[#E5B856]/50 shadow-sm'
                        : 'text-[#FAF3E3]/85 hover:bg-[#541A1D] hover:text-[#F7D070]'
                    }`}
                  >
                    <span className={active ? 'text-[#F7D070]' : 'text-[#D8A33E]'}>{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setShowChangePasswordModal(true)}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition whitespace-nowrap text-[#FAF3E3]/85 hover:bg-[#541A1D] hover:text-[#F7D070]"
              >
                <KeyRound className="w-5 h-5 text-[#D8A33E]" />
                <span>تغيير كلمة المرور</span>
              </button>

              {canViewNotifications && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowNotificationsDrawer((prev) => !prev);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition whitespace-nowrap ${
                    showNotificationsDrawer
                      ? 'bg-gradient-to-r from-[#9E1726] to-[#6E0D18] text-[#F7D070] border border-[#E5B856]/50 shadow-sm'
                      : 'text-[#FAF3E3]/85 hover:bg-[#541A1D] hover:text-[#F7D070]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Bell className="w-5 h-5 text-[#D8A33E]" />
                    <span>الإشعارات الفورية</span>
                  </span>
                  {unreadCount > 0 && (
                    <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#E11D48] text-white text-[11px] font-bold flex items-center justify-center">
                      {unreadCount}
                    </span>
                  )}
                </button>
              )}
            </nav>

            <div className="p-4 border-t border-[#D8A33E]/25 bg-[#290B0D]/70 space-y-3">
              <PWAInstallButton darkSurface />
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#FAF3E3] truncate">{user.fullName}</div>
                  <div className="text-[11px] text-[#E5B856]">{ROLE_AR[user.role]}</div>
                  {scopedSectionsLabel && (
                    <div className="text-[10px] text-[#F3E2C1]/85 truncate mt-0.5">
                      أقسامك: {scopedSectionsLabel}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="تسجيل الخروج"
                  className="p-2 rounded-lg text-[#E6DCC8]/80 hover:bg-[#9E1726] hover:text-white transition"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          </aside>

          {/* Mobile & Tablet Slide-Over Sidebar Drawer */}
          {showMobileSidebar && (
            <div className="no-print lg:hidden fixed inset-0 z-50 flex">
              <div
                className="fixed inset-0 bg-black/55 backdrop-blur-xs"
                onClick={() => setShowMobileSidebar(false)}
              />
              <aside className="relative z-10 w-72 max-w-[85vw] bg-[#3A1214] text-[#FAF3E3] border-l border-[#D8A33E]/35 flex flex-col shadow-2xl h-full">
                <div className="p-4 border-b border-[#D8A33E]/25 flex items-center justify-between gap-2">
                  <BrandLogo size="sm" variant="dark" />
                  <button
                    type="button"
                    onClick={() => setShowMobileSidebar(false)}
                    aria-label="إغلاق القائمة الجانبية"
                    className="p-1.5 rounded-lg text-[#FAF3E3]/80 hover:bg-[#541A1D]"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <nav className="flex-1 p-3 space-y-1.5 overflow-y-auto">
                  {desktopNavItems.map((item) => {
                    const active = activeView === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigateTo(item.id)}
                        className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition whitespace-nowrap ${
                          active
                            ? 'bg-gradient-to-r from-[#9E1726] to-[#6E0D18] text-[#F7D070] border border-[#E5B856]/50 shadow-sm'
                            : 'text-[#FAF3E3]/85 hover:bg-[#541A1D] hover:text-[#F7D070]'
                        }`}
                      >
                        <span className={active ? 'text-[#F7D070]' : 'text-[#D8A33E]'}>{item.icon}</span>
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </nav>

                <div className="p-4 border-t border-[#D8A33E]/25 bg-[#290B0D]/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#FAF3E3] truncate">{user.fullName}</div>
                    <div className="text-[11px] text-[#E5B856]">{ROLE_AR[user.role]}</div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    title="تسجيل الخروج"
                    className="p-2 rounded-lg text-[#E6DCC8]/80 hover:bg-[#9E1726] hover:text-white transition"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              </aside>
            </div>
          )}

          {/* Mobile Top Header */}
          <header className="no-print lg:hidden sticky top-0 z-30 bg-[#FBF6EA]/95 backdrop-blur-md border-b border-[#E5C992]/70 pt-safe shadow-sm">
            <div className="px-3.5 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowNotificationsDrawer(false);
                    setShowMobileSidebar(true);
                  }}
                  aria-label="فتح القائمة الجانبية"
                  className="flex items-center gap-1 rounded-full bg-gradient-to-b from-[#8E1422] to-[#570912] px-3 py-1.5 text-xs font-bold text-white border border-[#D8A33E]/60 shadow"
                >
                  <Menu className="w-3.5 h-3.5 text-[#F7D070]" />
                  <span>القائمة</span>
                </button>
                {user.role === 'admin' ? (
                  <button
                    type="button"
                    onClick={() => navigateTo('admin')}
                    className="hidden sm:flex items-center gap-1.5 rounded-full bg-gradient-to-b from-[#8E1422] to-[#570912] px-3 py-1.5 text-xs font-bold text-white border border-[#D8A33E]/60 shadow"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#F7D070]" />
                    <span>الإعدادات</span>
                  </button>
                ) : (
                  <div className="hidden sm:flex items-center gap-1.5">
                    <PWAInstallButton compact />
                  </div>
                )}
              </div>

              <div className="flex flex-col items-center leading-tight">
                <BrandLogo size="sm" variant="light" showSubtitle={false} />
                <span className="text-[10px] font-semibold text-[#8E1422]">
                  طعم أصيل .. بجودة عالية
                </span>
              </div>

              <button
                type="button"
                onClick={() => navigateTo('home')}
                className="flex items-center gap-2 rounded-full bg-gradient-to-b from-[#8E1422] to-[#570912] px-3 py-1 text-right text-white border border-[#D8A33E]/60 shadow"
              >
                <div className="leading-tight">
                  <div className="text-[10px] text-[#F7D070]">مرحباً بك</div>
                  <div className="text-xs font-bold truncate max-w-[82px]">{user.fullName}</div>
                </div>
              </button>
            </div>
          </header>

          {/* Main Workspace Content */}
          <main className="flex-1 lg:pr-64 pb-24 lg:pb-10 print:pr-0 print:pb-0">
            <div className="no-print hidden lg:flex items-center justify-between px-8 py-3 bg-[#FFFDF7]/95 backdrop-blur-sm border-b border-[#E5C992] sticky top-0 z-20">
              <BrandLogo size="sm" variant="light" />
              <div className="flex items-center gap-4 text-xs">
                <span className="text-[#5E3A24] font-medium">
                  إنتاج المذاق · المسار الحالي:{' '}
                  <strong className="text-[#3A1214]">
                    {desktopNavItems.find((i) => i.id === activeView)?.label}
                  </strong>
                </span>
                <span className="h-4 w-px bg-[#E5C992]" aria-hidden="true" />
                <span className="font-semibold text-[#3A1214]">
                  {user.fullName}{' '}
                  <span className="text-[#8E1422]">
                    ({ROLE_AR[user.role]}
                    {scopedSectionsLabel ? ` — ${scopedSectionsLabel}` : ''})
                  </span>
                </span>
              </div>
            </div>

            <div className={activeView === 'home' ? 'w-full' : 'max-w-7xl mx-auto p-4 sm:p-6 lg:p-8 print:max-w-none print:p-0'}>
              {activeView === 'home' && (
                <div className="max-w-xl mx-auto px-4 pt-3 pb-6 space-y-4">
                  <section className="relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#8F1523] via-[#6C0E19] to-[#46070E] text-white border-2 border-[#E2B24E] shadow-lg p-5">
                    <div className="relative z-10 flex items-start justify-between gap-3">
                      <div className="space-y-2 flex-1">
                        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                          إنتاج المذاق
                        </h1>
                        <p className="text-sm sm:text-base font-bold text-[#F7D070] leading-snug">
                          بجودة فريق الإنتاج في مطاعم المذاق اليمني
                        </p>
                        <p className="text-xs text-[#FAF0DC]/90 leading-relaxed max-w-sm">
                          منصة متكاملة لفريق الإنتاج في شركة مطاعم المذاق اليمني لمتابعة جودة الأداء اليومي، بالالتزام، النظافة، وسرعة الإنجاز.
                        </p>
                        {scopedSectionsLabel && (
                          <div className="inline-block rounded-lg bg-[#2A060A]/70 border border-[#F7D070]/45 px-2.5 py-1 text-[11px] font-bold text-[#F7D070]">
                            الأقسام المخصصة لحسابك: {scopedSectionsLabel}
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 w-14 h-14 rounded-2xl bg-gradient-to-b from-[#F9DC8B] to-[#C68A22] p-0.5 shadow-md">
                        <div className="w-full h-full rounded-[14px] bg-gradient-to-b from-[#B31B2C] to-[#6E0D18] flex items-center justify-center border border-[#FFF2C6]/60">
                          <span className="text-xl font-black text-[#F9DC8B]">✓</span>
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {user.role !== 'hr' && (
                      <>
                        <button
                          type="button"
                          onClick={() => navigateTo('emp_evaluate')}
                          className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                        >
                          <UserCheck className="w-7 h-7 text-[#8E1422]" />
                          <div className="space-y-0.5">
                            <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                              تقييم الموظفين اليومي
                            </div>
                            <div className="text-[10px] text-[#6E4B35] leading-tight">
                              الحضور والتقييم الأساسي
                            </div>
                          </div>
                          <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                            ‹
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => navigateTo('reports')}
                          className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                        >
                          <FileText className="w-7 h-7 text-[#8E1422]" />
                          <div className="space-y-0.5">
                            <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                              التقارير والتحليلات
                            </div>
                            <div className="text-[10px] text-[#6E4B35] leading-tight">
                              أداء الموظفين والأقسام والمنشأة
                            </div>
                          </div>
                          <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                            ‹
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => navigateTo('evaluate')}
                          className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B]/80 p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                        >
                          <ClipboardCheck className="w-7 h-7 text-[#8E1422]/80" />
                          <div className="space-y-0.5">
                            <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                              تقييم الأقسام (أرشيف)
                            </div>
                            <div className="text-[10px] text-[#6E4B35] leading-tight">
                              مسار ثانوي للأرشيف القديم
                            </div>
                          </div>
                          <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                            ‹
                          </span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => navigateTo('emp_reports')}
                      className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                    >
                      <FileBarChart2 className="w-7 h-7 text-[#8E1422]" />
                      <div className="space-y-0.5">
                        <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                          تقارير الموظفين
                        </div>
                        <div className="text-[10px] text-[#6E4B35] leading-tight">
                          يومي وأسبوعي وشهري
                        </div>
                      </div>
                      <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                        ‹
                      </span>
                    </button>

                    {(user.role === 'admin' || user.role === 'production_manager' || user.role === 'hr') && (
                      <button
                        type="button"
                        onClick={() => navigateTo('emp_incentives')}
                        className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                      >
                        <Award className="w-7 h-7 text-[#8E1422]" />
                        <div className="space-y-0.5">
                          <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                            ترشيح الحوافز
                          </div>
                          <div className="text-[10px] text-[#6E4B35] leading-tight">
                            كشف ومراجعات الحوافز
                          </div>
                        </div>
                        <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                          ‹
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => navigateTo('employees')}
                      className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                    >
                      <Users className="w-7 h-7 text-[#8E1422]" />
                      <div className="space-y-0.5">
                        <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                          {user.role === 'admin' ? 'إدارة الموظفين' : 'بيانات الموظفين'}
                        </div>
                        <div className="text-[10px] text-[#6E4B35] leading-tight">
                          {user.role === 'admin'
                            ? 'إضافة وتعديل ونقل وإيقاف'
                            : 'سجل الموظفين والتنقلات'}
                        </div>
                      </div>
                      <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                        ‹
                      </span>
                    </button>

                    {user.role !== 'hr' && (
                      <>
                        <button
                          type="button"
                          onClick={() => navigateTo('production_planning')}
                          className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                        >
                          <Factory className="w-7 h-7 text-[#8E1422]" />
                          <div className="space-y-0.5">
                            <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                              تخطيط الإنتاج اليومي
                            </div>
                            <div className="text-[10px] text-[#6E4B35] leading-tight">
                              المستهدف والفعلي والانحراف
                            </div>
                          </div>
                          <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                            ‹
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => navigateTo('food_safety')}
                          className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                        >
                          <ShieldCheck className="w-7 h-7 text-[#8E1422]" />
                          <div className="space-y-0.5">
                            <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                              سلامة الغذاء والجودة
                            </div>
                            <div className="text-[10px] text-[#6E4B35] leading-tight">
                              الحرارة والنظافة والمخالفات
                            </div>
                          </div>
                          <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                            ‹
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => navigateTo('dashboard')}
                          className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] p-3 text-center shadow-sm hover:border-[#C88A1E] transition flex flex-col items-center justify-between gap-2"
                        >
                          <LayoutDashboard className="w-7 h-7 text-[#8E1422]" />
                          <div className="space-y-0.5">
                            <div className="text-xs font-extrabold text-[#3A1214] leading-tight">
                              لوحة التحكم
                            </div>
                            <div className="text-[10px] text-[#6E4B35] leading-tight">
                              نظرة شاملة على الأداء
                            </div>
                          </div>
                          <span className="w-6 h-6 rounded-full bg-[#6E0D18] text-[#F7D070] text-xs font-bold flex items-center justify-center">
                            ‹
                          </span>
                        </button>
                      </>
                    )}
                  </section>

                  <section className="rounded-2xl bg-gradient-to-b from-[#FFFDF8] to-[#F8EED8] border border-[#E6C78B] px-2 py-3.5 shadow-sm grid grid-cols-3 divide-x divide-x-reverse divide-[#E2C285] text-center">
                    <div className="px-2">
                      <div className="text-lg font-extrabold text-[#8E1422]">
                        {user.role === 'supervisor'
                          ? homeDashboard?.kpis.totalActiveDepartments ?? user.assignedSections?.length ?? 0
                          : homeDashboard
                            ? homeDashboard.kpis.totalActiveDepartments
                            : '—'}
                      </div>
                      <div className="text-[11px] font-semibold text-[#5E3A24]">
                        {user.role === 'supervisor' ? 'أقسامك المسندة' : 'قسماً تشغيلياً'}
                      </div>
                    </div>
                    <div className="px-2">
                      <div className="text-lg font-extrabold text-[#8E1422]">
                        {homeDashboard ? homeDashboard.kpis.submittedReportsCount : '—'}
                      </div>
                      <div className="text-[11px] font-semibold text-[#5E3A24]">تقييمات الموظفين</div>
                    </div>
                    <div className="px-2">
                      <div className="text-lg font-extrabold text-[#8E1422]">
                        {homeDashboard?.kpis.facilityAveragePercentage !== null &&
                        homeDashboard?.kpis.facilityAveragePercentage !== undefined
                          ? `${homeDashboard.kpis.facilityAveragePercentage}%`
                          : '—'}
                      </div>
                      <div className="text-[11px] font-semibold text-[#5E3A24]">متوسط الأداء الفعلي</div>
                    </div>
                  </section>

                  <section className="rounded-2xl bg-gradient-to-r from-[#F9EED6] via-[#FFFDF8] to-[#F9EED6] border border-[#E6C78B] px-4 py-2.5 text-center shadow-sm">
                    <div className="text-sm font-extrabold text-[#8E1422]">
                      معاً .. نحو التميز والجودة
                    </div>
                    <div className="text-[11px] text-[#6E4B35]">
                      لأن جودة العمل سر نجاحنا
                    </div>
                  </section>

                  <button
                    type="button"
                    onClick={() =>
                      navigateTo(user.role === 'hr' ? 'emp_incentives' : 'emp_evaluate')
                    }
                    className="w-full rounded-full bg-gradient-to-b from-[#A31929] via-[#7E101D] to-[#560811] text-white border-2 border-[#E5B856] py-3 px-6 shadow-md hover:brightness-105 active:scale-[0.99] transition flex items-center justify-center gap-3"
                  >
                    <span className="w-7 h-7 rounded-full bg-white text-[#7E101D] font-black text-sm flex items-center justify-center">
                      ‹
                    </span>
                    <span className="text-right leading-tight">
                      <span className="block text-base font-extrabold">
                        {user.role === 'hr' ? 'مراجعة ترشيحات الحوافز' : 'إبدأ تقييم الموظفين الآن'}
                      </span>
                      <span className="block text-[11px] text-[#F7D070]">بخطوات بسيطة وسريعة</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowChangePasswordModal(true)}
                    className="w-full rounded-2xl bg-[#FFFDF8] hover:bg-[#FDF5E4] text-[#3A1214] border border-[#E2B24E] py-2.5 px-4 shadow-sm transition flex items-center justify-center gap-2 text-xs font-extrabold"
                  >
                    <KeyRound className="w-4 h-4 text-[#8E1422]" />
                    <span>تغيير كلمة المرور الخاصة بحسابي</span>
                  </button>
                </div>
              )}

              {activeView === 'dashboard' && user.role !== 'hr' && (
                <DashboardView
                  user={user}
                  onStartEvaluation={(deptId) => {
                    setEvalDeptId(deptId);
                    setEditingReportId(null);
                    setActiveView('emp_evaluate');
                  }}
                  onOpenCorrectiveActions={() => setActiveView('actions')}
                  onOpenReports={() => setActiveView('reports')}
                />
              )}

              {activeView === 'production_planning' && user.role !== 'hr' && (
                <ProductionPlanningView
                  user={user}
                  onOpenProductSettings={
                    user.role === 'admin'
                      ? () => {
                          setAdminInitialTab('products');
                          setActiveView('admin');
                        }
                      : undefined
                  }
                />
              )}

              {activeView === 'food_safety' && user.role !== 'hr' && (
                <FoodSafetyQualityView
                  user={user}
                  onOpenFoodSafetySettings={
                    user.role === 'admin'
                      ? () => {
                          setAdminInitialTab('food_safety');
                          setActiveView('admin');
                        }
                      : undefined
                  }
                  onOpenCorrectiveActions={() => setActiveView('actions')}
                />
              )}

              {activeView === 'evaluate' && user.role !== 'hr' && (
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

              {activeView === 'reports' && user.role !== 'hr' && (
                <ReportsAnalyticsView
                  user={user}
                  onEditReport={(reportId) => {
                    setEditingReportId(reportId);
                    setActiveView('evaluate');
                  }}
                  onCreateCorrectiveActionFromReport={(report) => {
                    setPrefillEmployeeAction(null);
                    setPrefillActionReport(report);
                    setActiveView('actions');
                  }}
                />
              )}

              {activeView === 'actions' && user.role !== 'hr' && (
                <CorrectiveActionsView
                  user={user}
                  prefillFromReport={prefillActionReport}
                  prefillFromEmployeeEvaluation={prefillEmployeeAction}
                  onClearPrefill={() => {
                    setPrefillActionReport(null);
                    setPrefillEmployeeAction(null);
                  }}
                />
              )}

              {activeView === 'emp_evaluate' && user.role !== 'hr' && (
                <EmployeeEvaluationView
                  user={user}
                  initialDepartmentId={evalDeptId}
                  onCreateCorrectiveAction={(prefill) => {
                    setPrefillActionReport(null);
                    setPrefillEmployeeAction(prefill);
                    setActiveView('actions');
                  }}
                />
              )}

              {activeView === 'emp_reports' && (
                <EmployeeReportsView
                  user={user}
                  onCreateCorrectiveAction={(prefill) => {
                    setPrefillActionReport(null);
                    setPrefillEmployeeAction(prefill);
                    setActiveView('actions');
                  }}
                />
              )}

              {activeView === 'emp_incentives' && user.role !== 'supervisor' && (
                <EmployeeIncentivesView user={user} />
              )}

              {activeView === 'employees' && <EmployeeManagementView user={user} />}

              {activeView === 'admin' && user.role === 'admin' && (
                <AdminSettingsView user={user} initialTab={adminInitialTab} />
              )}
            </div>
          </main>

          {/* قائمة الإشعارات الفورية المزامنة مع Firestore (لغير المشرفين فقط) */}
          {canViewNotifications && showNotificationsDrawer && (
            <div className="no-print fixed inset-x-0 bottom-16 lg:bottom-auto lg:top-16 lg:left-6 lg:right-auto z-50 px-4 lg:px-0 pb-2">
              <div className="w-full sm:max-w-md lg:w-96 bg-[#FFFDF7] border-2 border-[#E5C992] rounded-2xl shadow-2xl overflow-hidden">
                <div className="px-4 py-3 bg-[#3A1214] text-[#FAF3E3] flex items-center justify-between gap-2 border-b border-[#D8A33E]/30">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-[#F7D070]" />
                    <span className="text-xs font-extrabold">الإشعارات الفورية</span>
                    {unreadCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[#E11D48] text-white text-[10px] font-bold">
                        {unreadCount} جديد
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllAsRead}
                        className="flex items-center gap-1 text-[11px] font-bold text-[#F7D070] hover:underline"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>قراءة الكل</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowNotificationsDrawer(false)}
                      aria-label="إغلاق الإشعارات"
                      className="p-1 rounded-lg text-[#FAF3E3]/75 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-[#EFE0C0]">
                  {evaluationsFeed.length === 0 ? (
                    <div className="p-6 text-center text-xs font-semibold text-[#6E4B35]">
                      لا توجد تقييمات متزامنة حتى الآن. أي تقييم يرسله المشرفون سيظهر هنا فوراً.
                    </div>
                  ) : (
                    evaluationsFeed.map((item) => (
                      <div
                        key={item.id}
                        className={`p-3.5 transition flex items-start justify-between gap-3 ${
                          item.isRead ? 'bg-[#FFFDF7]' : 'bg-[#FDF4DF]'
                        }`}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-extrabold text-[#8E1422] truncate">
                              {item.department}
                            </span>
                            {!item.isRead && (
                              <span className="w-2 h-2 rounded-full bg-[#E11D48] shrink-0" />
                            )}
                          </div>
                          <div className="text-xs font-semibold text-[#3A1214]">
                            المشرف: {item.supervisorName} · الدرجة: <strong>{item.score}</strong>
                          </div>
                          {item.notes && (
                            <div className="text-[11px] text-[#5E3A24] line-clamp-2">
                              {item.notes}
                            </div>
                          )}
                          <div className="text-[10px] text-[#7A563E]">
                            {formatRelativeTime(item.createdAtMs)}
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          {!item.isRead && (
                            <button
                              type="button"
                              onClick={() => handleMarkSingleAsRead(item.id)}
                              className="px-2 py-1 rounded-lg bg-[#8E1422] text-white text-[10px] font-bold hover:brightness-105 transition"
                            >
                              تم الاطلاع
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (!item.isRead) {
                                handleMarkSingleAsRead(item.id);
                              }
                              navigateTo('reports');
                            }}
                            className="text-[10px] font-bold text-[#6E4B35] hover:text-[#8E1422] underline"
                          >
                            التقارير
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Extra Options Drawer for Mobile "المزيد" Tab */}
          {showMoreMenu && (
            <div className="no-print lg:hidden fixed inset-x-0 bottom-16 z-40 px-4 pb-2">
              <div className="bg-[#FFFDF7] border border-[#E5C992] rounded-2xl shadow-xl p-3 space-y-1.5 max-h-[70vh] overflow-y-auto">
                {user.role !== 'hr' && (
                  <>
                    <button
                      type="button"
                      onClick={() => navigateTo('production_planning')}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                    >
                      <span>تخطيط الإنتاج اليومي</span>
                      <Factory className="w-4 h-4 text-[#8E1422]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTo('food_safety')}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                    >
                      <span>سلامة الغذاء والجودة</span>
                      <ShieldCheck className="w-4 h-4 text-[#8E1422]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTo('emp_evaluate')}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                    >
                      <span>تقييم الموظفين اليومي</span>
                      <UserCheck className="w-4 h-4 text-[#8E1422]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTo('dashboard')}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                    >
                      <span>لوحة التحكم</span>
                      <LayoutDashboard className="w-4 h-4 text-[#8E1422]" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => navigateTo('emp_reports')}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                >
                  <span>تقارير الموظفين</span>
                  <FileBarChart2 className="w-4 h-4 text-[#8E1422]" />
                </button>
                {(user.role === 'admin' || user.role === 'production_manager' || user.role === 'hr') && (
                  <button
                    type="button"
                    onClick={() => navigateTo('emp_incentives')}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                  >
                    <span>ترشيح الموظفين للحوافز</span>
                    <Award className="w-4 h-4 text-[#8E1422]" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigateTo('employees')}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                >
                  <span>{user.role === 'admin' ? 'إدارة الموظفين' : 'بيانات الموظفين'}</span>
                  <Users className="w-4 h-4 text-[#8E1422]" />
                </button>
                {user.role !== 'hr' && (
                  <button
                    type="button"
                    onClick={() => navigateTo('actions')}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                  >
                    <span>الإجراءات التصحيحية</span>
                    <Wrench className="w-4 h-4 text-[#8E1422]" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowChangePasswordModal(true);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                >
                  <span>تغيير كلمة المرور</span>
                  <KeyRound className="w-4 h-4 text-[#8E1422]" />
                </button>
                {user.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => navigateTo('admin')}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#3A1214] hover:bg-[#FAF3E3]"
                  >
                    <span>إدارة النظام</span>
                    <Settings className="w-4 h-4 text-[#8E1422]" />
                  </button>
                )}
                <div className="px-2 py-1">
                  <PWAInstallButton />
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold text-[#9E1726] hover:bg-[#FDF2F3]"
                >
                  <span>تسجيل الخروج</span>
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Mobile Bottom Navigation Bar */}
          <nav
            className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-gradient-to-b from-[#6A0C16] to-[#3A050B] text-[#FAF3E3] border-t border-[#D8A33E]/45 pb-safe shadow-2xl"
            aria-label="التنقل الرئيسي"
          >
            <div
              className={`grid ${
                canViewNotifications ? 'grid-cols-4' : 'grid-cols-3'
              } h-16 items-center`}
            >
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className={`relative flex flex-col items-center justify-center gap-1 h-full px-1 transition ${
                  activeView === 'home' ? 'text-[#F7D070] font-bold' : 'text-[#FAF3E3]/80'
                }`}
              >
                <Home className="w-5 h-5" />
                <span className="text-[11px] leading-tight">الرئيسية</span>
                {activeView === 'home' && (
                  <span className="w-12 h-0.5 rounded-full bg-[#F7D070]" />
                )}
              </button>

              {canViewNotifications && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowNotificationsDrawer((prev) => !prev);
                  }}
                  className={`relative flex flex-col items-center justify-center gap-1 h-full px-1 transition ${
                    showNotificationsDrawer ? 'text-[#F7D070] font-bold' : 'text-[#FAF3E3]/80'
                  }`}
                >
                  <span className="relative">
                    <Bell className="w-5 h-5" />
                    {unreadCount > 0 && (
                      <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#E11D48] text-white text-[10px] font-bold flex items-center justify-center">
                        {unreadCount}
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] leading-tight">الإشعارات</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateTo(user.role === 'hr' ? 'emp_incentives' : 'reports')}
                className={`relative flex flex-col items-center justify-center gap-1 h-full px-1 transition ${
                  (user.role === 'hr' ? activeView === 'emp_incentives' : activeView === 'reports')
                    ? 'text-[#F7D070] font-bold'
                    : 'text-[#FAF3E3]/80'
                }`}
              >
                <FileText className="w-5 h-5" />
                <span className="text-[11px] leading-tight">
                  {user.role === 'hr' ? 'الحوافز' : 'تقارير سابقة'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowNotificationsDrawer(false);
                  setShowMoreMenu((prev) => !prev);
                }}
                className={`relative flex flex-col items-center justify-center gap-1 h-full px-1 transition ${
                  showMoreMenu || activeView === 'dashboard' || activeView === 'admin'
                    ? 'text-[#F7D070] font-bold'
                    : 'text-[#FAF3E3]/80'
                }`}
              >
                <MoreHorizontal className="w-5 h-5" />
                <span className="text-[11px] leading-tight">المزيد</span>
              </button>
            </div>
          </nav>
        </div>
      )}
    </AppErrorBoundary>
  );
}
