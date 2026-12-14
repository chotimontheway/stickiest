// The demo film's clock, shared by the picture (video/render.mjs) and the music (video/music.mjs).
// 90 beats a minute, so a bar is 2.667 s and exactly 80 frames at 30 frames a second (a beat is 20).
export const FPS = 30;
export const BPM = 90;
export const BEAT = 60 / BPM;
export const BAR = 4 * BEAT;
export const FRAMES_PER_BAR = Math.round(BAR * FPS); // 80

// Each scene and its length in bars. `cue` marks a moment inside a scene, in bars from its start,
// that the music hits too.
export const SCENES = [
  { id: 'hook', bars: 3, cue: 1 },    // TRUMP: the price line falls, then the holder share
  { id: 'title', bars: 2 },
  { id: 'home', bars: 7 },            // the live home page: masthead, headline of the week, league map
  { id: 'table', bars: 8 },           // the league table, two tabs clicked
  { id: 'search', bars: 3 },          // TRUMP typed into the search box, its row clicked
  { id: 'token', bars: 9 },           // the TRUMP page; "Compare TRUMP head to head" clicked
  { id: 'vs', bars: 6 },              // head to head, the TRUMP v MELANIA matchup clicked
  { id: 'fade', bars: 4 },            // The fade, opened from the menu
  { id: 'verify', bars: 10, cue: 4 },  // Verify, opened from the menu: the hash and the seal on Solana
  { id: 'data', bars: 5 },            // the six CoinGecko endpoints
  { id: 'outro', bars: 4 },
];

// moments inside scenes, in frames from the scene's start, that the picture and the sound share
export const MOMENTS = {
  tabGrowth: 300,     // "Growing while falling" is clicked
  tabLosing: 460,     // "Losing holders fastest" is clicked
  tabStickiest: 22,   // back to "Stickiest"
  searchFocus: 70,    // the cursor clicks into the search box
  searchType: 80,     // the first letter is typed
  searchRow: 204,     // the TRUMP row is clicked
  compareClick: 670,  // "Compare TRUMP head to head" is clicked
  matchupClick: 112,  // "TRUMP v MELANIA" is clicked
  fadeClick: 452,     // "The fade" in the menu is clicked
  verifyClick: 296,   // "Verify" in the menu is clicked
};

let bar = 0;
for (const s of SCENES) { s.startBar = bar; s.start = bar * BAR; s.frames = s.bars * FRAMES_PER_BAR; s.firstFrame = bar * FRAMES_PER_BAR; bar += s.bars; }
export const BARS = bar;
export const DURATION = BARS * BAR;
export const FRAMES = BARS * FRAMES_PER_BAR;
export const scene = id => SCENES.find(s => s.id === id);
// seconds of a scene's cue
export const cueAt = id => { const s = scene(id); return s.start + (s.cue ?? 0) * BAR; };
// the cue in frames from the scene's start
export const cueFrame = id => (scene(id).cue ?? 0) * FRAMES_PER_BAR;
