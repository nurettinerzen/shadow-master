// One small API over every place the game runs.
// The build sets window.SM_PORTAL to 'crazygames', 'poki' or 'web' (own site / preview).
// For testing, ?portal=crazygames|poki also works.
//
//   platform.init()             start the portal SDK (never throws)
//   platform.loadingDone()      first frame is on screen
//   platform.gameplayStart()    player is actively playing a level
//   platform.gameplayStop()     menu, level-complete card, settings, ads
//   platform.midgameAd(hooks)   ad between levels; resolves when the game may continue
//   platform.rewardedAd(hooks)  resolves true when the player earned the reward,
//                               false when no ad was shown, 'demo' on the web build
//   platform.happy()            celebratory moment (CrazyGames uses it for highlights)
//
// hooks = { pause(), resume() } – mute and freeze the game while an ad plays.

const PORTAL = (window.SM_PORTAL || new URLSearchParams(location.search).get('portal') || 'web').toLowerCase();

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}
const safe = (fn) => { try { return fn(); } catch (e) { console.warn('[platform]', e); } };

const providers = {
  web: {
    async init() {},
    loadingDone() {}, gameplayStart() {}, gameplayStop() {}, happy() {},
    async midgameAd() {},
    async rewardedAd() { return 'demo'; },
  },

  crazygames: {
    sdk: null,
    async init() {
      await loadScript('https://sdk.crazygames.com/crazygames-sdk-v3.js');
      this.sdk = window.CrazyGames.SDK;
      await this.sdk.init();
      safe(() => this.sdk.game.loadingStart());
    },
    loadingDone() { safe(() => this.sdk && this.sdk.game.loadingStop()); },
    gameplayStart() { safe(() => this.sdk && this.sdk.game.gameplayStart()); },
    gameplayStop() { safe(() => this.sdk && this.sdk.game.gameplayStop()); },
    happy() { safe(() => this.sdk && this.sdk.game.happytime()); },
    request(type, hooks) {
      return new Promise((resolve) => {
        if (!this.sdk) return resolve(false);
        let started = false;
        safe(() => this.sdk.ad.requestAd(type, {
          adStarted: () => { started = true; hooks.pause(); },
          adFinished: () => { hooks.resume(); resolve(true); },
          adError: () => { if (started) hooks.resume(); resolve(false); },
        }));
      });
    },
    async midgameAd(hooks) { await this.request('midgame', hooks); },
    async rewardedAd(hooks) { return this.request('rewarded', hooks); },
  },

  poki: {
    sdk: null,
    async init() {
      await loadScript('https://game-cdn.poki.com/scripts/v2/poki-sdk.js');
      this.sdk = window.PokiSDK;
      // init() rejects when an ad blocker is active; the game still runs
      await this.sdk.init().catch(() => {});
    },
    loadingDone() { safe(() => this.sdk && this.sdk.gameLoadingFinished()); },
    gameplayStart() { safe(() => this.sdk && this.sdk.gameplayStart()); },
    gameplayStop() { safe(() => this.sdk && this.sdk.gameplayStop()); },
    happy() {},
    async midgameAd(hooks) {
      if (!this.sdk) return;
      let paused = false;
      await this.sdk.commercialBreak(() => { paused = true; hooks.pause(); }).catch(() => {});
      if (paused) hooks.resume();
    },
    async rewardedAd(hooks) {
      if (!this.sdk) return false;
      let paused = false;
      const ok = await this.sdk.rewardedBreak(() => { paused = true; hooks.pause(); }).catch(() => false);
      if (paused) hooks.resume();
      return !!ok;
    },
  },
};

const impl = providers[PORTAL] || providers.web;
let playing = false, loaded = false;
let ready = Promise.resolve();
let isReady = true;
// run now when the SDK is up, otherwise right after it starts (keeps call order intact)
const whenReady = (fn) => (isReady ? fn() : ready.then(fn));

export const platform = {
  name: providers[PORTAL] ? PORTAL : 'web',
  init() {
    isReady = false;
    ready = impl.init().catch((e) => console.warn('[platform] SDK unavailable:', e.message)).then(() => { isReady = true; });
    return ready;
  },
  loadingDone() { if (loaded) return; loaded = true; whenReady(() => impl.loadingDone()); },
  // portals expect "loading finished" before the first gameplayStart
  gameplayStart() { if (playing) return; this.loadingDone(); playing = true; whenReady(() => impl.gameplayStart()); },
  gameplayStop() { if (!playing) return; playing = false; whenReady(() => impl.gameplayStop()); },
  happy() { whenReady(() => impl.happy()); },
  async midgameAd(hooks) {
    await ready;
    const wasPlaying = playing;
    this.gameplayStop();
    await impl.midgameAd(hooks);
    if (wasPlaying) this.gameplayStart();
  },
  async rewardedAd(hooks) {
    await ready;
    const wasPlaying = playing;
    this.gameplayStop();
    const result = await impl.rewardedAd(hooks);
    if (wasPlaying) this.gameplayStart();
    return result;
  },
};
