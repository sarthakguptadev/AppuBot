/**
 * The camera housing of each Mac screen, as AppKit reports it: the gap between the menu bar strips on either side of
 * it (NSScreen's auxiliary top areas) and the screen's top safe area. Electron doesn't report it, so it is read
 * through the system's JavaScript bridge to AppKit, by display id (CGDirectDisplayID, Electron's id on macOS).
 */
import { execFile } from 'node:child_process';
import { parseNotches, type NotchSize } from './floatingGeometry';

const SCRIPT = `ObjC.import('AppKit');
var out = [], all = $.NSScreen.screens;
for (var i = 0; i < all.count; i++) {
  var s = all.objectAtIndex(i), l = s.auxiliaryTopLeftArea, r = s.auxiliaryTopRightArea;
  out.push({ id: ObjC.unwrap(s.deviceDescription.objectForKey('NSScreenNumber')), left: l.origin.x + l.size.width, right: r.origin.x, top: s.safeAreaInsets.top });
}
JSON.stringify(out);`;

/** Every screen's housing (null: none); empty off macOS, or when AppKit doesn't answer within 4 s. */
export function measureNotches(): Promise<Map<number, NotchSize | null>> {
  if (process.platform !== 'darwin') return Promise.resolve(new Map());
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT], { timeout: 4000 }, (err, out) => resolve(err ? new Map() : parseNotches(String(out))));
  });
}
