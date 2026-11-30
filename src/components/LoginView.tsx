import React, { useState } from 'react';
import { Lock, ShieldCheck, UserCheck, Eye, EyeOff, Sparkles, Utensils } from 'lucide-react';
import type { AuthUser, UserRole } from '../../shared/types';
import { setAuthToken } from '../lib/api';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface AccountOption {
  username: string;
  fullName: string;
  role: UserRole;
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

  const defaultAccounts: AccountOption[] =
    accounts.length > 0
      ? accounts
      : [
          { username: 'admin', fullName: 'مدير النظام', role: 'admin' },
          { username: 'manager', fullName: 'مسؤول الإنتاج', role: 'production_manager' },
          { username: 'supervisor', fullName: 'مشرف قسم', role: 'supervisor' },
        ];

  const [username, setUsername] = useState(defaultAccounts[0]?.username || 'admin');
  const [password, setPassword] = useState('');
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
      setError('يجب أن تكون كلمة مرور مدير النظام 6 أحرف على الأقل');
      return;
    }
    setLoading(true);
    try {
      const adminPass = adminPassword.trim();
      const sharedTeamPass = teamPassword.trim() || adminPass;
      const creds: Record<string, string> = { admin: adminPass };

      for (const acc of defaultAccounts) {
        creds[acc.username] = acc.role === 'admin' ? adminPass : sharedTeamPass;
      }

      localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(creds));
      localStorage.setItem(STORAGE_KEYS.bootstrapped, 'true');

      const adminAccount = defaultAccounts.find((a) => a.role === 'admin') || defaultAccounts[0];
      const user: AuthUser = {
        id: adminAccount.username,
        username: adminAccount.username,
        fullName: adminAccount.fullName,
        role: adminAccount.role,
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
    if (!username.trim() || !password) {
      setError('يرجى إدخال اسم المستخدم وكلمة المرور');
      return;
    }
    setLoading(true);
    try {
      const cleanUser = username.trim();
      const creds = getStoredCredentials();
      const matchedAccount = defaultAccounts.find((a) => a.username === cleanUser);

      // إذا لم تكن هناك كلمات مرور محفوظة مسبقاً على هذا المتصفح، نعتمد أول كلمة مرور يدخلها المستخدم محلياً
      if (!creds[cleanUser]) {
        creds[cleanUser] = password;
        localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(creds));
      } else if (creds[cleanUser] !== password) {
        setError('كلمة المرور غير صحيحة');
        setLoading(false);
        return;
      }

      const role: UserRole =
        matchedAccount?.role || (cleanUser === 'admin' ? 'admin' : 'supervisor');
      const fullName = matchedAccount?.fullName || cleanUser;

      const user: AuthUser = {
        id: cleanUser,
        username: cleanUser,
        fullName,
        role,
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
    <div className="min-h-screen bg-[#FAF3E3] text-[#2A140B] flex flex-col lg:flex-row">
      {/* Right Royal Identity Panel */}
      <div className="relative lg:w-[52%] bg-gradient-to-br from-[#4D1419] via-[#341013] to-[#1E090B] text-[#FAF3E3] flex flex-col justify-between p-6 sm:p-10 lg:p-12 overflow-hidden border-b-4 lg:border-b-0 lg:border-l-4 border-[#D8A33E]">
        {/* Decorative Warm Golden & Crimson Glows */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -left-24 h-72 w-72 rounded-full bg-[#D8A33E]/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-[#9E1B2B]/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-6 rounded-3xl border border-[#D8A33E]/20"
        />

        {/* Top Bar */}
        <div className="relative z-10 flex items-center justify-between gap-4">
          <BrandLogo size="md" variant="dark" />
          <PWAInstallButton compact darkSurface />
        </div>

        {/* Main Showcase Content */}
        <div className="relative z-10 my-8 lg:my-0 space-y-5 max-w-xl">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FAF3E3]/10 border border-[#D8A33E]/50 text-xs font-bold text-[#F7D070] backdrop-blur-xs">
            <Sparkles className="w-3.5 h-3.5 text-[#F7D070]" />
            <span>إنتاج المذاق · فريق الإنتاج والرقابة التشغيلية</span>
          </div>

          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold font-display leading-snug text-balance text-[#FFF8EA]">
            إنتاج المذاق — متابعة وجودة فريق الإنتاج في مطاعم المذاق اليمني
          </h1>

          <p className="text-sm sm:text-base text-[#F4EAD5]/90 leading-relaxed">
            منصة متكاملة لفريق الإنتاج في شركة مطاعم المذاق اليمني لمتابعة جودة الأداء اليومي،
            الالتزام، النظافة، وسرعة التجهيز عبر أقسام المضغوط، الشواية، تجميع الأرز، السفري،
            المطبخ المركزي، والفحم والمضبي، مع حساب النتائج والمتوسطات وتوثيق الملاحظات
            والإجراءات التصحيحية بدقة وموثوقية.
          </p>

          {/* Operational Highlights Cards */}
          <div className="grid grid-cols-3 gap-3 pt-2 text-xs">
            <div className="rounded-2xl bg-[#FAF3E3]/8 border border-[#D8A33E]/30 p-3.5 backdrop-blur-xs">
              <div className="font-mono-num text-xl sm:text-2xl font-extrabold text-[#F7D070]">
                19
              </div>
              <div className="text-[#F4EAD5]/85 mt-0.5 font-medium">قسمًا تشغيليًا</div>
            </div>
            <div className="rounded-2xl bg-[#FAF3E3]/8 border border-[#D8A33E]/30 p-3.5 backdrop-blur-xs">
              <div className="font-mono-num text-xl sm:text-2xl font-extrabold text-[#F7D070]">
                171
              </div>
              <div className="text-[#F4EAD5]/85 mt-0.5 font-medium">معيار تقييم متخصص</div>
            </div>
            <div className="rounded-2xl bg-[#FAF3E3]/8 border border-[#D8A33E]/30 p-3.5 backdrop-blur-xs">
              <div className="font-mono-num text-xl sm:text-2xl font-extrabold text-[#F7D070]">
                100%
              </div>
              <div className="text-[#F4EAD5]/85 mt-0.5 font-medium">حسابات ونسخ تاريخية</div>
            </div>
          </div>
        </div>

        {/* Bottom Identity Tag */}
        <div className="relative z-10 flex items-center justify-between gap-3 pt-3 border-t border-[#D8A33E]/25 text-xs text-[#F7D070]/90 font-medium">
          <span className="inline-flex items-center gap-1.5">
            <Utensils className="w-3.5 h-3.5 text-[#D8A33E]" />
            <span>إنتاج المذاق · شركة مطاعم المذاق اليمني</span>
          </span>
          <span className="text-[#FAF3E3]/75">الجودة والانضباط التشغيلي</span>
        </div>
      </div>

      {/* Left Auth Form Panel */}
      <div className="flex-1 flex items-center justify-center p-5 sm:p-10 bg-gradient-to-b from-[#FAF3E3] to-[#F3E7CE]">
        <div className="w-full max-w-md bg-[#FFFDF9] rounded-3xl border-2 border-[#E2CFA8] p-6 sm:p-8 shadow-xl shadow-[#341013]/10 space-y-6">
          <div className="flex flex-col items-center justify-center pb-5 border-b border-[#EFE3C8]">
            <BrandLogo size="lg" variant="light" />
          </div>

          {!isStaticBootstrapped ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#8E1622]/10 text-xs font-bold text-[#8E1622]">
                  <ShieldCheck className="w-4 h-4 text-[#C68B20]" />
                  <span>التشغيل الأول لإنتاج المذاق</span>
                </div>
                <h2 className="text-xl font-extrabold font-display text-[#2A140B] pt-1">
                  إعداد كلمات المرور الأولية
                </h2>
                <p className="text-xs text-[#6A4A38] leading-relaxed">
                  لضمان أمان النظام، يرجى تعيين كلمة مرور مدير النظام (ويمكنك تعيين كلمة مرور موحدة
                  أولية لفريق الإنتاج والمشرفين ثم تعديلها لاحقًا من لوحة الإدارة).
                </p>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#4A1C16] mb-1.5">
                  كلمة مرور مدير النظام (admin) *
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="6 أحرف أو أرقام على الأقل"
                    required
                    minLength={6}
                    className="w-full rounded-xl border border-[#D8C298] bg-[#FAF3E3]/55 px-3.5 py-2.5 text-sm text-[#2A140B] focus:border-[#8E1622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6A4A38] hover:text-[#2A140B]"
                    aria-label="إظهار أو إخفاء كلمة المرور"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A1C16] mb-1.5">
                  كلمة المرور الأولية لفريق الإنتاج والمشرفين (اختياري)
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={teamPassword}
                  onChange={(e) => setTeamPassword(e.target.value)}
                  placeholder="اتركه فارغًا لاستخدام نفس كلمة المرور مؤقتًا"
                  className="w-full rounded-xl border border-[#D8C298] bg-[#FAF3E3]/55 px-3.5 py-2.5 text-sm text-[#2A140B] focus:border-[#8E1622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-gradient-to-l from-[#7A111B] to-[#9E1B2B] py-3 text-sm font-bold text-[#FFF8EA] hover:from-[#650D15] hover:to-[#861523] border border-[#D8A33E]/40 transition disabled:opacity-60 min-h-[46px] shadow-md shadow-[#7A111B]/20"
              >
                {loading ? 'جاري التفعيل...' : 'تفعيل إنتاج المذاق والدخول كمدير النظام'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#8E1622]/10 text-xs font-bold text-[#8E1622]">
                  <Lock className="w-3.5 h-3.5 text-[#C68B20]" />
                  <span>بوابة دخول فريق الإنتاج</span>
                </div>
                <h2 className="text-xl font-extrabold font-display text-[#2A140B] pt-1">
                  تسجيل الدخول إلى إنتاج المذاق
                </h2>
                <p className="text-xs text-[#6A4A38]">
                  اختر حسابك الوظيفي في فريق الإنتاج وأدخل كلمة المرور للمتابعة
                </p>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800">
                  {error}
                </div>
              )}

              {defaultAccounts.length > 0 && (
                <div>
                  <label className="block text-xs font-bold text-[#4A1C16] mb-1.5">
                    الحساب الوظيفي المسجل
                  </label>
                  <select
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-xl border border-[#D8C298] bg-[#FAF3E3]/65 px-3.5 py-2.5 text-sm font-medium text-[#2A140B] focus:border-[#8E1622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                  >
                    {defaultAccounts.map((acc) => (
                      <option key={acc.username} value={acc.username}>
                        {acc.fullName} — ({ROLE_LABELS[acc.role]})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#4A1C16] mb-1.5">
                  اسم المستخدم
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    dir="ltr"
                    className="w-full rounded-xl border border-[#D8C298] bg-[#FAF3E3]/55 px-3.5 py-2.5 text-sm text-left font-mono-num text-[#2A140B] focus:border-[#8E1622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                  />
                  <UserCheck className="w-4 h-4 text-[#8E1622]/75 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A1C16] mb-1.5">
                  كلمة المرور
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder="أدخل كلمة المرور"
                    className="w-full rounded-xl border border-[#D8C298] bg-[#FAF3E3]/55 px-3.5 py-2.5 text-sm text-[#2A140B] focus:border-[#8E1622] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6A4A38] hover:text-[#2A140B]"
                    aria-label="إظهار أو إخفاء كلمة المرور"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-gradient-to-l from-[#7A111B] to-[#9E1B2B] py-3 text-sm font-bold text-[#FFF8EA] hover:from-[#650D15] hover:to-[#861523] border border-[#D8A33E]/40 transition disabled:opacity-60 min-h-[46px] shadow-md shadow-[#7A111B]/20"
              >
                {loading ? 'جاري التحقق...' : 'تسجيل الدخول'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
