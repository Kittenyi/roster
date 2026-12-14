import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

const config = JSON.parse(read('src-tauri/tauri.conf.json'))
const rust = read('src-tauri/src/main.rs')
const css = read('src/styles/base.css')
const bridge = read('src/services/bridge.ts')

interface WindowConfig {
  label: string
  visible?: boolean
  hiddenTitle?: boolean
  width?: number
  height?: number
  transparent?: boolean
}

const windowOf = (label: string): WindowConfig | undefined =>
  (config.tauri.windows as WindowConfig[]).find((item) => item.label === label)

describe('window contract', () => {
  it('opens the main window and the orb on launch', () => {
    expect(windowOf('main')?.visible).toBe(true)
    expect(windowOf('floating')?.visible).toBe(true)
    expect(windowOf('quick-capture')?.visible).toBe(false)
  })

  it('starts the floating window as an 80px transparent orb', () => {
    expect(windowOf('floating')?.width).toBe(80)
    expect(windowOf('floating')?.height).toBe(80)
    expect(windowOf('floating')?.transparent).toBe(true)
    expect(rust).toContain('const ORB_SIZE: f64 = 80.0;')
    expect(bridge).toContain('export const ORB_SIZE = 80')
  })

  it('hides the duplicated native title on the main window', () => {
    expect(windowOf('main')?.hiddenTitle).toBe(true)
  })
})

describe('desktop bridge contract', () => {
  it('uses the renamed commands on both sides', () => {
    for (const name of ['vault_read', 'vault_write', 'vault_snapshot', 'vault_export', 'vault_import', 'desktop_apply', 'window_reveal', 'window_dismiss', 'orb_passthrough', 'orb_pinned', 'orb_opacity', 'orb_ime']) {
      expect(bridge).toContain(`'${name}'`)
      expect(rust).toContain(`fn ${name}`)
    }
  })

  it('promotes the floating window to a non-activating NSPanel for Spaces and fullscreen', () => {
    expect(rust).toContain('RosterFloatingPanel')
    expect(rust).toContain('NONACTIVATING_PANEL_MASK')
    expect(rust).toContain('setAlphaValue:')
  })

  it('no longer exposes the legacy command names', () => {
    for (const name of ['load_app_data', 'save_app_data', 'configure_desktop', 'show_window', 'hide_window']) {
      expect(rust).not.toContain(`fn ${name}`)
    }
  })

  it('guards the archive with a schema prefix', () => {
    expect(rust).toContain('const SCHEMA_PREFIX: &str = "roster.vault/";')
    expect(rust).toContain('fn guard_vault')
  })

  it('writes through a temporary file before renaming', () => {
    expect(rust).toContain('fn write_atomic')
    expect(rust).toContain('.with_extension("writing")')
  })

  it('keeps the single-instance lock on a user-writable path', () => {
    expect(rust).toContain('one.royi.roster.lock')
    expect(rust).toContain('std::env::temp_dir()')
  })

  it('parks the orb in the bottom-right corner at launch', () => {
    expect(rust).toContain('fn park_orb')
  })
})

describe('theme contract', () => {
  it('defines the paper and ink tokens', () => {
    for (const token of ['--paper:', '--paper-deep:', '--ink:', '--ink-soft:', '--muted:', '--line:', '--accent:']) {
      expect(css).toContain(token)
    }
  })

  it('uses the cinnabar accent and warm paper base', () => {
    expect(css).toContain('--paper: #faf8f4;')
    expect(css).toContain('--accent: #b5432a;')
  })

  it('keeps the floating window background transparent', () => {
    expect(css).toMatch(/\[data-window="floating"\][\s\S]{0,200}background:\s*transparent/)
  })
})
