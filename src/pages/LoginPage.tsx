import React, { useState } from 'react';
import { Lock, LogIn, Mail, UserPlus, X } from 'lucide-react';
import { useToast } from '../components/ToastContext';
import { signInWithEmail, signUpWithEmail } from '../services/supabaseRepository';

interface LoginPageProps {
  asModal?: boolean;
  onClose?: () => void;
  onAuthSuccess?: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  asModal = false,
  onClose,
  onAuthSuccess,
}) => {
  const { showToast } = useToast();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [signupNotice, setSignupNotice] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg(null);
    setSignupNotice(null);

    if (password.length < 6) {
      setErrorMsg('Mật khẩu phải có ít nhất 6 ký tự.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password);
        showToast('Đăng nhập thành công.', 'success');
        onAuthSuccess?.();
        onClose?.();
      } else {
        const res = await signUpWithEmail(email, password, fullName);
        if (!res.session) {
          setSignupNotice(
            'Đã tạo tài khoản thành công! Vui lòng kiểm tra hộp thư để xác nhận email, sau đó báo Quản trị viên liên kết email của bạn vào nhóm.'
          );
        } else {
          showToast('Đã tạo tài khoản! Chờ quản trị viên liên kết vào nhóm.', 'success');
          onAuthSuccess?.();
          onClose?.();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể xác thực tài khoản.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const cardContent = (
    <div className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-xl space-y-6 relative">
      {asModal && onClose && (
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Đóng hộp thoại đăng nhập"
        >
          <X className="h-5 w-5" />
        </button>
      )}

      <div className="space-y-1.5 pr-8">
        <p className="text-xs font-bold tracking-wide text-emerald-700 dark:text-emerald-400">
          PICKLEBALL FUND · QUẢN TRỊ QUỸ
        </p>
        <h1 className="text-2xl font-extrabold text-slate-900 dark:text-slate-100">
          {mode === 'signin' ? 'Đăng nhập để chỉnh sửa' : 'Đăng ký tài khoản'}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {mode === 'signin'
            ? 'Chỉ Quản trị viên (ADMIN) mới có quyền thêm trận, thu tiền, chi quỹ và chỉnh sửa thành viên.'
            : 'Tài khoản mới không có quyền quản trị cho đến khi được Quản trị viên liên kết vào nhóm.'}
        </p>
      </div>

      {/* Mode Switch */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => {
            setMode('signin');
            setErrorMsg(null);
            setSignupNotice(null);
          }}
          className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
            mode === 'signin'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Đăng nhập
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('signup');
            setErrorMsg(null);
            setSignupNotice(null);
          }}
          className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
            mode === 'signup'
              ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Đăng ký
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm font-medium text-red-800 dark:text-red-200">
          {errorMsg}
        </div>
      )}

      {signupNotice && (
        <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm font-medium text-emerald-900 dark:text-emerald-200">
          {signupNotice}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === 'signup' && (
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Họ và tên
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nguyễn Văn A"
              required
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            />
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
            Email
          </label>
          <div className="relative">
            <Mail className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@email.com"
              required
              autoComplete="email"
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 pl-10 pr-3.5 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
            Mật khẩu
          </label>
          <div className="relative">
            <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Tối thiểu 6 ký tự"
              required
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 pl-10 pr-3.5 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50 transition-colors"
        >
          {mode === 'signin' ? <LogIn className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
          <span>
            {isSubmitting
              ? 'Đang xử lý...'
              : mode === 'signin'
              ? 'Đăng nhập'
              : 'Tạo tài khoản'}
          </span>
        </button>
      </form>
    </div>
  );

  if (asModal) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
        role="dialog"
        aria-modal="true"
      >
        {cardContent}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      {cardContent}
    </div>
  );
};
