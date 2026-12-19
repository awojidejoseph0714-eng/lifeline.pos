import { useState } from 'react';
import { getSupabase } from './supabase';

type AuthScreenProps = {
  mode: 'loading' | 'setup' | 'login';
};

export default function AuthScreen({ mode }: AuthScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }

    const sb = await getSupabase();
    if (!sb) {
      setError('Authentication is not configured.');
      return;
    }

    setBusy(true);
    const { error: signInError } = await sb.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setBusy(false);

    if (signInError) {
      setError(signInError.message || 'Could not sign in. Check your email and password.');
      return;
    }

    setPassword('');
  }

  if (mode === 'loading') {
    return (
      <div className="auth-shell">
        <div className="auth-card auth-loading">
          <div className="auth-logo-wrap">
            <img src="/lifeline-logo.png" alt="Lifeline logo" className="auth-logo" />
          </div>
          <div className="auth-spinner" aria-hidden="true"><span /></div>
          <h1 className="auth-title">Checking your session…</h1>
          <p className="auth-subtitle">Getting the counter ready.</p>
        </div>
      </div>
    );
  }

  if (mode === 'setup') {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <div className="auth-logo-wrap">
            <img src="/lifeline-logo.png" alt="Lifeline logo" className="auth-logo" />
          </div>
          <p className="eyebrow">Setup needed</p>
          <h1 className="auth-title">Authentication is not configured</h1>
          <p className="auth-subtitle">
            Add your Supabase project details, then restart the app. After that, every user must sign in before using Lifeline POS.
          </p>
          <div className="auth-code">
            <div>VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co</div>
            <div>VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY</div>
          </div>
          <p className="auth-note">See <strong>.env.example</strong> and the <strong>README</strong> for full setup steps.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-logo-wrap">
          <img src="/lifeline-logo.png" alt="Lifeline logo" className="auth-logo" />
        </div>
        <p className="eyebrow">Secure access</p>
        <h1 className="auth-title">Welcome back</h1>
        <p className="auth-subtitle">Sign in to open the Lifeline POS counter.</p>

        <form className="auth-form" onSubmit={handleSignIn}>
          <label className="field">
            <span className="field-label">Email address</span>
            <input
              className="input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              autoFocus
            />
          </label>

          <label className="field">
            <span className="field-label">Password</span>
            <div className="password-wrap">
              <input
                className="input"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                autoComplete="current-password"
              />
              <button
                className="password-toggle"
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </label>

          {error && <div className="auth-error" role="alert">{error}</div>}

          <button className="btn btn-primary auth-submit" type="submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="auth-footer">
          <span className="auth-footer-dot" />
          Only approved users can open the app.
        </div>
      </div>

      <div className="auth-side-note">
        <p className="auth-side-title">Made for fast counters</p>
        <p>Sign in once on your device. You will stay signed in until you sign out.</p>
      </div>
    </div>
  );
}
