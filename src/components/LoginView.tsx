import React, { useMemo, useState } from 'react';
import { Lock, ShieldCheck, User, Eye, EyeOff, Utensils, KeyRound } from 'lucide-react';
import type { AuthUser, UserRole } from '../../shared/types';
import { setAuthToken } from '../lib/api';
import { BrandLogo } from './BrandLogo';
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
};

const STORAGE_KEYS = {
  bootstrapped: 'mathaq_static_bootstrapped_v1',
  credentials: 'mathaq_static_credentials_v1',
};

function resolveNumericUserId(username: string): number {
  const key = username.trim().toLowerCase();
  const knownIds: Record<string, number> = {
    admin: 1,
    'haytham.jayash': 2,
    haytham_jayash: 2,
    'akram.aljaradi': 3,
    akram_aljaradi: 3,
    'haytham.essa': 4,
    haytham_essa: 4,
    'hussam.almahya': 5,
    hussam_almahya: 5,
  };
  if (knownIds[key]) return knownIds[key];
  let hash = 100;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) % 100000;
  }
  return Math.max(10, hash);
}

// قائمة الحسابات التشغيلية الافتراضية برموز PIN مخصصة لكل مشرف
const BUILTIN_ACCOUNTS: AccountOption[] = [
  { username: 'admin', fullName: 'مدير النظام', role: 'admin', defaultPin: '202600' },
  { username: 'haytham.jayash', fullName: 'هيثم جياش', role: 'supervisor', defaultPin: '1001' },
  { username: 'akram.aljaradi', fullName: 'أكرم الجرادي', role: 'supervisor', defaultPin: '2002' },
  { username: 'haytham.essa', fullName: 'هيثم عيسى', role: 'supervisor', defaultPin: '3003' },
  { username: 'hussam.almahya', fullName: 'حسام المحيا', role: 'supervisor', defaultPin: '4004' },
];

interface LoginViewProps {
  bootstrapped: boolean;
  accounts: AccountOption[];
  onAuthenticated: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  bootstrapped,
  accounts,
  onAuthenticated,
}) => {
  const isStaticBootstrapped =
    bootstrapped || localStorage.getItem(STORAGE_KEYS.bootstrapped) === 'true';

  const isAdminAccess = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('admin') === '1';
  }, []);

  const mergedAccounts: AccountOption[] = useMemo(() => {
    const map = new Map<string, AccountOption>();
    for (const acc of BUILTIN_ACCOUNTS) {
      map.set(acc.username.toLowerCase(), acc);
    }
    for (const acc of accounts) {
      const key = acc.username.toLowerCase();
      const existing = map.get(key);
      map.set(key, {
        ...existing,
        ...acc,
        role: existing?.role || acc.role,
        defaultPin: existing?.defaultPin,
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

  const getStoredCredentials = (): Record<string, string> => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.credentials);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (adminPassword.trim().length < 6) {
      setError('يجب أن تكون كلمة مرور الإدارة 6 أحرف على الأقل');
      return;
    }
    setLoading(true);
    try {
      const adminPass = adminPassword.trim();
      const sharedTeamPass = teamPassword.trim();
      const creds: Record<string, string> = { admin: adminPass };

      for (const acc of mergedAccounts) {
        if (acc.role === 'admin') {
          creds[acc.username] = adminPass;
        } else {
          creds[acc.username] = sharedTeamPass || acc.defaultPin || '1234';
        }
      }

      localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(creds));
      localStorage.setItem(STORAGE_KEYS.bootstrapped, 'true');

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
    } catch (err: any) {
      setError(err?.message || 'تعذر تفعيل إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim()) {
      setError('يرجى اختيار اسمك من القائمة أولاً');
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
      const creds = getStoredCredentials();
      const matchedAccount = mergedAccounts.find(
        (a) => a.username.toLowerCase() === cleanUser.toLowerCase()
      );
      const accountKey = matchedAccount?.username || cleanUser;

      // الرمز المعتمد: المخزن محلياً إن وُجد، وإلا الرمز الافتراضي للحساب
      const expectedPassword = creds[accountKey] || matchedAccount?.defaultPin;

      if (expectedPassword) {
        if (expectedPassword !== cleanPass) {
          setError('رمز الدخول غير صحيح، تأكد من الرمز وحاول مرة أخرى');
          setLoading(false);
          return;
        }
        if (!creds[accountKey]) {
          creds[accountKey] = expectedPassword;
          localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(creds));
        }
      } else {
        // لأي حساب مخصص جديد غير مدرج في القائمة الافتراضية
        creds[accountKey] = cleanPass;
        localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(creds));
      }

      const role: UserRole =
        matchedAccount?.role || (accountKey.toLowerCase() === 'admin' ? 'admin' : 'supervisor');
      const fullName = matchedAccount?.fullName || cleanUser;

      const numericId = resolveNumericUserId(accountKey);
      const user: AuthUser = {
        id: numericId,
        username: accountKey,
        fullName,
        role,
        supervisorId: role === 'supervisor' ? numericId : null,
        isActive: true,
      };

      setAuthToken(`static-session-${user.username}`);
      onAuthenticated(user);
    } catch (err: any) {
      setError(err?.message || 'فشل تسجيل الدخول إلى إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#F6EAD2] via-[#EBD4AA] to-[#CFA363] text-[#261209]">
      {/* Warm Kitchen & Hospitality Atmospheric Layers */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 -right-24 h-96 w-96 rounded-full bg-[#D8A33E]/30 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/3 -left-24 h-80 w-80 rounded-full bg-[#7A111B]/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-28 right-1/4 h-96 w-96 rounded-full bg-[#5C2C16]/20 blur-3xl"
      />

      {/* Top Quick Install Strip */}
      <div className="relative z-10 w-full max-w-md mx-auto flex items-center justify-between px-4 pt-4">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFFDF9]/85 border border-[#D8A33E]/50 px-3 py-1 text-[11px] font-bold text-[#5C141B] shadow-xs">
          <Utensils className="w-3.5 h-3.5 text-[#C68B20]" />
          <span>شركة مطاعم المذاق اليمني</span>
        </span>
        <PWAInstallButton compact />
      </div>

      {/* Centered Showcase Login Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-6">
        <div className="w-full max-w-[430px] rounded-3xl bg-[#FFFDF9]/96 border-2 border-[#E3CFA8] shadow-2xl shadow-[#3A140A]/20 overflow-hidden backdrop-blur-xs">
          {/* Brand Header */}
          <div className="px-6 pt-7 pb-4 flex flex-col items-center text-center bg-gradient-to-b from-[#FAF3E3] to-[#FFFDF9]">
            <BrandLogo size="lg" variant="light" />
            <div className="mt-3 w-full border-t border-b border-[#E8D7B5] py-2">
              <p className="text-xs sm:text-sm font-bold text-[#2A140B]">
                إنتاج المذاق · فريق الإنتاج والرقابة التشغيلية
              </p>
            </div>
          </div>

          {/* Auth Form Body */}
          <div className="px-6 pb-7 pt-2">
            {!isStaticBootstrapped ? (
              <form onSubmit={handleBootstrap} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="text-lg font-extrabold font-display text-[#2A140B]">
                    إعداد رموز الدخول الأولية
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#8E1622]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#8E1622]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#C68B20]" />
                    <span>التشغيل الأول</span>
                  </span>
                </div>

                <p className="text-xs text-[#6A4A38] leading-relaxed">
                  يرجى تعيين رمز دخول مدير النظام، ويمكنك ترك رمز المشرفين فارغاً لاستخدام الرمز
                  الافتراضي الخاص بكل مشرف.
                </p>

                {error && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
                    {error}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                    رمز دخول مدير النظام *
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="6 أحرف أو أرقام على الأقل"
                      required
                      minLength={6}
                      className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/50 px-3.5 py-2.5 text-sm text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6A4A38] hover:text-[#2A140B]"
                      aria-label="إظهار أو إخفاء رمز الدخول"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                    رمز موحد للمشرفين (اختياري)
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={teamPassword}
                    onChange={(e) => setTeamPassword(e.target.value)}
                    placeholder="اتركه فارغاً لاعتماد الرمز الخاص بكل مشرف"
                    className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/50 px-3.5 py-2.5 text-sm text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-gradient-to-l from-[#650E17] to-[#7A111B] py-3 text-sm font-bold text-[#FFF8EA] hover:from-[#520A11] hover:to-[#660E17] border border-[#D8A33E]/45 transition disabled:opacity-60 min-h-[46px] shadow-md shadow-[#650E17]/20"
                >
                  {loading ? 'جاري التفعيل...' : 'تفعيل إنتاج المذاق والدخول'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="text-lg font-extrabold font-display text-[#2A140B]">
                    تسجيل الدخول
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF3E3] border border-[#DFC99E] px-2.5 py-0.5 text-[11px] font-bold text-[#6A4A38]">
                    <Lock className="w-3 h-3 text-[#C68B20]" />
                    <span>فريق الإنتاج</span>
                  </span>
                </div>

                {error && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
                    {error}
                  </div>
                )}

                {visibleAccounts.length > 0 && (
                  <div>
                    <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                      اختر اسمك / الحساب الوظيفي
                    </label>
                    <select
                      value={
                        visibleAccounts.some((acc) => acc.username === username) ? username : ''
                      }
                      onChange={(e) => {
                        setUsername(e.target.value);
                        setPassword('');
                        setError(null);
                      }}
                      className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/55 px-3.5 py-2.5 text-sm font-medium text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                    >
                      <option value="">-- اختر اسمك من القائمة --</option>
                      {visibleAccounts.map((acc) => (
                        <option key={acc.username} value={acc.username}>
                          {acc.fullName} — ({ROLE_LABELS[acc.role]})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {manualMode && (
                  <div>
                    <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                      اسم المستخدم
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        required
                        dir="ltr"
                        placeholder="أدخل اسم المستخدم"
                        className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/45 pl-3.5 pr-10 py-2.5 text-sm text-left font-mono-num text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                      />
                      <User className="w-4 h-4 text-[#7A111B]/75 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                    رمز الدخول الشخصي (PIN)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      inputMode="numeric"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      placeholder="أدخل رمز الدخول الخاص بك"
                      className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/45 pl-10 pr-10 py-2.5 text-sm font-mono-num tracking-wider text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                    />
                    <KeyRound className="w-4 h-4 text-[#7A111B]/75 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6A4A38] hover:text-[#2A140B]"
                      aria-label="إظهار أو إخفاء رمز الدخول"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-gradient-to-l from-[#650E17] to-[#7A111B] py-3 text-sm font-bold text-[#FFF8EA] hover:from-[#520A11] hover:to-[#660E17] border border-[#D8A33E]/45 transition disabled:opacity-60 min-h-[46px] shadow-md shadow-[#650E17]/20"
                >
                  {loading ? 'جاري التحقق...' : 'الدخول'}
                </button>

                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setManualMode((prev) => !prev);
                      setError(null);
                    }}
                    className="text-[11px] font-semibold text-[#6A4A38] hover:text-[#7A111B] underline"
                  >
                    {manualMode ? 'العودة للاختيار السريع من القائمة' : 'دخول باسم مستخدم مخصص'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </main>

      {/* Bottom Copyright & Identity Footer */}
      <footer className="relative z-10 w-full px-4 pb-5 pt-2 text-center">
        <p className="text-xs font-semibold text-[#3B190C]">
          بواسطة /هيثم جياش
        </p>
      </footer>
    </div>
  );
};
