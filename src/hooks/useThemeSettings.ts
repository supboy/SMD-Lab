import { useEffect, useState } from 'react';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

export type ThemeMode = 'dark' | 'light' | 'system';
export type AccentScheme = 'teal' | 'blue' | 'emerald' | 'amber';

const THEME_STORAGE_KEY = 'smd_lab_theme_mode';
const ACCENT_STORAGE_KEY = 'smd_lab_accent';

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

export function useThemeSettings() {
  const [themeMode, setThemeMode] = useState<ThemeMode>(getStoredTheme);
  const [accentScheme, setAccentScheme] = useState<AccentScheme>(getStoredAccent);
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

  const toggleLightDark = () => {
    setThemeMode(resolvedDark ? 'light' : 'dark');
  };

  return {
    themeMode,
    setThemeMode,
    accentScheme,
    setAccentScheme,
    resolvedDark,
    toggleLightDark,
  };
}
