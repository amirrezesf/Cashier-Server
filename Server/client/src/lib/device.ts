interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    platform?: string;
    mobile?: boolean;
  };
}

/**
 * Detects Android phones/tablets using Client Hints with userAgent fallback.
 */
export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as NavigatorWithUAData;
  if (nav.userAgentData?.platform) {
    return /android/i.test(nav.userAgentData.platform);
  }
  return /Android/i.test(nav.userAgent || '');
}
