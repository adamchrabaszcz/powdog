// The phone page's look (#150): the CSS, and the motion generated from the screens (#162). Plain
// TypeScript, no I/O; the page carries it inline, nothing is downloaded.

import type { Screen } from './html.ts';
import { STRIP_DAYS } from './snow-screen.ts';

/** A dot in the bottom bar and the gap between two, in px: the pill moves one of each per screen. */
const DOT = 8;
const DOT_GAP = 8;
/** The pill's width, centred over its dot. */
const PILL = 18;

export const CSS = `
:root{--bg:#f6f4ef;--card:#fff;--ink:#1f2329;--muted:#4a5058;--line:#e2ddd2;--accent:#a9875b;--snow:#2f6fb0;--snow-bg:#eef4fa;--low:#c0392b;--medium:#8a6500;--high:#2e7d4f;--dot:#c9c3b6;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#15181c;--card:#1f2329;--ink:#eef0f2;--muted:#c8ccd2;--line:#343a42;--accent:#dcc08f;--snow:#7fb8e8;--snow-bg:#1b2836;--low:#ff7b6b;--medium:#f0c05a;--high:#6fd09a;--dot:#4a5058}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:15px/1.4 -apple-system,system-ui,Roboto,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
body.app{display:flex;flex-direction:column;height:100dvh;overflow:hidden}
.top,.bottom{flex:none;width:100%;max-width:480px;margin:0 auto;background:var(--bg)}
.top{padding:calc(env(safe-area-inset-top) + 10px) 16px 0;border-bottom:1px solid var(--line)}
.brands{position:relative;height:34px}
.brand{position:absolute;inset:0;display:flex;align-items:center;gap:8px}
.brand .name{font-size:20px;font-weight:800;letter-spacing:-.01em}
.tabs{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;font-size:13px;text-align:center}
.tabs a{padding:10px 2px;color:var(--muted);text-decoration:none;font-weight:600}
.tabs .line{position:absolute;left:0;bottom:-1px;height:2px;background:var(--ink)}
.screens{flex:1 1 auto;min-height:0;display:flex;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scroll-behavior:smooth;scrollbar-width:none}
.screens::-webkit-scrollbar{display:none}
.screen{flex:0 0 100%;overflow-x:hidden;overflow-y:auto;overscroll-behavior-y:contain;scroll-snap-align:start;scroll-snap-stop:always}
.content{max-width:480px;min-height:100%;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:14px}
.content>*{flex:none}
.hero{display:flex;align-items:center;justify-content:space-between;padding:4px 4px 0}
.hero .name{font-size:34px;font-weight:800;letter-spacing:-.02em}
.where{display:none;margin:0;font-size:20px}
body>main{padding:16px}
.card{background:var(--card);border-radius:18px;padding:18px}
.kicker{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 8px;margin:0;font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.conf{font-weight:600;text-transform:none;letter-spacing:0}
.conf.low{color:var(--low)}.conf.medium{color:var(--medium)}.conf.high{color:var(--high)}
.headline{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-top:12px}
h1{margin:0;font-size:32px;line-height:1.1;font-weight:800;letter-spacing:-.01em}
.score{font-size:56px;line-height:1;font-weight:800;color:var(--accent)}
.muted{color:var(--muted)}
.card p.muted{margin:8px 0 0;font-size:14px}
.reasons{margin:16px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
.snow{background:var(--snow-bg);display:flex;align-items:center;gap:14px;padding:16px;color:inherit;text-decoration:none}
.snow>div{flex:1}
.go,.chev{color:var(--muted);font-size:22px;line-height:1}
.range{padding:16px 18px}
.range summary{list-style:none;font-weight:400}
.range summary::-webkit-details-marker{display:none}
.head{display:flex;justify-content:space-between;align-items:center;font-size:16px}
.chev{transition:transform .2s}
.range[open] .chev{transform:rotate(90deg)}
.lines,.detail{margin:6px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;font-size:14px}
.lines b{color:var(--snow);font-weight:600}
.range .detail{margin-top:12px;padding-top:10px;border-top:1px solid var(--line);gap:4px}
.strip{display:grid;grid-template-columns:repeat(${STRIP_DAYS},1fr);gap:3px;margin-top:12px}
.strip i{height:10px;border-radius:3px;background:var(--line)}
.strip i.fall{background:var(--snow)}
.strip i.chance{background:color-mix(in srgb,var(--snow) var(--p),var(--line))}
.strip i.unread{background:none;box-shadow:inset 0 0 0 1px var(--line)}
.axis{margin:0;padding:0 18px;font-size:11px;line-height:1.2;color:var(--muted);text-align:center}
.axis i{height:auto;background:none;font-style:normal}
.axis b{display:block;font-weight:400}
.note{font-size:13px}
.tabs a.win::after{content:'';display:inline-block;width:6px;height:6px;margin-left:3px;border-radius:3px;background:var(--accent);vertical-align:middle}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.title{margin:0;font-size:20px}
.day{padding:16px 18px}
.day summary{list-style:none;font-weight:400}
.day summary::-webkit-details-marker{display:none}
.day .headline{margin-top:6px}
.day .spot{font-size:22px;font-weight:800;line-height:1.15}
.day .score{font-size:36px}
.day[open] .headline{padding-bottom:4px}
.nothing{display:block;margin-top:6px}
.chip{margin-left:4px;padding:1px 6px;border-radius:6px;background:var(--accent);color:var(--card);font-size:11px;letter-spacing:.05em}
.day .reasons{margin-top:12px;font-size:14px}
.sub{margin-top:14px}
.sub h3{margin:0 0 2px;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.sub .row{padding:10px 0;min-height:0}
.sub .row:first-of-type{border-top:0}
.sub summary{font-weight:600}
.sub .reasons{margin-top:8px}
.snow h2{margin:0 0 6px;font-size:16px}
.flake{color:var(--snow);flex:none}
.snow ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:14px}
.snow b{color:var(--snow);font-weight:600}
.warn{margin:0;padding:12px 14px;border-radius:12px;background:#c0392b;color:#fff;font-weight:600}
.content>p.muted{margin:0}
.list{padding:0;overflow:hidden}
.row{display:block;margin:0;padding:14px 16px;min-height:48px;border-top:1px solid var(--line)}
.row:first-child{border-top:0}
summary{cursor:pointer;font-weight:600}
details ul{margin:10px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:14px}
.about{display:flex;align-items:center;justify-content:center;gap:8px;margin:auto 0 0;font-size:13px;color:var(--muted)}
.about a{color:var(--snow)}
.bottom{padding:8px 16px calc(env(safe-area-inset-bottom) + 14px);border-top:1px solid var(--line)}
.run{margin:0 0 10px;text-align:center;font-size:13px;color:var(--muted)}
.dots{position:relative;display:flex;justify-content:center;gap:${DOT_GAP}px;width:max-content;margin:0 auto}
.dots span{width:${DOT}px;height:${DOT}px;border-radius:${DOT / 2}px;background:var(--dot)}
.dots .pill{position:absolute;left:${-(PILL - DOT) / 2}px;top:0;width:${PILL}px;height:${DOT}px;border-radius:${DOT / 2}px;background:var(--ink)}
`;

/** A swipe position as a keyframe percentage: screen `i` of `n` is at i ÷ (n − 1). */
const at = (i: number, n: number) => `${n > 1 ? Math.round((i / (n - 1)) * 1000) / 10 : 0}%`;

/**
 * The motion (#162), all driven by scrolling, none by time and no script: `--swipe` is how far the screens
 * have been swiped, `--hero` how far Best's big header has scrolled out of sight. The tab underline and the
 * dot pill move with the swipe; each tab is darkest when its screen is in place; the small brand fades in
 * as you swipe away from Best (one copy) or as Best's big header scrolls up under the bar (the other), the
 * way a phone's own apps fold a large title. Older browsers skip all of it: the underline and pill sit hidden, the small brand shows,
 * and each screen names itself.
 */
export function motionCss(screens: readonly Screen[]): string {
  const n = screens.length;
  const tabColour = screens.map((_, i) => {
    const frames = [`${at(i, n)}{color:var(--ink)}`];
    if (i > 0) frames.unshift(`${at(i - 1, n)}{color:var(--muted)}`);
    if (i < n - 1) frames.push(`${at(i + 1, n)}{color:var(--muted)}`);
    return `@keyframes tab${i}{${frames.join('')}}.tabs .t${i}{animation:tab${i} linear both;animation-timeline:--swipe}`;
  }).join('\n');
  // The bars sit outside .screens and .hero, so they need timeline-scope too (Chrome 116, one after 115).
  const motion = '(animation-timeline: scroll()) and (timeline-scope: none)';
  return `
@supports ${motion}{
body.app{timeline-scope:--swipe,--hero}
.screens{scroll-timeline:--swipe x}
.hero{view-timeline:--hero block}
.tabs .line{width:calc(100% / ${n});animation:line linear both;animation-timeline:--swipe}
@keyframes line{from{transform:translateX(0)}to{transform:translateX(${(n - 1) * 100}%)}}
.dots .pill{animation:pill linear both;animation-timeline:--swipe}
@keyframes pill{from{transform:translateX(0)}to{transform:translateX(${(n - 1) * (DOT + DOT_GAP)}px)}}
${tabColour}
.brand.swipe{animation:show linear both;animation-timeline:--swipe;animation-range:0% ${at(1, n)}}
.brand.fold{animation:show linear both;animation-timeline:--hero;animation-range:exit 50% exit 100%}
@keyframes show{from{opacity:0}to{opacity:1}}
}
@supports not (${motion}){
.tabs .line,.dots .pill{display:none}
.where{display:block}
.brand.fold{display:none}
}`;
}
