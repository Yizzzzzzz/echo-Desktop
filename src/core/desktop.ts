export type GlassThemeId = 'midnight' | 'oled' | 'light'
export type ColorModePref = 'system' | 'light' | 'dark'
export type CloseMode = 'ask' | 'tray' | 'exit'

export function closeDecision(mode: unknown): CloseMode {
  return mode === 'exit' || mode === 'tray' ? mode : 'ask'
}

export function themePreference(saved: { glassTheme?: GlassThemeId, colorMode?: ColorModePref }) {
  const glassTheme = saved.glassTheme ?? (saved.colorMode === 'light' ? 'light' : 'midnight')
  // Older records may contain a theme alone. Preserve it as an explicit choice.
  const colorMode: ColorModePref = saved.colorMode ??
    (saved.glassTheme ? (glassTheme === 'light' ? 'light' : 'dark') : 'system')
  return { glassTheme, colorMode }
}

export function resolveTheme(mode: ColorModePref, theme: GlassThemeId, dark: boolean): GlassThemeId {
  if (mode === 'system') return dark ? 'midnight' : 'light'
  if (mode === 'light') return 'light'
  return theme === 'oled' ? 'oled' : 'midnight'
}
