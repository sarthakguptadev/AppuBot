import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import type { AppuBotDesktopApi, GlanceShape, NotchCalibration } from './api';

const api: AppuBotDesktopApi = {
  getGateway: () => ipcRenderer.invoke('appubot:getGateway'),
  platform: process.platform as AppuBotDesktopApi['platform'],
  version: process.env.APPUBOT_VERSION ?? '0.1.0',
  linkScheme: process.env.APPUBOT_LINK_SCHEME ?? 'appubot',
  openExternal: (url) => ipcRenderer.invoke('appubot:openExternal', url),
  authRelay: (req) => ipcRenderer.invoke('appubot:authRelay', req),
  authRelayCancel: (port) => ipcRenderer.invoke('appubot:authRelayCancel', port),
  supportPanel: (state) => ipcRenderer.send('appubot:supportPanel', state),
  onSupportToggle: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, to: { open: boolean }) => cb(to);
    ipcRenderer.on('appubot:supportToggle', h);
    return () => ipcRenderer.off('appubot:supportToggle', h);
  },
  onSupportUnread: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, u: { count: number }) => cb(u);
    ipcRenderer.on('appubot:supportUnread', h);
    return () => ipcRenderer.off('appubot:supportUnread', h);
  },
  onSupportFailed: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, f: { failed: boolean }) => cb(f);
    ipcRenderer.on('appubot:supportFailed', h);
    return () => ipcRenderer.off('appubot:supportFailed', h);
  },
  showInFolder: (p) => ipcRenderer.invoke('appubot:showInFolder', p),
  openNotices: () => ipcRenderer.invoke('appubot:openNotices'),
  remoteFile: (req) => ipcRenderer.invoke('appubot:remoteFile', req),
  chatPicture: (req) => ipcRenderer.invoke('appubot:chatPicture', req),
  brainWire: (req) => ipcRenderer.invoke('appubot:brainWire', req),
  pickFiles: (opts) => ipcRenderer.invoke('appubot:pickFiles', opts ?? {}),
  saveFile: (req) => ipcRenderer.invoke('appubot:saveFile', req),
  directory: (req: { kind: string; slug?: string }) => ipcRenderer.invoke('appubot:directory', req),
  githubStar: (req: { op: string; answer?: string }) => ipcRenderer.invoke('appubot:githubStar', req),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  imageToJpeg: (p) => ipcRenderer.invoke('appubot:imageToJpeg', p),
  fileThumbnail: (p) => ipcRenderer.invoke('appubot:fileThumbnail', p),
  setTheme: (t) => ipcRenderer.invoke('appubot:setTheme', t),
  setLanguage: (code, chosen) => ipcRenderer.send('appubot:language', { code, chosen }),
  onNativeTheme: (cb) => {
    const h = (_e: unknown, dark: boolean) => cb(dark);
    ipcRenderer.on('appubot:nativeTheme', h);
    return () => ipcRenderer.off('appubot:nativeTheme', h);
  },
  getNativeTheme: () => ipcRenderer.invoke('appubot:getNativeTheme'),
  windowControl: (a) => ipcRenderer.send('appubot:windowControl', a),
  zoom: { get: () => webFrame.getZoomFactor(), set: (f) => ipcRenderer.send('appubot:zoom', f) },
  windowChrome: {
    place: () => ipcRenderer.send('appubot:windowChrome'),
    tint: (color, height) => ipcRenderer.send('appubot:windowTint', color, height),
    onFullScreen: (cb) => {
      const h = (_e: unknown, full: boolean) => cb(full);
      ipcRenderer.on('appubot:fullScreen', h);
      return () => ipcRenderer.off('appubot:fullScreen', h);
    },
    windowGlass: (on) => ipcRenderer.invoke('appubot:windowGlass', on),
    windowActive: () => ipcRenderer.invoke('appubot:windowActive'),
    onWindowActive: (cb) => {
      const h = (_e: unknown, active: boolean) => cb(active);
      ipcRenderer.on('appubot:windowActive', h);
      return () => ipcRenderer.off('appubot:windowActive', h);
    },
    reducedTransparency: () => ipcRenderer.invoke('appubot:reducedTransparency'),
    onReducedTransparency: (cb) => {
      const h = (_e: unknown, on: boolean) => cb(on);
      ipcRenderer.on('appubot:reducedTransparency', h);
      return () => ipcRenderer.off('appubot:reducedTransparency', h);
    },
  },
  openTerminal: (cmd) => ipcRenderer.invoke('appubot:openTerminal', cmd),
  openSystemSettings: (pane) => ipcRenderer.invoke('appubot:openSystemSettings', pane),
  requestMicrophone: () => ipcRenderer.invoke('appubot:requestMicrophone'),
  microphoneAccess: () => ipcRenderer.invoke('appubot:microphoneAccess'),
  computerName: () => ipcRenderer.invoke('appubot:computerName'),
  atComputer: () => ipcRenderer.invoke('appubot:atComputer'),
  usedApp: () => { ipcRenderer.send('appubot:usedApp'); },
  analytics: {
    track: (event, props) => ipcRenderer.send('appubot:analytics', { op: 'track', event, props }),
    featureUsed: (feature) => ipcRenderer.send('appubot:analytics', { op: 'feature', feature }),
    traits: (props) => ipcRenderer.send('appubot:analytics', { op: 'traits', props }),
    error: (e) => ipcRenderer.send('appubot:analytics', { op: 'error', error: { name: e.name, message: e.message, stack: e.stack } }),
  },
  relaunch: () => ipcRenderer.send('appubot:relaunch'),
  onQuitRequest: (cb) => {
    const h = (_e: unknown, req: { id: number; working: number }) => cb(req);
    ipcRenderer.on('appubot:quitRequest', h);
    return () => ipcRenderer.off('appubot:quitRequest', h);
  },
  onQuitCancel: (cb) => {
    const h = (_e: unknown, id: number) => cb(id);
    ipcRenderer.on('appubot:quitCancel', h);
    return () => ipcRenderer.off('appubot:quitCancel', h);
  },
  onQuitHint: (cb) => {
    const h = (_e: unknown, hint: { botIds: string[]; working: number } | null) => cb(hint);
    ipcRenderer.on('appubot:quitHint', h);
    return () => ipcRenderer.off('appubot:quitHint', h);
  },
  quitAck: (id) => ipcRenderer.send('appubot:quitAck', id),
  answerQuit: (id, ok) => ipcRenderer.send('appubot:quitAnswer', id, ok),
  voiceBarSize: (size) => ipcRenderer.send('appubot:voiceBarSize', size),
  voiceBarIgnore: (ignore) => ipcRenderer.send('appubot:voiceBarIgnore', ignore),
  voiceBarClose: () => ipcRenderer.send('appubot:voiceBarClose'),
  onVoiceBarEnd: (cb) => {
    const h = () => cb();
    ipcRenderer.on('appubot:voiceBarEnd', h);
    return () => ipcRenderer.off('appubot:voiceBarEnd', h);
  },
  showApp: () => ipcRenderer.send('appubot:showApp'),
  floatSize: (size) => ipcRenderer.send('appubot:floatSize', size),
  floatIgnore: (ignore) => ipcRenderer.send('appubot:floatIgnore', ignore),
  floatShow: (show) => ipcRenderer.send('appubot:floatShow', show),
  openInApp: (to) => ipcRenderer.send('appubot:openInApp', to),
  openDashboardWindow: () => ipcRenderer.send('appubot:openDashboardWindow'),
  talkHide: () => ipcRenderer.send('appubot:talkHide'),
  onTalkKey: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, key: { fresh: boolean }) => cb(key);
    ipcRenderer.on('appubot:talkKey', h);
    return () => ipcRenderer.off('appubot:talkKey', h);
  },
  talkStatus: () => ipcRenderer.invoke('appubot:talkStatus'),
  heyAppuKeys: () => ipcRenderer.invoke('appubot:heyAppuKeys'),
  onGlanceShape: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, shape: GlanceShape) => cb(shape);
    ipcRenderer.on('appubot:glanceShape', h);
    // the shape main measured may have been sent before the page listened
    ipcRenderer.send('appubot:glanceShapeAsk');
    return () => ipcRenderer.off('appubot:glanceShape', h);
  },
  glanceHit: (hit) => ipcRenderer.send('appubot:glanceHit', hit),
  glanceActive: (active) => ipcRenderer.send('appubot:glanceActive', active),
  onGlancePointer: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, p: { x: number; y: number }) => cb(p);
    ipcRenderer.on('appubot:glancePointer', h);
    return () => ipcRenderer.off('appubot:glancePointer', h);
  },
  onGlanceTap: (cb) => {
    const h = () => cb();
    ipcRenderer.on('appubot:glanceTap', h);
    return () => ipcRenderer.off('appubot:glanceTap', h);
  },
  notchTaps: () => ipcRenderer.invoke('appubot:notchTaps'),
  calibrateNotch: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, c: NotchCalibration) => cb(c);
    ipcRenderer.on('appubot:notchCalibration', h);
    ipcRenderer.send('appubot:notchCalibrate', true);
    return () => { ipcRenderer.off('appubot:notchCalibration', h); ipcRenderer.send('appubot:notchCalibrate', false); };
  },
  onHeyAppuOpen: (cb) => {
    const h = () => cb();
    ipcRenderer.on('appubot:heyAppuOpen', h);
    return () => ipcRenderer.off('appubot:heyAppuOpen', h);
  },
  onHeyAppuTalk: (cb) => {
    const h = () => cb();
    ipcRenderer.on('appubot:heyAppuTalk', h);
    return () => ipcRenderer.off('appubot:heyAppuTalk', h);
  },
  heyAppuTalking: (on) => ipcRenderer.send('appubot:heyAppuTalking', on),
  heyAppuPointer: () => ipcRenderer.invoke('appubot:heyAppuPointer'),
  onHeyAppuVoice: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, here: boolean) => cb(!!here);
    ipcRenderer.on('appubot:heyAppuVoice', h);
    ipcRenderer.send('appubot:heyAppuVoiceAsk');
    return () => ipcRenderer.off('appubot:heyAppuVoice', h);
  },
  drawHit: (hit) => ipcRenderer.send('appubot:drawHit', hit),
  onDrawPointer: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, p: { x: number; y: number }) => cb(p);
    ipcRenderer.on('appubot:drawPointer', h);
    return () => ipcRenderer.off('appubot:drawPointer', h);
  },
  onEndVoice: (cb) => {
    const h = () => cb();
    ipcRenderer.on('appubot:endVoice', h);
    return () => ipcRenderer.off('appubot:endVoice', h);
  },
  endVoiceBar: () => ipcRenderer.send('appubot:voiceBarHangUp'),
  onNavigate: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, to: { to: 'settings' | 'bot' | 'newBot' | 'chat' | 'apps' | 'workflow' | 'marketplace'; id?: string; computer?: string; groupId?: string; step?: string; draft?: string }) => cb(to);
    ipcRenderer.on('appubot:navigate', h);
    return () => ipcRenderer.off('appubot:navigate', h);
  },
  onAppsSignedIn: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, back: { code?: string; state?: string; error?: string }) => cb(back);
    ipcRenderer.on('appubot:appsSignedIn', h);
    return () => ipcRenderer.off('appubot:appsSignedIn', h);
  },
  onImessageSignedIn: (cb) => {
    const h = (_e: Electron.IpcRendererEvent, back: { code?: string; state?: string; error?: string }) => cb(back);
    ipcRenderer.on('appubot:imessageSignedIn', h);
    return () => ipcRenderer.off('appubot:imessageSignedIn', h);
  },
};
contextBridge.exposeInMainWorld('appubot', api);
