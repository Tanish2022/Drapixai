import NextAuth from 'next-auth';
import GoogleProvider from 'next-auth/providers/google';

const API_BASE_URL = process.env.DRAPIXAI_API_URL || process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8000';
const AUTH_SYNC_TOKEN = process.env.DRAPIXAI_AUTH_SYNC_TOKEN || '';

const googleClientId = process.env.GOOGLE_CLIENT_ID || '';
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || '';

// The legacy flag can also be supplied by older deployments. Read it at runtime.
const legacyFlag = 'NEXT_PUBLIC_GOOGLE_AUTH_ENABLED';
const googleEnabled = process.env.DRAPIXAI_GOOGLE_AUTH_ENABLED ?? process.env[legacyFlag] ?? '1';
const providers = googleEnabled === '1' && googleClientId && googleClientSecret && AUTH_SYNC_TOKEN && process.env.NEXTAUTH_SECRET
  ? [
      GoogleProvider({
        clientId: googleClientId,
        clientSecret: googleClientSecret,
      }),
    ]
  : [];

const handler = NextAuth({
  providers,
  pages: { error: '/auth/login' },
  session: { strategy: 'jwt' },
  secret: process.env.NEXTAUTH_SECRET,
  callbacks: {
    async signIn({ user, profile, account }) {
      const googleProfile = profile as { email?: unknown; email_verified?: unknown; hd?: unknown; sub?: unknown } | undefined;
      if (account?.provider !== 'google' || googleProfile?.email_verified !== true
        || typeof googleProfile.sub !== 'string' || googleProfile.sub !== account.providerAccountId
        || typeof googleProfile.email !== 'string'
        || typeof user.email !== 'string'
        || googleProfile.email.trim().toLowerCase() !== user.email.trim().toLowerCase()) return false;
      // For third-party addresses Google may have verified a previous mailbox owner.
      if (!user.email.toLowerCase().endsWith('@gmail.com') && !(typeof googleProfile.hd === 'string' && googleProfile.hd.trim())) {
        return '/auth/login?google=email';
      }
      try {
        const res = await fetch(`${API_BASE_URL}/auth/oauth/google`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
          headers: {
            'Content-Type': 'application/json',
            ...(AUTH_SYNC_TOKEN ? { 'x-drapixai-auth-sync-token': AUTH_SYNC_TOKEN } : {}),
          },
          body: JSON.stringify({ email: user.email, name: user.name, googleSubject: googleProfile.sub, issueNewKey: true })
        });
        if (res.status === 409) return '/auth/login?google=existing';
        if (res.status === 403) {
          const failure = await res.json().catch(() => null);
          if (failure?.error === 'MERCHANT_PASSWORD_MFA_REQUIRED' || failure?.error === 'ADMIN_PASSWORD_MFA_REQUIRED') return '/auth/login?factor=required';
        }
        if (!res.ok) return false;
        const data = await res.json();
        if (!data.apiKey) return false;
        (user as any).apiKey = data.apiKey;
        return true;
      } catch {
        return false;
      }
    },
    async jwt({ token, user }) {
      if (user && (user as any).apiKey) {
        (token as any).apiKey = (user as any).apiKey;
      }
      return token;
    },
    async session({ session }) {
      return session;
    }
  }
});

export { handler as GET, handler as POST };
