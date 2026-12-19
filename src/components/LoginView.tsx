import React, { useMemo, useState } from 'react';
import { ChevronDown, Eye, EyeOff, Lock, ShieldCheck, User } from 'lucide-react';
import type { AuthUser, UserRole } from '../../shared/types';
import chefKitchenBg from '../assets/images/login_yemeni_chef_kitchen_1796580014639.jpg';
import {
  bootstrapWithServer,
  isStrictBackendAuth,
  loginWithServer,
  SERVER_UNREACHABLE_AUTH_MESSAGE,
  setAuthToken,
} from '../lib/api';
import { PWAInstallButton } from './PWAInstallButton';

interface AccountOption {
  username: string;
  fullName: string;
  role: UserRole;
  defaultPin?: string;
}

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مدير النظام',
  production_manager: 'مسؤول الإنتاج',
  supervisor: 'مشرف قسم',
  hr: 'الموارد البشرية',
};

const DEV_STORAGE_KEYS =
  typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV
    ? {
        bootstrapped: 'mathaq_static_bootstrapped_v1',
        credentials: 'mathaq_static_credentials_v1',
      }
    : {
        bootstrapped: '',
        credentials: '',
      };

function resolveNumericUserId(username: string): number {
  const key = username.trim().toLowerCase().replace(/_/g, '.');
  const knownIds: Record<string, number> = {
    admin: 1,
    'haytham.jayash': 2,
    'akram.aljaradi': 3,
    'haytham.essa': 4,
    'hussam.almahya': 5,
    'production.manager': 6,
    hr: 7,
  };
  if (knownIds[key]) return knownIds[key];
  let hash = 100;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) % 100000;
  }
  return Math.max(10, hash);
}

// قائمة الحسابات التشغيلية الافتراضية لبيئة التطوير فقط عند غياب الخادم
const DEV_BUILTIN_ACCOUNTS: AccountOption[] =
  typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV
    ? [
        { username: 'admin', fullName: 'مدير النظام', role: 'admin', defaultPin: '202600' },
        { username: 'production_manager', fullName: 'مسؤول الإنتاج', role: 'production_manager', defaultPin: '202601' },
        { username: 'hr', fullName: 'الموارد البشرية', role: 'hr', defaultPin: '202602' },
        { username: 'haytham.jayash', fullName: 'هيثم جياش', role: 'supervisor', defaultPin: '1001' },
        { username: 'akram.aljaradi', fullName: 'أكرم الجرادي', role: 'supervisor', defaultPin: '2002' },
        { username: 'haytham.essa', fullName: 'هيثم عيسى', role: 'supervisor', defaultPin: '3003' },
        { username: 'hussam.almahya', fullName: 'حسام المحيا', role: 'supervisor', defaultPin: '4004' },
      ]
    : [];

interface LoginViewProps {
  bootstrapped: boolean;
  needsCredentialRecovery?: boolean;
  accounts: AccountOption[];
  serverError?: string | null;
  onRetryServerCheck?: () => Promise<void> | void;
  onAuthenticated: (user: AuthUser) => void;
}

const CANONICAL_ACCOUNT_ALIAS: Record<string, string> = {
  admin: 'admin',
  production: 'production_manager',
  'production.manager': 'production_manager',
  hr: 'hr',
  hr_manager: 'hr',
  'hr.manager': 'hr',
  haitham_j: 'haytham.jayash',
  'haitham.j': 'haytham.jayash',
  'haytham.jayash': 'haytham.jayash',
  akram: 'akram.aljaradi',
  'akram.aljaradi': 'akram.aljaradi',
  haitham_e: 'haytham.essa',
  'haitham.e': 'haytham.essa',
  'haytham.essa': 'haytham.essa',
  husam: 'hussam.almahya',
  'hussam.almahya': 'hussam.almahya',
};

function normalizeAccountKey(u: string): string {
  const dotted = u.trim().toLowerCase().replace(/_/g, '.');
  return CANONICAL_ACCOUNT_ALIAS[u.trim().toLowerCase()] || CANONICAL_ACCOUNT_ALIAS[dotted] || dotted;
}

export const LoginView: React.FC<LoginViewProps> = ({
  bootstrapped,
  needsCredentialRecovery = false,
  accounts,
  serverError = null,
  onRetryServerCheck,
  onAuthenticated,
}) => {
  const isStaticBootstrapped = bootstrapped;
  const strictBackend = isStrictBackendAuth();

  const isAdminAccess = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('admin') === '1';
  }, []);

  const mergedAccounts: AccountOption[] = useMemo(() => {
    const map = new Map<string, AccountOption>();
    if (typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV) {
      for (const acc of DEV_BUILTIN_ACCOUNTS) {
        map.set(normalizeAccountKey(acc.username), acc);
      }
    }
    for (const acc of accounts) {
      const key = normalizeAccountKey(acc.username);
      const existing = map.get(key);
      map.set(key, {
        ...existing,
        ...acc,
        username: acc.username || existing?.username || '',
        role: acc.role || existing?.role || 'supervisor',
        defaultPin:
          typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV
            ? existing?.defaultPin
            : undefined,
      });
    }
    return Array.from(map.values());
  }, [accounts]);

  // إخفاء حساب admin عن قائمة المشرفين إلا عند الدخول بوضع الإدارة (?admin=1)
  const visibleAccounts = useMemo(() => {
    if (isAdminAccess) return mergedAccounts;
    return mergedAccounts.filter(
      (acc) => acc.role !== 'admin' && acc.username.toLowerCase() !== 'admin'
    );
  }, [mergedAccounts, isAdminAccess]);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [manualMode, setManualMode] = useState(isAdminAccess);
  const [adminPassword, setAdminPassword] = useState('');
  const [teamPassword, setTeamPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bgFailed, setBgFailed] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const getStoredCredentials = (): Record<string, string> => {
    if (!DEV_STORAGE_KEYS.credentials) return {};
    try {
      const raw = localStorage.getItem(DEV_STORAGE_KEYS.credentials);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (strictBackend && serverError) {
      setError(serverError);
      return;
    }
    if (adminPassword.trim().length < 6) {
      setError('يجب أن تكون كلمة مرور الإدارة 6 أحرف على الأقل');
      return;
    }
    setLoading(true);
    try {
      const adminPass = adminPassword.trim();
      const sharedTeamPass = teamPassword.trim();

      const serverResult = await bootstrapWithServer(adminPass, sharedTeamPass || undefined);
      if (serverResult.mode === 'server') {
        onAuthenticated(serverResult.user);
        return;
      }

      if (typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV) {
        const creds: Record<string, string> = { admin: adminPass };

        for (const acc of mergedAccounts) {
          if (acc.role === 'admin') {
            creds[acc.username] = adminPass;
          } else {
            creds[acc.username] = sharedTeamPass || acc.defaultPin || '1234';
          }
        }

        if (DEV_STORAGE_KEYS.credentials && DEV_STORAGE_KEYS.bootstrapped) {
          localStorage.setItem(DEV_STORAGE_KEYS.credentials, JSON.stringify(creds));
          localStorage.setItem(DEV_STORAGE_KEYS.bootstrapped, 'true');
        }

        const adminAccount = mergedAccounts.find((a) => a.role === 'admin') || mergedAccounts[0];
        const adminNumericId = resolveNumericUserId(adminAccount.username);
        const user: AuthUser = {
          id: adminNumericId,
          username: adminAccount.username,
          fullName: adminAccount.fullName,
          role: adminAccount.role,
          supervisorId: adminAccount.role === 'supervisor' ? adminNumericId : null,
          isActive: true,
        };

        setAuthToken(`static-session-${user.username}`);
        onAuthenticated(user);
        return;
      }

      setError(SERVER_UNREACHABLE_AUTH_MESSAGE);
    } catch (err: any) {
      setError(err?.message || 'تعذر تفعيل إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (strictBackend && serverError) {
      setError(serverError);
      return;
    }
    if (!username.trim()) {
      setError('يرجى اختيار اسم المستخدم أولاً');
      return;
    }
    if (!password.trim()) {
      setError('يرجى إدخال رمز الدخول الخاص بك');
      return;
    }

    setLoading(true);
    try {
      const cleanUser = username.trim();
      const cleanPass = password.trim();

      const serverResult = await loginWithServer(cleanUser, cleanPass);
      if (serverResult.mode === 'server') {
        onAuthenticated(serverResult.user);
        return;
      }

      if (typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV) {
        const normalizeKey = (u: string) => normalizeAccountKey(u);
        const creds = getStoredCredentials();

        let storedUserRecord: any = null;
        try {
          const rawStore = localStorage.getItem('mathaq_local_api_store_v1');
          if (rawStore) {
            const parsedStore = JSON.parse(rawStore);
            const storedUsers = Array.isArray(parsedStore?.['/api/admin/users'])
              ? parsedStore['/api/admin/users']
              : [];
            storedUserRecord = storedUsers.find(
              (u: any) => normalizeKey(String(u?.username || '')) === normalizeKey(cleanUser)
            );
          }
        } catch {
          // ignore storage parse error
        }

        if (storedUserRecord && (storedUserRecord.isActive === false || storedUserRecord.active === false)) {
          setError('هذا الحساب موقوف حالياً، يرجى مراجعة مدير النظام');
          setLoading(false);
          return;
        }

        const matchedAccount = mergedAccounts.find(
          (a) => normalizeKey(a.username) === normalizeKey(cleanUser)
        );
        const accountKey = storedUserRecord?.username || matchedAccount?.username || cleanUser;

        const expectedPassword =
          creds[accountKey] ||
          creds[cleanUser] ||
          matchedAccount?.defaultPin;

        if (expectedPassword) {
          if (expectedPassword !== cleanPass) {
            setError('رمز الدخول غير صحيح، تأكد من الرمز وحاول مرة أخرى');
            setLoading(false);
            return;
          }
          if (!creds[accountKey] && DEV_STORAGE_KEYS.credentials) {
            creds[accountKey] = expectedPassword;
            localStorage.setItem(DEV_STORAGE_KEYS.credentials, JSON.stringify(creds));
          }
        } else {
          setError('الحساب غير مسجل أو رمز الدخول غير صحيح');
          setLoading(false);
          return;
        }

        const role: UserRole =
          storedUserRecord?.role ||
          matchedAccount?.role ||
          (accountKey.toLowerCase() === 'admin' ? 'admin' : 'supervisor');
        const fullName = storedUserRecord?.fullName || matchedAccount?.fullName || cleanUser;

        const numericId = Number(storedUserRecord?.id) || resolveNumericUserId(accountKey);
        const user: AuthUser = {
          id: numericId,
          username: accountKey,
          fullName,
          role,
          supervisorId:
            storedUserRecord?.supervisorId !== undefined
              ? storedUserRecord.supervisorId
              : role === 'supervisor'
                ? numericId
                : null,
          isActive: true,
        };

        setAuthToken(`static-session-${user.username}`);
        onAuthenticated(user);
        return;
      }

      setError(SERVER_UNREACHABLE_AUTH_MESSAGE);
    } catch (err: any) {
      setError(err?.message || 'فشل تسجيل الدخول إلى إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col justify-between overflow-hidden bg-gradient-to-b from-[#EFE3CC] via-[#DEC396] to-[#5E361E] text-[#2A140B]">
      {/* Full-Bleed Sunlit Kitchen & Chef Scene */}
      <div aria-hidden="true" className="absolute inset-0 z-0">
        {!bgFailed && (
          <img
            src={chefKitchenBg}
            alt="مطبخ مطاعم المذاق اليمني"
            referrerPolicy="no-referrer"
            onError={() => setBgFailed(true)}
            className="w-full h-full object-cover object-center lg:object-[70%_center] scale-[1.01]"
          />
        )}
        {/* Soft Atmospheric Contrast Veil */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#F5EFE2]/78 via-[#F2E9D8]/32 to-[#241309]/72" />
        <div className="hidden lg:block absolute inset-0 bg-gradient-to-r from-[#241309]/10 via-transparent to-[#F5EFE2]/65" />
      </div>

      {/* Subtle Top-Left Install Trigger */}
      <div className="relative z-20 flex items-center justify-end px-4 pt-3 min-h-[44px]">
        <PWAInstallButton compact />
      </div>

      {/* Centered Vertical Stack */}
      <main className="relative z-10 flex-1 flex items-center justify-center lg:justify-start px-4 py-4 lg:pr-[10%] xl:pr-[14%]">
        <div className="w-full max-w-[385px] flex flex-col items-center">
          {/* Square Rounded Brand Emblem Card */}
          <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-[22px] bg-[#F4F1E0]/95 border border-[#DFCEAE] shadow-xl shadow-[#3B1E10]/20 p-2 flex items-center justify-center backdrop-blur-xs">
            {!logoFailed ? (
              <img
                src={`${import.meta.env.BASE_URL}logo-mathaq.png`}
                alt="شعار المذاق اليمني — Al Mathaq AL yemeni"
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="w-full h-full object-contain"
              />
            ) : (
              <svg
                viewBox="0 0 180 130"
                className="w-full h-full"
                aria-label="شعار المذاق اليمني"
                role="img"
              >
                <path d="M52 54 C52 24, 128 24, 128 54 Z" fill="#D61C24" />
                <path d="M84 26 L80 18 L100 18 L96 26 Z" fill="#D61C24" />
                <path d="M46 58 C68 53, 108 53, 134 57 L134 74 L46 74 Z" fill="#F28C00" />
                <path
                  d="M36 74 L144 74 C149 74, 151 79, 145 82 L136 85 L131 104 L49 104 L44 85 L35 82 C29 79, 31 74, 36 74 Z"
                  fill="#4D4A48"
                />
                <text
                  x="90"
                  y="117"
                  textAnchor="middle"
                  fill="#D61C24"
                  fontSize="13"
                  fontWeight="800"
                >
                  المذاق اليمني
                </text>
              </svg>
            )}
          </div>

          {/* Subtitle Line Directly Below Emblem */}
          <p className="mt-3 text-[13px] sm:text-sm font-bold text-[#2B170C] text-center drop-shadow-[0_1px_2px_rgba(255,250,240,0.9)]">
            إنتاج المذاق · فريق الإنتاج والرقابة التشغيلية
          </p>

          {/* Frosted Glass Login Card */}
          <div className="mt-3.5 w-full rounded-[24px] bg-[#F7F2E7]/82 backdrop-blur-md border border-white/75 shadow-2xl shadow-[#241208]/25 px-5 py-6 sm:px-6 sm:py-7">
            {strictBackend && serverError ? (
              <div className="space-y-4 text-center">
                <h1 className="text-xl font-extrabold font-display text-[#2A140B]">
                  تسجيل الدخول
                </h1>
                <div className="rounded-xl border border-red-200 bg-red-50/95 px-3.5 py-3 text-xs font-semibold text-red-800 leading-relaxed">
                  {serverError}
                </div>
                {onRetryServerCheck && (
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      onRetryServerCheck();
                    }}
                    className="w-full min-h-[46px] rounded-xl bg-[#761622] hover:bg-[#5E1019] active:scale-[0.99] py-3 text-sm font-bold text-[#FFF9EE] shadow-md shadow-[#5E1019]/25 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C88A1E]"
                  >
                    إعادة فحص الاتصال بالخادم
                  </button>
                )}
              </div>
            ) : needsCredentialRecovery ? (
              <div className="space-y-4 text-center">
                <h1 className="text-xl font-extrabold font-display text-[#2A140B]">
                  يلزم استعادة قاعدة البيانات
                </h1>
                <div className="rounded-xl border border-amber-300 bg-amber-50/95 px-3.5 py-3 text-xs font-semibold text-amber-900 leading-relaxed">
                  تم رصد نقص في بيانات اعتماد الحسابات داخل قاعدة البيانات الحالية. تم إيقاف شاشة
                  الإعداد الأولي لحماية البيانات والحسابات من الاستبدال؛ يرجى استعادة النسخة
                  الاحتياطية السليمة أو مراجعة مدير النظام.
                </div>
                {onRetryServerCheck && (
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      onRetryServerCheck();
                    }}
                    className="w-full min-h-[46px] rounded-xl bg-[#761622] hover:bg-[#5E1019] active:scale-[0.99] py-3 text-sm font-bold text-[#FFF9EE] shadow-md shadow-[#5E1019]/25 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C88A1E]"
                  >
                    إعادة فحص حالة الخادم
                  </button>
                )}
              </div>
            ) : !isStaticBootstrapped ? (
              <form onSubmit={handleBootstrap} className="space-y-4">
                <div className="text-center space-y-1">
                  <div className="inline-flex items-center justify-center gap-1.5 text-xs font-bold text-[#761622]">
                    <ShieldCheck className="w-4 h-4 text-[#C68B20]" />
                    <span>التشغيل الأول للنظام</span>
                  </div>
                  <h1 className="text-lg sm:text-xl font-extrabold font-display text-[#2A140B]">
                    إعداد رموز الدخول الأولية
                  </h1>
                  <p className="text-xs text-[#5E4130] leading-relaxed">
                    عيّن رمز دخول مدير النظام، ويمكنك ترك رمز المشرفين فارغاً لاعتماد الرمز الخاص
                    بكل مشرف.
                  </p>
                </div>

                {error && (
                  <div className="rounded-xl border border-red-200 bg-red-50/95 px-3.5 py-2.5 text-xs font-semibold text-red-800 text-center">
                    {error}
                  </div>
                )}

                <div className="relative">
                  <Lock className="w-4 h-4 text-[#7C5A46] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="رمز دخول مدير النظام (6 أحرف+)"
                    required
                    minLength={6}
                    className="w-full min-h-[46px] rounded-xl border border-[#DFD2BC] bg-white/80 pr-10 pl-11 py-2.5 text-sm text-[#2A140B] placeholder:text-[#7E6755] focus:border-[#761622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#C88A1E]/35 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute left-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#6A4A38] hover:text-[#2A140B] rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#761622]"
                    aria-label="إظهار أو إخفاء رمز الدخول"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                <div className="relative">
                  <User className="w-4 h-4 text-[#7C5A46] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={teamPassword}
                    onChange={(e) => setTeamPassword(e.target.value)}
                    placeholder="رمز موحد للمشرفين (اختياري)"
                    className="w-full min-h-[46px] rounded-xl border border-[#DFD2BC] bg-white/80 pr-10 pl-3.5 py-2.5 text-sm text-[#2A140B] placeholder:text-[#7E6755] focus:border-[#761622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#C88A1E]/35 transition"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[46px] rounded-xl bg-[#761622] hover:bg-[#5E1019] active:scale-[0.99] py-3 text-sm font-bold text-[#FFF9EE] shadow-md shadow-[#5E1019]/25 transition disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C88A1E]"
                >
                  {loading ? 'جاري التفعيل...' : 'تفعيل النظام والدخول'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-3.5">
                <h1 className="text-xl font-extrabold font-display text-[#2A140B] text-center mb-4">
                  تسجيل الدخول
                </h1>

                {error && (
                  <div className="rounded-xl border border-red-200 bg-red-50/95 px-3.5 py-2.5 text-xs font-semibold text-red-800 text-center">
                    {error}
                  </div>
                )}

                {/* Username Field: Quick Select or Manual Text Input */}
                {visibleAccounts.length > 0 && !manualMode ? (
                  <div className="relative">
                    <User className="w-4 h-4 text-[#7C5A46] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      aria-label="اسم المستخدم"
                      value={
                        visibleAccounts.some((acc) => acc.username === username) ? username : ''
                      }
                      onChange={(e) => {
                        setUsername(e.target.value);
                        setPassword('');
                        setError(null);
                      }}
                      className={`w-full min-h-[46px] appearance-none rounded-xl border border-[#DFD2BC] bg-white/80 pr-10 pl-9 py-2.5 text-sm font-medium focus:border-[#761622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#C88A1E]/35 transition ${
                        username ? 'text-[#2A140B]' : 'text-[#7E6755]'
                      }`}
                    >
                      <option value="">اسم المستخدم</option>
                      {visibleAccounts.map((acc) => (
                        <option key={acc.username} value={acc.username} className="text-[#2A140B]">
                          {acc.fullName} ({ROLE_LABELS[acc.role]})
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-[#7C5A46] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                ) : (
                  <div className="relative">
                    <User className="w-4 h-4 text-[#7C5A46] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      aria-label="اسم المستخدم"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                      dir="rtl"
                      placeholder="اسم المستخدم"
                      className="w-full min-h-[46px] rounded-xl border border-[#DFD2BC] bg-white/80 pr-10 pl-3.5 py-2.5 text-sm text-[#2A140B] placeholder:text-[#7E6755] focus:border-[#761622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#C88A1E]/35 transition"
                    />
                  </div>
                )}

                {/* Password / PIN Field */}
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#7C5A46] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    aria-label="رمز الدخول"
                    inputMode="numeric"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder="رمز الدخول"
                    className="w-full min-h-[46px] rounded-xl border border-[#DFD2BC] bg-white/80 pr-10 pl-11 py-2.5 text-sm text-[#2A140B] placeholder:text-[#7E6755] focus:border-[#761622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#C88A1E]/35 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute left-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#6A4A38] hover:text-[#2A140B] rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#761622]"
                    aria-label="إظهار أو إخفاء رمز الدخول"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {/* Primary Submit Button */}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[46px] rounded-xl bg-[#761622] hover:bg-[#5E1019] active:scale-[0.99] py-3 text-sm font-bold text-[#FFF9EE] shadow-md shadow-[#5E1019]/25 transition disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C88A1E]"
                >
                  {loading ? 'جاري التحقق...' : 'الدخول'}
                </button>

                {/* Switch between dropdown & manual username */}
                {visibleAccounts.length > 0 && (
                  <div className="pt-0.5 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setManualMode((prev) => !prev);
                        setError(null);
                      }}
                      className="text-[11px] font-semibold text-[#5E4130] hover:text-[#761622] transition py-1 px-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#761622]"
                    >
                      {manualMode ? 'العودة للاختيار من القائمة' : 'دخول باسم مستخدم مخصص'}
                    </button>
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      </main>

      {/* Bottom Copyright & Identity Footer */}
      <footer className="relative z-10 w-full px-4 pb-5 pt-2 text-center">
        <p className="text-[11px] sm:text-xs font-semibold text-[#FAF3E6] drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)]">
          إنتاج المذاق · شركة مطاعم المذاق اليمني
        </p>
        <p className="text-[11px] font-medium text-[#EFE1C6] drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)] mt-0.5">
          بواسطة م/هيثم جياش
        </p>
      </footer>
    </div>
  );
};
