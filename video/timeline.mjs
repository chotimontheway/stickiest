// The demo film's clock, shared by the picture (video/render.mjs) and the music (video/music.mjs).
// 90 beats a minute, so a bar is 2.667 s and exactly 80 frames at 30 frames a second (a beat is 20).
export const FPS = 30;
export const BPM = 90;
export const BEAT = 60 / BPM;
export const BAR = 4 * BEAT;
export const FRAMES_PER_BAR = Math.round(BAR * FPS); // 80

// Each scene and its length in frames, always whole beats (20 frames), so every cut lands on a beat;
// the film as a whole is whole bars. `cue` marks a moment inside a scene, in frames from its start, that
// the music hits too.
export const SCENES = [
  { id: 'hook', frames: 240, cue: 80 },     // TRUMP: the price line falls, then the holder share
  { id: 'title', frames: 40 },              // the name, briefly: the home page repeats the kicker
  { id: 'home', frames: 520 },              // the live home page: masthead, headline of the week, league map
  { id: 'table', frames: 640 },             // the league table, two tabs clicked
  { id: 'search', frames: 260 },            // TRUMP typed into the search box, its row clicked
  { id: 'token', frames: 760 },             // the TRUMP page; "Compare TRUMP head to head" clicked
  { id: 'vs', frames: 480 },                // head to head, the TRUMP v MELANIA matchup clicked
  { id: 'fade', frames: 320 },              // The fade, opened from the menu
  { id: 'verify', frames: 580, cue: 320 },  // Verify, opened from the menu: the hash and the seal on Solana
  { id: 'data', frames: 240 },              // the six CoinGecko endpoints
  { id: 'outro', frames: 160 },
];

// moments inside scenes, in frames from the scene's start, that the picture and the sound share
export const MOMENTS = {
  tabGrowth: 290,     // "Growing while falling" is clicked
  tabLosing: 460,     // "Losing holders fastest" is clicked
  tabStickiest: 22,   // back to "Stickiest"
  searchFocus: 70,    // the cursor clicks into the search box
  searchType: 80,     // the first letter is typed
  searchRow: 204,     // the TRUMP row is clicked
  compareClick: 730,  // "Compare TRUMP head to head" is clicked
  matchupClick: 46,   // "TRUMP v MELANIA" is clicked
  fadeClick: 462,     // "The fade" in the menu is clicked
  verifyClick: 310,   // "Verify" in the menu is clicked
};

let at = 0;
for (const s of SCENES) {
  if (s.frames % (FRAMES_PER_BAR / 4)) throw new Error(`the scene ${s.id} is not whole beats long`);
  s.firstFrame = at; s.start = at / FPS; s.bars = s.frames / FRAMES_PER_BAR; s.startBar = at / FRAMES_PER_BAR;
  at += s.frames;
}
export const FRAMES = at;
if (FRAMES % FRAMES_PER_BAR) throw new Error('the film is not whole bars long');
export const BARS = FRAMES / FRAMES_PER_BAR;
export const DURATION = FRAMES / FPS;
export const scene = id => SCENES.find(s => s.id === id);
// the scene in which a bar starts (the music changes chord and part on bars)
export const sceneOfBar = b => SCENES.findLast(s => s.firstFrame <= b * FRAMES_PER_BAR);
// seconds of a scene's cue
export const cueAt = id => { const s = scene(id); return (s.firstFrame + (s.cue ?? 0)) / FPS; };
// the cue in frames from the scene's start
export const cueFrame = id => scene(id).cue ?? 0;
