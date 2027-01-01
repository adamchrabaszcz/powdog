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
:root{--bg:#f6f4ef;--card:#fff;--ink:#1f2329;--muted:#4a5058;--line:#e2ddd2;--accent:#a9875b;--snow:#2f6fb0;--snow-bg:#eef4fa;--low:#c0392b;--medium:#8a6500;--high:#00a36c;--dot:#c9c3b6;--track:#ebe6db;--ridge:#dfe8f1;--cap:#fff;--sun:#d99a1c;--cold:#2f6fb0;--warm:#c0612b;--av1:#3d9a50;--av2:#e8c51a;--av3:#e8851a;--av4:#d13a2a;--av5:#7a1c1c;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#15181c;--card:#1f2329;--ink:#eef0f2;--muted:#c8ccd2;--line:#343a42;--accent:#dcc08f;--snow:#7fb8e8;--snow-bg:#1b2836;--low:#ff7b6b;--medium:#f0c05a;--high:#3fe0a0;--dot:#4a5058;--track:#2b3138;--ridge:#25313d;--cap:#3a4757;--sun:#f2c14e;--cold:#7fb8e8;--warm:#f08a5a}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:15px/1.4 -apple-system,system-ui,Roboto,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
body.app{position:fixed;inset:0;height:auto;display:flex;flex-direction:column;overflow:hidden}
.top,.bottom{flex:none;width:100%;max-width:480px;margin:0 auto;background:var(--bg)}
.top{padding:calc(env(safe-area-inset-top) + 10px) 16px 0;border-bottom:1px solid var(--line)}
.brands{position:relative;height:34px}
.brand{position:absolute;inset:0;display:flex;align-items:center;gap:8px}
.brand .name{font-size:20px;font-weight:800;letter-spacing:-.01em}
.tabs{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;font-size:13px;text-align:center}
.tabs a{padding:10px 2px;color:var(--muted);text-decoration:none;font-weight:600}
.tabs .line{position:absolute;left:0;bottom:-1px;height:2px;background:var(--ink)}
.tabs a.icontab{display:flex;align-items:center;justify-content:center}
.tabs .ico{color:inherit}
.screens{flex:1 1 auto;min-height:0;display:flex;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scroll-behavior:smooth;scrollbar-width:none}
.screens::-webkit-scrollbar{display:none}
.screen{flex:0 0 100%;overflow-x:hidden;overflow-y:auto;overscroll-behavior-y:contain;scroll-snap-align:start;scroll-snap-stop:always}
.content{max-width:480px;min-height:100%;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:14px}
.content>*{flex:none}
.where{display:none;margin:0;font-size:20px}
body>main{padding:16px}
.card{background:var(--card);border-radius:18px;padding:18px}
.kicker{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 8px;margin:0;font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.headline{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-top:12px}
h1{margin:0;font-size:32px;line-height:1.1;font-weight:800;letter-spacing:-.01em}
.score{font-size:56px;line-height:1;font-weight:800;color:var(--accent)}
.muted{color:var(--muted)}
.card p.muted{margin:8px 0 0;font-size:14px}
.reasons{margin:16px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
.snow{background:var(--snow-bg);display:flex;flex-direction:column;gap:6px;padding:16px;color:inherit;text-decoration:none}
.snow-head{display:flex;align-items:center;gap:8px}
.snow-head h2{flex:1;margin:0;font-size:16px}
.snow-head .ico,.snow .rname{color:var(--snow)}
.trange{display:block;margin-top:6px}
.trange .rname{font-size:13px;font-weight:600}
.at{display:inline-flex;align-items:center;gap:3px;font-weight:400}
.snowkey{display:flex;flex-wrap:wrap;gap:8px 16px;margin:4px 0 0;font-size:12px}
.snowkey span{display:inline-flex;align-items:center;gap:6px}
.grouphead{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:10px 0 0;font-size:13px}
.range p.groupsub{margin:2px 0 0;font-size:12px}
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
.detail p{margin:0}
.tag{margin-top:8px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.strip.axis{display:grid;grid-template-columns:repeat(${STRIP_DAYS},1fr)}
svg.strip,svg.bars{display:block;width:100%;height:auto;margin-top:4px;overflow:visible}
svg.strip text,svg.bars text{font:11px/1 -apple-system,system-ui,Roboto,"Segoe UI",sans-serif;fill:var(--muted)}
svg .fig{font-weight:700;fill:var(--ink)}
svg .pct{font-weight:700;fill:var(--snow)}
svg .pill{fill:var(--snow-bg)}
.defs{position:absolute;width:0;height:0}
.snowhead{position:sticky;top:0;z-index:1;display:flex;flex-direction:column;gap:4px;margin:-16px -16px 0;padding:10px 16px 6px;background:var(--bg)}
svg .cap{fill:var(--snow);opacity:.14}
.axis{margin:0;padding:0 18px;font-size:11px;line-height:1.2;color:var(--muted);text-align:center}
.snow .axis{padding:0}
.axis i{height:auto;background:none;font-style:normal}
.axis b{display:block;font-weight:400}
.note{font-size:13px}
.tabs a.win::after{content:'';display:inline-block;width:6px;height:6px;margin-left:3px;border-radius:3px;background:var(--accent);vertical-align:middle}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.title{display:flex;align-items:center;gap:8px;margin:0;font-size:20px}
.day{padding:16px 18px}
.day summary{list-style:none;font-weight:400}
.day summary::-webkit-details-marker{display:none}
.day .headline{align-items:center;margin-top:6px}
.day .headline>span{display:flex;flex-direction:column;gap:2px;min-width:0}
.day .spot{font-size:26px;font-weight:800;line-height:1.15}
.worth{font-size:13px}
.day[open] .headline{padding-bottom:4px}
.scored summary{display:flex;justify-content:space-between;align-items:center;gap:10px}
.sname{display:flex;flex-direction:column;gap:2px;min-width:0}
.outwhy{font-size:13px;font-weight:400}
.nothing{display:block;margin-top:6px}
.chip{margin-left:4px;padding:1px 6px;border-radius:6px;background:var(--accent);color:var(--card);font-size:11px;letter-spacing:.05em}
.day .reasons{margin-top:12px;font-size:14px}
.sub{margin-top:14px}
.sub h3{margin:0 0 2px;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.sub .row{padding:10px 0;min-height:0}
.sub .row:first-of-type{border-top:0}
.sub summary{font-weight:600}
.sub .reasons{margin-top:8px}
.warn{margin:0;padding:12px 14px;border-radius:12px;background:#c0392b;color:#fff;font-weight:600}
.content>p.muted{margin:0}
.list{padding:0;overflow:hidden}
.row{display:block;margin:0;padding:14px 16px;min-height:48px;border-top:1px solid var(--line)}
.row:first-child{border-top:0}
.home{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.row.home{justify-content:space-between}
.home p,.home [data-home-status]{flex-basis:100%;margin:0}
button{font:inherit;font-size:14px;font-weight:600;padding:8px 14px;border:0;border-radius:10px;background:var(--snow);color:var(--card);cursor:pointer}
button:disabled{opacity:.6;cursor:default}
[data-home-status],[data-notify-status],[data-settings-status]{font-size:13px}
[data-home-status]:empty,[data-notify-status]:empty,[data-settings-status]:empty{display:none}
.notify{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px}
.acts{display:flex;flex-wrap:wrap;gap:8px}
.act,.copy{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
.act [data-notify-status],.copy [data-notify-status],.act [data-settings-status]{flex-basis:100%}
.welcome{display:flex;flex-direction:column;gap:10px}
.welcome-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.welcome-head h2{margin:0;font-size:20px;font-weight:800}
.welcome-head .act{justify-content:flex-end;text-align:right}
.welcome [data-hide-welcome]{background:var(--track);color:var(--ink)}
.card.welcome p.muted{margin:0}
.first{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px;font-size:14px}
.first li{flex-wrap:wrap;gap:6px 10px}
.first li>span{flex:1 1 12em;min-width:0}
.first a{color:var(--snow);font-weight:600}
.first [data-home-status]{flex-basis:100%;font-size:13px}
.first .done{color:var(--high)}
@media (display-mode:standalone){.welcome .addhome{display:none}}
.list details .note{margin:10px 0 0}
.list>a.row{color:var(--snow);font-weight:600;text-decoration:none}
.spots h3{margin:12px 0 0;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.spots ul{margin-top:4px}
.spots a{color:var(--snow)}
.suggest{display:flex;flex-direction:column;gap:10px;margin-top:10px;font-size:14px}
.suggest [hidden]{display:none}
.suggest .field{display:flex;flex-wrap:wrap;gap:8px;margin:0}
.suggest input:not([type]),.suggest select,.suggest textarea{font:inherit;font-size:16px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink);min-width:0}
.suggest .field input{flex:1 1 10em}
.suggest textarea{width:100%;box-sizing:border-box;resize:vertical}
.suggest a{color:var(--snow)}
.suggest .matches{padding:0;list-style:none}
.suggest .matches label{display:inline-flex;gap:6px;align-items:baseline}
.suggest .note{margin:0}
.suggest .credit-name{display:none;flex-direction:column;gap:4px;margin:0}
.suggest label:has([data-suggest-credit]:checked)+.credit-name{display:flex}
.suggest button .ico{vertical-align:-3px;margin-right:4px}
.suggest [data-suggest-status]:empty{display:none}
.suggest [data-suggest-status]{margin:0}
.steps{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:10px;font-size:14px}
.steps a{color:var(--snow)}
.steps code{padding:2px 6px;border-radius:6px;background:var(--track);color:var(--ink);font-size:13px;overflow-wrap:anywhere}
details .steps{margin-top:10px}
summary{cursor:pointer;font-weight:600}
details ul{margin:10px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:14px}
.about{display:flex;align-items:center;justify-content:center;gap:8px;margin:auto 0 0;font-size:13px;color:var(--muted)}
.about a{color:var(--snow)}
.bottom{padding:8px 16px calc(env(safe-area-inset-bottom) + 14px);border-top:1px solid var(--line)}
.run{margin:0 0 10px;text-align:center;font-size:13px;color:var(--muted)}
.dots{position:relative;display:flex;justify-content:center;gap:${DOT_GAP}px;width:max-content;margin:0 auto}
.dots span{width:${DOT}px;height:${DOT}px;border-radius:${DOT / 2}px;background:var(--dot)}
.dots .pill{position:absolute;left:${-(PILL - DOT) / 2}px;top:0;width:${PILL}px;height:${DOT}px;border-radius:${DOT / 2}px;background:var(--ink)}
.ico{flex:none;color:var(--muted)}
.ico-lift,.ico-splitboard,.ico-dog,.ico-piste{color:var(--accent)}
.icons li,.icons .li{display:flex;align-items:center;gap:10px}
.icons .ico-avalanche{color:var(--medium)}
.why{padding:14px 18px}
.why summary{list-style:none;display:flex;flex-direction:column;gap:8px;font-weight:400}
.why summary::-webkit-details-marker{display:none}
p.why,.why summary .reasons{display:flex;flex-direction:column;gap:8px;margin:0}
.more{display:flex;justify-content:space-between;align-items:center;font-size:13px}
.why[open] .chev{transform:rotate(90deg)}
.why ul.reasons{margin-top:10px}
.gauge{flex:none}
.gauge text{font:800 24px/1 -apple-system,system-ui,Roboto,"Segoe UI",sans-serif;fill:var(--ink)}
.dots3{display:inline-flex;gap:3px;vertical-align:middle}
.dots3 i{width:8px;height:8px;border-radius:4px;background:var(--track)}
.facts{display:flex;flex-wrap:wrap;gap:8px 10px;margin-top:12px}
.fact{display:inline-flex;flex-direction:column;align-items:center;gap:2px;min-width:34px;font-size:11px}
.cols{justify-content:space-between;flex-wrap:nowrap;gap:0}
.cols .fact{min-width:0}
.fact b{font-weight:700}
.fact small{font-size:9px;color:var(--muted)}
.fact .num{display:inline-flex;align-items:baseline;gap:1px}
.fact .pics{display:inline-flex;align-items:flex-end}
.problems{margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}
.problems .facts{margin-top:0}
.problem{display:inline-flex;flex-direction:column;align-items:center;gap:2px;font-size:12px}
.problem .pics{display:inline-flex;align-items:center;gap:4px}
.problem b{font-weight:700;font-size:13px}
.problems .when{display:block;margin-top:6px;font-size:12px}
.ava text{font:800 10px/1 -apple-system,system-ui,Roboto,"Segoe UI",sans-serif}
.ava .on-light{fill:#1f2329}.ava .on-dark{fill:#fff}.ava .plain{fill:currentColor}
.dots3.low .on{background:var(--low)}.dots3.medium .on{background:var(--medium)}.dots3.high .on{background:var(--high)}
.hero{position:relative;overflow:hidden;background:var(--snow-bg);border-radius:20px;padding:16px 18px 22px}
.hero>*{position:relative}
.hero .ridge{position:absolute;left:0;right:0;bottom:0;width:100%;height:64px}
.hero-top{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.hero-top .name{font-size:28px;font-weight:800;letter-spacing:-.02em}
.modeline{display:inline-flex;align-items:center;gap:6px}
.answer{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:8px}
.answer p.muted{margin:4px 0 0;font-size:14px}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.tile{display:flex;flex-direction:column;gap:4px;min-width:0;padding:12px;border-radius:16px;background:var(--card);color:inherit;text-decoration:none}
.tile.best{box-shadow:inset 0 0 0 2px var(--accent)}
.tm{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}
.ts{display:flex;justify-content:space-between;align-items:flex-end;gap:6px}
.ts>span{display:flex;flex-direction:column;min-width:0}
.tile .spot{font-size:16px;font-weight:800;line-height:1.15;overflow-wrap:anywhere}
.tile .day{font-size:13px;color:var(--muted)}
.week h2{margin:0 0 10px;font-size:16px}
.grid{display:grid;grid-template-columns:5.8em repeat(var(--days),1fr);gap:4px;align-items:center;font-size:12px}
.grid .h{text-align:center;color:var(--muted)}
.grid .h b{display:block}
.grid .m{display:flex;align-items:center;gap:4px;font-weight:600}
.cell{display:flex;align-items:center;justify-content:center;height:28px;border-radius:7px;background:var(--track);color:var(--ink);font-weight:700;text-decoration:none}
.cell.none{background:none}
.cell.worth{background:color-mix(in srgb,var(--high) 30%,var(--card))}
.cell.best{box-shadow:inset 0 0 0 2px var(--accent)}
.legend{display:block;margin:8px 0 0;font-size:12px;color:var(--muted)}
.star{display:inline-flex;flex:none;padding:4px;border-radius:8px;background:none;color:var(--muted);line-height:0}
.star .ico{color:inherit}
.star.on{color:var(--accent)}
.star[aria-pressed="true"] .ico-star,.star[aria-pressed="false"] .ico-starred{display:none}
.named{display:flex;align-items:center;gap:4px;min-width:0}
.named a,.answer h1 a{color:inherit;text-decoration:none}
li.starred{display:flex;justify-content:space-between;align-items:center;gap:8px}
div.row.scored,a.row.scored{display:flex;justify-content:space-between;align-items:center;gap:10px}
a.row.scored,a.cardlink{color:inherit;text-decoration:none}
a.cardlink{display:block}
.spotcard .modeline{font-weight:600}
.modeline .when{width:34px;font-size:13px;color:var(--muted)}
.lvl{display:inline-flex;line-height:0}
.pagestatus{flex:none;width:calc(100% - 32px);max-width:448px;margin:0 auto 8px;padding:10px 14px;border-radius:12px;background:var(--ink);color:var(--bg);font-size:14px;font-weight:600;text-align:center}
.pagestatus:empty{height:0;padding:0;margin:0;border:0;overflow:hidden}
`;

/**
 * The landing page's own look (#259), on top of `CSS`: one column that scrolls as a whole, the big button,
 * a numbered card per step. The app's colours, so it follows the phone's light or dark setting too.
 */
export const LANDING_CSS = `
.land{max-width:480px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 24px);display:flex;flex-direction:column;gap:14px}
.land>h2{margin:10px 0 0;font-size:20px;font-weight:800}
.intro{display:flex;flex-direction:column;align-items:center;gap:10px;padding:24px 18px 84px;text-align:center}
.intro .name{font-size:40px;font-weight:800;letter-spacing:-.02em;line-height:1}
.intro p{margin:0;font-size:16px;color:var(--muted)}
.cta{display:block;width:100%;margin-top:8px;padding:14px 18px;border-radius:14px;background:var(--snow);color:var(--card);font-size:18px;font-weight:700;text-align:center;text-decoration:none}
.sample .modeline{text-transform:none;letter-spacing:0}
.what{margin:0;padding:16px 18px}
.modes{display:inline-flex;gap:2px}
.setup{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px}
.setup li{display:flex;gap:12px;align-items:flex-start}
.setup .num{flex:none;display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:14px;background:var(--snow);color:var(--card);font-weight:800}
.setup h3{display:flex;align-items:center;gap:8px;margin:2px 0 4px;font-size:16px}
.setup p{margin:0;font-size:14px}
.setup p+p{margin-top:4px}
.land a{color:var(--snow)}
.land .cta{color:var(--card)}
.land .cta-in{background:none;border:2px solid var(--snow);padding:12px 16px;color:var(--snow)}
.cta-note{display:block;margin-top:2px;font-size:13px;font-weight:500;color:var(--muted)}
.land .about{flex-direction:column;gap:6px;margin:12px 0 0;text-align:center}
`;

/** A loop mark's chip (#365): a count or a reason, the dangerous one red; on a loop's details and the admin's page. */
const MARK_CHIP_CSS = `.tmchip{padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;background:var(--track);color:var(--ink)}
.tmchip.danger{background:var(--low);color:#fff}`;

/**
 * A spot's page's own look (#230), on top of `CSS`: one column that scrolls as a whole under its pinned bar (#387:
 * the way back, the spot's name small, the logo), a card per day with a row per mode, the range's snow card under
 * its day axis. The bar's name fades in as the big name scrolls up under the bar, by scrolling, no script, as Best's
 * header folds into the top bar (#162); without scroll-driven animations it stays hidden.
 */
export const SPOT_CSS = `
.spot{max-width:480px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 24px);display:flex;flex-direction:column;gap:14px}
.spotbar{position:sticky;top:0;z-index:10;display:flex;flex-direction:column;gap:6px;margin:calc(-16px - env(safe-area-inset-top)) -16px 0;padding:calc(env(safe-area-inset-top) + 10px) 16px 8px;background:var(--bg);border-bottom:1px solid var(--line)}
.spotbar .home{display:flex;align-items:center;gap:8px;height:34px;align-self:flex-start;color:inherit;text-decoration:none}
.spotbar .home .name{font-size:20px;font-weight:800;letter-spacing:-.01em}
.barrow{display:flex;align-items:center;gap:12px}
.back{align-self:flex-start;font-weight:600;color:var(--snow);text-decoration:none}
.spotbar .back{align-self:auto;flex:none}
.barname{flex:1;min-width:0;text-align:right;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:0}
@supports (animation-timeline: view()) and (timeline-scope: none){
.spot{timeline-scope:--spotname}
.spothead h1{view-timeline:--spotname block;view-timeline-inset:calc(env(safe-area-inset-top) + 80px) 0}
.barname{animation:barname linear both;animation-timeline:--spotname;animation-range:exit 50% exit 100%}
@keyframes barname{from{opacity:0}to{opacity:1}}
}
.spothead p.muted{margin:4px 0 0}
.spot .sub{margin-top:8px}
.card.day{scroll-margin-top:calc(env(safe-area-inset-top) + 96px)}
.card.day:target{animation:daytarget 2s ease-out forwards}
@keyframes daytarget{from{outline:2px solid var(--accent)}to{outline:2px solid transparent}}
@media (prefers-reduced-motion:reduce){.card.day:target{animation:none;outline:2px solid var(--accent)}}
.spot .side{font-size:12px;text-transform:none;letter-spacing:0}
.dayinfo summary{list-style:none;display:block;font-weight:400;cursor:pointer}
.dayinfo summary::-webkit-details-marker{display:none}
.spotsnow{display:flex;flex-direction:column;gap:4px}
.spot .pagestatus{position:fixed;left:0;right:0;bottom:calc(env(safe-area-inset-bottom) + 16px);margin:0 auto}
.tours [hidden]{display:none}
.tours [data-tours-open]{margin-top:10px}
.tbox{display:flex;flex-direction:column;gap:10px;margin-top:10px}
.tframe{display:flex;flex-direction:column;gap:8px}
.tbar{display:flex;justify-content:space-between;align-items:center;gap:8px}
.views{display:inline-flex;border-radius:10px;overflow:hidden;background:var(--track)}
.views button{border-radius:0;background:none;color:var(--ink);padding:6px 12px}
.views button[aria-pressed=true],.t3d[aria-pressed=true],.tlayers[aria-expanded=true]{background:var(--ink);color:var(--card)}
.t3d,.tlayers{background:var(--track);color:var(--ink)}
.tbar .t3d{margin-right:auto;padding:6px 12px}
.tmap{height:62vh;min-height:320px;max-height:640px;border-radius:12px;overflow:hidden;background:var(--track)}
.tsheet{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--line);border-radius:12px}
.tsheet fieldset{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.tsheet legend{font-weight:600;margin-bottom:4px}
.tlinks{display:flex;flex-wrap:wrap;gap:4px 12px;margin:0;padding:0;list-style:none}
.tlinks a,.tcredits a,.tdetails a{color:var(--snow)}
.tcredits{font-size:12px;margin:0}
.tlegend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:6px 10px;border-radius:10px;background:#f6f4ef;color:#1f2329;font-size:12px}
.tlegend .muted{color:#4a5058}
.tlegend .sw{display:inline-block;width:26px;height:5px;border-radius:3px}
.tlegend .sw.up{height:0;border-top:3px dashed;border-radius:0}
.tlegend .sw.zone{width:18px;height:12px;border:1.5px dashed;border-radius:2px;background:repeating-linear-gradient(135deg,currentColor 0 1.5px,transparent 1.5px 5px)}
.tsteeps{display:inline-flex;gap:2px}
.tsteep{padding:0 5px;border-radius:6px;font-size:12px;font-weight:600;color:#1f2329;background:var(--track)}
.tsteep.line{padding:0 3px;border:2px solid;background:transparent}
.tlevel{display:inline-flex;align-items:center;gap:4px}
.tlist h3{margin:8px 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.tloops{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px}
.tloop{display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;background:var(--bg);color:var(--ink);font-weight:400;text-align:left}
.tloop[aria-pressed=true]{outline:2px solid var(--high)}
.tname{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.tfig{color:var(--muted)}
.tdetails{padding:12px;border-radius:12px;background:var(--bg)}
.thead{display:flex;align-items:center;gap:8px}
.thead b{flex:1}
.tclose{background:var(--track);color:var(--ink);padding:2px 10px}
.tdetails .tloops{margin-top:10px}
.tdetails .tloop{background:var(--card)}
.tfacts{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:10px 0}
.tfacts div{display:contents}
.tfacts dt{color:var(--muted)}
.tfacts dd{margin:0}
.tzones{margin:0;padding-left:16px}
.tprofile{display:block;width:100%;height:auto;margin:6px 0 4px}
.tprofile text{font-size:11px;font-weight:600;fill:var(--ink)}
.tpkey{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-bottom:8px;font-size:12px}
.tgpxrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:8px}
.tgpx{display:inline-flex;align-items:center;gap:4px;height:36px;padding:0 14px 0 10px;border-radius:18px;white-space:nowrap;background:var(--track);color:var(--ink)}
.tgpxrow .twatch,.tmark{flex:none;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;border-radius:50%;background:var(--track);color:var(--ink);text-decoration:none}
.tmark[aria-pressed=true]{background:var(--ink);color:var(--card)}
.tgpxrow .ico{color:inherit}
.tmark[aria-expanded=true]{outline:2px solid var(--ink)}
.twhen{display:inline-flex;align-items:center;gap:6px;font-size:14px;color:var(--muted)}
.tgpxrow .twhen{flex-basis:100%}
.twhen input{font:inherit;font-size:16px;height:36px;box-sizing:border-box;padding:0 12px;border:0;border-radius:18px;background:var(--track);color:var(--ink)}
.tmarks,.treasons{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
${MARK_CHIP_CSS}
.treasons .tmchip[aria-pressed=true]{background:var(--ink);color:var(--card)}
.treasons .tmchip.danger[aria-pressed=true]{outline:2px solid var(--ink)}
.treport{display:flex;flex-direction:column;gap:6px;margin-bottom:8px}
.treport textarea{font:inherit;font-size:16px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
.tsend{display:flex;gap:6px}
.tstatus{margin:0}
.tstatus:empty{height:0}
`;

/**
 * The ask page's (#270) and the admin's requests page's own look, on top of `CSS`: one column that scrolls as a
 * whole, the back link, the form's field and button full width, a row per request with its two buttons.
 */
export const ASK_CSS = `
.ask{max-width:480px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 16px) 16px calc(env(safe-area-inset-bottom) + 24px);display:flex;flex-direction:column;gap:14px}
.ask .back{align-self:flex-start;font-weight:600;color:var(--snow);text-decoration:none}
.askhead{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center}
.askhead p.muted{margin:0}
.askform{display:flex;flex-direction:column;gap:10px}
.askform label{font-weight:600}
.askform input{font:inherit;font-size:16px;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--bg);color:var(--ink)}
.askform button{padding:12px 18px;font-size:16px}
.outcome{display:flex;align-items:center;gap:10px;margin:0}
.outcome .ico-bell{color:var(--snow)}
.request{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 12px}
.request>span:first-child{display:flex;flex-direction:column;min-width:0;overflow-wrap:anywhere}
.request .note{white-space:pre-wrap}
.request .gone{color:var(--low);font-weight:600}
${MARK_CHIP_CSS}
.request .decline{background:var(--track);color:var(--ink)}
.request a{color:var(--snow);font-weight:600;overflow-wrap:anywhere}
.ask .pagestatus{position:fixed;left:0;right:0;bottom:calc(env(safe-area-inset-bottom) + 16px);margin:0 auto}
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
