import { useCallback, useEffect, useState } from 'react';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

export type ThemeMode = 'dark' | 'light' | 'system';
export type AccentScheme = 'teal' | 'blue' | 'emerald' | 'amber';

const THEME_STORAGE_KEY = 'smd_lab_theme_mode';
const ACCENT_STORAGE_KEY = 'smd_lab_accent';
const THEME_UPDATED_AT_KEY = 'smd_lab_theme_updated_at';

function getStoredTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'dark' || val === 'light' || val === 'system') return val;
  } catch {
    // ignore
  }
  return 'dark';
}

function getStoredAccent(): AccentScheme {
  try {
    const val = localStorage.getItem(ACCENT_STORAGE_KEY);
    if (val === 'teal' || val === 'blue' || val === 'emerald' || val === 'amber') {
      return val;
    }
  } catch {
    // ignore
  }
  return 'teal';
}

export function getStoredThemeUpdatedAt(): number {
  try {
    return Number(localStorage.getItem(THEME_UPDATED_AT_KEY) || 0);
  } catch {
    return 0;
  }
}

export function useThemeSettings() {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(getStoredTheme);
  const [accentScheme, setAccentSchemeState] = useState<AccentScheme>(getStoredAccent);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedDark =
    themeMode === 'dark' || (themeMode === 'system' && systemDark);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedDark);
    root.setAttribute('data-accent', accentScheme);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolvedDark ? '#0B1117' : '#F8FAFC');
    }

    if (Capacitor.isNativePlatform()) {
      void SystemBars.setStyle({
        style: resolvedDark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
      }).catch(() => {});
    }

    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
      localStorage.setItem(ACCENT_STORAGE_KEY, accentScheme);
    } catch {
      // ignore
    }
  }, [themeMode, accentScheme, resolvedDark]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    try {
      localStorage.setItem(THEME_UPDATED_AT_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    setThemeModeState(mode);
  }, []);

  const setAccentScheme = useCallback((accent: AccentScheme) => {
    try {
      localStorage.setItem(THEME_UPDATED_AT_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    setAccentSchemeState(accent);
  }, []);

  const toggleLightDark = useCallback(() => {
    setThemeMode(resolvedDark ? 'light' : 'dark');
  }, [resolvedDark, setThemeMode]);

  const applyRemoteThemePreferences = useCallback(
    (prefs?: {
      themeMode?: ThemeMode;
      accentScheme?: AccentScheme;
      updatedAt?: number;
    }): boolean => {
      if (!prefs || !prefs.updatedAt) return false;
      const localTs = getStoredThemeUpdatedAt();
      if (localTs >= prefs.updatedAt) return false;
      if (prefs.themeMode === 'dark' || prefs.themeMode === 'light' || prefs.themeMode === 'system') {
        setThemeModeState(prefs.themeMode);
      }
      if (
        prefs.accentScheme === 'teal' ||
        prefs.accentScheme === 'blue' ||
        prefs.accentScheme === 'emerald' ||
        prefs.accentScheme === 'amber'
      ) {
        setAccentSchemeState(prefs.accentScheme);
      }
      try {
        localStorage.setItem(THEME_UPDATED_AT_KEY, String(prefs.updatedAt));
      } catch {
        // ignore
      }
      return true;
    },
    []
  );

  return {
    themeMode,
    setThemeMode,
    accentScheme,
    setAccentScheme,
    resolvedDark,
    toggleLightDark,
    applyRemoteThemePreferences,
  };
}
