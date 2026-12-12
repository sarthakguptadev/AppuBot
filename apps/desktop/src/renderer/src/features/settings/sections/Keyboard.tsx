import { useEffect, useState } from 'react';
import { Button, Tooltip, cn } from '../../../components/ui';
import { RotateCcw } from '../../../components/ui/icons';
import { useT } from '../../../lib/i18n';
import {
  KEY_COMMANDS, chordLabel, chordOf, chordString, commandKeys, fixedKeys, keysClash, setCommandKeys, tabKeyLabel, useCommandKeys, usableChord,
  type FixedKey, type KeyCommand,
} from '../../../lib/keys';
import { IS_MAC } from '../../../lib/platform';
import { SettingRow, SettingsGroup } from './shared';

/** A command's name, as the page and a clash line say it. */
function useKeyNames() {
  const t = useT();
  const command: Record<KeyCommand, string> = {
    search: t('common.search'), newBot: t('sidebar.newBot'), sidebar: t('prefs.keys.sidebar'), panel: t('prefs.keys.panel'), composer: t('prefs.keys.composer'),
    settings: t('common.settings'), keyboard: t('settings.page.keyboard'),
  };
  const fixed: Record<FixedKey, string> = {
    back: t('common.back'), forward: t('prefs.keys.forward'), prevChat: t('prefs.keys.prevChat'), nextChat: t('prefs.keys.nextChat'),
    closeTab: t('workflows.tabs.close'), nextTab: t('prefs.keys.nextTab'), prevTab: t('prefs.keys.prevTab'),
    jumpToBot: t('prefs.keys.jumpToBot'), zoomIn: t('prefs.keys.zoomIn'), zoomOut: t('prefs.keys.zoomOut'), actualSize: t('prefs.keys.actualSize'),
    quit: t('nav.quit.button'),
  };
  return { command, fixed };
}

/**
 * Settings › Keyboard: the window's commands, each with its keys on a button that records new ones (Esc stops; keys
 * already used say by what, in red, and aren't kept), a reset beside one that was changed, then the fixed shortcuts.
 * Kept on this device (lib/keys.ts); ⌘/ opens the page.
 */
export function KeyboardSection() {
  const t = useT();
  const names = useKeyNames();
  useCommandKeys();
  const [recording, setRecording] = useState<KeyCommand | null>(null);
  return (
    <div className="space-y-6">
      <SettingsGroup>
        {KEY_COMMANDS.map((c) => (
          <SettingRow key={c.id} title={names.command[c.id]}>
            {commandKeys(c.id) !== c.keys && recording !== c.id ? (
              <Tooltip label={t('common.reset')}>
                <Button variant="ghost" size="icon-sm" icon={RotateCcw} aria-label={t('common.reset')} className="rounded-full" onClick={() => setCommandKeys(c.id, null)} />
              </Tooltip>
            ) : null}
            <KeyRecorder id={c.id} name={names.command[c.id]} names={names} recording={recording === c.id} onRecording={(on) => setRecording(on ? c.id : null)} />
          </SettingRow>
        ))}
      </SettingsGroup>
      <SettingsGroup title={t('prefs.keys.fixed')}>
        {fixedKeys().map((f) => (
          <SettingRow key={f.id} title={names.fixed[f.id]}>
            <span className="pe-3 text-ui text-fg-2">{f.id === 'jumpToBot' ? `${chordLabel(f.keys)}–${chordLabel('mod+9')}` : f.id === 'nextTab' || f.id === 'prevTab' ? tabKeyLabel(f.id === 'prevTab') : chordLabel(f.keys)}</span>
          </SettingRow>
        ))}
      </SettingsGroup>
    </div>
  );
}

function KeyRecorder({ id, name, names, recording, onRecording }: {
  id: KeyCommand; name: string; names: ReturnType<typeof useKeyNames>; recording: boolean; onRecording: (on: boolean) => void;
}) {
  const t = useT();
  const [clash, setClash] = useState<string | null>(null);
  useEffect(() => {
    if (!recording) { setClash(null); return; }
    const onKey = (e: KeyboardEvent) => {
      // the keys are the recorder's: no shortcut, menu or field takes them meanwhile
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) { onRecording(false); return; }
      const c = chordOf(e);
      if (!c || !usableChord(c)) return;
      const keys = chordString(c);
      const used = keysClash(id, keys);
      if (used) {
        setClash('command' in used ? names.command[used.command] : 'fixed' in used ? names.fixed[used.fixed] : t('prefs.keys.system'));
        return;
      }
      setCommandKeys(id, keys);
      onRecording(false);
    };
    const stop = () => onRecording(false);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', stop);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('blur', stop); };
  }, [recording, id, names, onRecording, t]);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="secondary"
        size="sm"
        aria-label={t('prefs.keys.change', { name })}
        aria-pressed={recording}
        data-recording={recording || undefined}
        onClick={() => onRecording(!recording)}
        onBlur={() => { if (recording) onRecording(false); }}
        className={cn(
          'min-w-[112px] justify-end tabular-nums',
          recording && 'bg-surface-3',
          clash && 'outline-1 -outline-offset-1 outline-danger',
        )}
      >
        <span className={cn(recording ? 'text-muted' : 'text-fg-2')}>{recording ? t('prefs.keys.press') : chordLabel(commandKeys(id), IS_MAC)}</span>
      </Button>
      {clash ? <span role="alert" className="text-note text-danger">{t('prefs.keys.usedBy', { name: clash })}</span> : null}
    </div>
  );
}
