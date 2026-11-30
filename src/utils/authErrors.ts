export type AuthErrorAction =
  | 'unauthorized_domain'
  | 'popup_blocked_iframe'
  | 'retry_redirect'
  | 'cancelled'
  | 'generic';

export interface AuthErrorInfo {
  code: string;
  title: string;
  message: string;
  actionType: AuthErrorAction;
  hostname?: string;
  consoleUrl?: string;
}

export function extractFirebaseAuthCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i);
  if (match) return match[1].toLowerCase();
  if (/unauthorized-domain/i.test(msg)) return 'auth/unauthorized-domain';
  if (/popup-blocked/i.test(msg)) return 'auth/popup-blocked';
  if (/popup-closed-by-user/i.test(msg)) return 'auth/popup-closed-by-user';
  if (/cancelled-popup-request/i.test(msg)) return 'auth/cancelled-popup-request';
  if (/network-request-failed/i.test(msg)) return 'auth/network-request-failed';
  if (/operation-not-supported-in-this-environment/i.test(msg)) {
    return 'auth/operation-not-supported-in-this-environment';
  }
  return 'auth/unknown';
}

export function classifyGoogleSignInError(
  err: unknown,
  context: { hostname: string; inIframe: boolean; projectId?: string }
): AuthErrorInfo {
  const code = extractFirebaseAuthCode(err);
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Google Sign-In could not complete.');
  const host = context.hostname.trim() || 'this domain';
  const consoleUrl = context.projectId
    ? `https://console.firebase.google.com/project/${encodeURIComponent(context.projectId)}/authentication/settings`
    : undefined;

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      title: 'Add this preview web address in Firebase',
      message: `"${host}" is not listed under Authorized domains in Firebase Authentication yet. Add it once, then tap Sign in again.`,
      actionType: 'unauthorized_domain',
      hostname: host,
      consoleUrl,
    };
  }

  if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
    if (context.inIframe) {
      return {
        code,
        title: 'Popups are blocked inside this preview frame',
        message: 'Open Companion in a full browser tab or allow popups for this site, then tap Sign in with Google.',
        actionType: 'popup_blocked_iframe',
        hostname: host,
      };
    }
    return {
      code,
      title: 'Switching to full-page Google Sign-In',
      message: 'Your browser blocked the sign-in popup, so Companion will redirect to Google Sign-In instead.',
      actionType: 'retry_redirect',
      hostname: host,
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      title: 'Sign-in was closed before finishing',
      message: 'Tap "Sign in with Google to back up" again and choose your Google account.',
      actionType: 'cancelled',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      title: 'Could not reach Google Sign-In',
      message: 'Check your internet connection and try again. Your planner stays saved on this phone offline.',
      actionType: 'generic',
    };
  }

  return {
    code,
    title: 'Google Sign-In could not finish',
    message: rawMessage.replace(/^Firebase:\s*/i, '').trim() || 'Please try signing in again.',
    actionType: 'generic',
  };
}
