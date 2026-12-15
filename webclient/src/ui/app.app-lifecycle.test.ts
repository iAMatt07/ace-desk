import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RdApp } from './app';

const config = {
  peerId: '123456789',
  serverKeyB64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  wsIdUrl: 'ws://example.test/id',
  wsRelayUrl: 'ws://example.test/relay',
  password: '',
  savedHashHex: 'a'.repeat(64),
  myId: 'controller',
  myName: 'Controller',
};

/** An RdApp with just enough wired up to run the background/resume paths. */
function makeApp(): any {
  const app = Object.create(RdApp.prototype) as any;
  app.state = 'streaming';
  app.peerPlatform = '';
  app.streamStartMs = 0;
  app.reconnectConfig = config;
  app.worker = {};
  app.adaptiveFpsTarget = 30;
  app.hiddenAt = 0;
  app.idleDisconnected = false;
  app.lastWorkerEventAt = Date.now();
  app.view = { view: { scale: 1, x: 0, y: 0 } };
  app.el = {
    root: { dataset: {} },
    peerSub: { textContent: '' },
    reconnectCancel: { hidden: true },
  };
  app.canvas = { focus: vi.fn() };
  app.kbdSink = { focus: vi.fn() };
  for (const m of [
    'teardown', 'clearSecurityState', 'closeSide', 'closePop', 'showOverlay', 'setOverlayBusy',
    'setOverlayStatusText', 'dbg', 'toast', 'persistCredentialIfWanted', 'maybeShowHomeScreenHint',
    'hideOverlay', 'showClipboardSyncOffer', 'softKeyboardFocused', 'startSession', 'hideTwoFactor',
    'destroyAdvancedPanels', 'setOverlayError', 'post', 'endVoiceCall', 'releaseRemoteSecurityState',
    'onConnectClick', 'watchShareWait', 'renderVoiceCall', 'refreshPeerSub', 'syncShareCard',
  ]) {
    app[m] = vi.fn();
  }
  return app;
}

describe('RdApp background and resume', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    vi.stubGlobal('window', { confirm: vi.fn(() => true) });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('asks for few frames in the background and restores the rate on return', () => {
    const app = makeApp();
    app.onAppVisibility(true);
    expect(app.post).toHaveBeenLastCalledWith({ c: 'customFps', fps: 5 });
    app.onAppVisibility(false);
    expect(app.post).toHaveBeenLastCalledWith({ c: 'customFps', fps: 30 });
    expect(app.startSession).not.toHaveBeenCalled();
  });

  it('reconnects at once on return instead of waiting out the back-off', () => {
    const app = makeApp();
    app.onAppVisibility(true);
    app.beginDropReconnect('lost'); // dropped while in the background
    vi.advanceTimersByTime(1_000);
    expect(app.startSession).toHaveBeenCalledTimes(1);
    app.scheduleRestartReconnect('still down'); // the retry failed: next one in 2 s
    app.restartFlow.attempt = 5; // deep into the back-off

    app.onAppVisibility(false);
    expect(app.startSession).toHaveBeenCalledTimes(2);
    expect(app.restartFlow.attempt).toBe(0);
  });

  it('retries an attempt begun on return that hangs', () => {
    const app = makeApp();
    app.beginDropReconnect('lost');
    app.hiddenAt = 1;
    app.onAppVisibility(false);
    expect(app.startSession).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(20_000); // no answer: given up, next try after the back-off
    vi.advanceTimersByTime(1_000);
    expect(app.startSession).toHaveBeenCalledTimes(2);
  });

  it('replaces a session that died silently while the page was frozen', () => {
    const app = makeApp();
    app.onAppVisibility(true);
    vi.advanceTimersByTime(60_000); // no worker events meanwhile
    app.onAppVisibility(false);
    expect(app.startSession).toHaveBeenCalledTimes(1);
    expect(app.restartFlow?.kind).toBe('drop');
  });

  it('hangs up after the keep-alive window and signs back in on return', () => {
    const app = makeApp();
    app.onAppVisibility(true);
    app.onAppIdleTimeout();
    expect(app.post).toHaveBeenCalledWith({ c: 'disconnect' });
    expect(app.state).toBe('closed');
    app.onAppVisibility(false);
    expect(app.onConnectClick).toHaveBeenCalledOnce();
  });

  it('tells the Android app about state changes', () => {
    const sessionState = vi.fn();
    vi.stubGlobal('window', { AceAndroid: { sessionState } });
    const app = makeApp();
    app.setState('closed');
    expect(sessionState).toHaveBeenCalledWith('closed');
  });
});
