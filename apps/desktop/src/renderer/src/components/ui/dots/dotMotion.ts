/**
 * The dots' motion (DotAvatar), CSS only. Layers, outside in: `.d-hop` (hops, jolts, shakes), `.d-sway` (leans, round
 * the body's foot), `.d-breathe` (squash and stretch, round the foot), the face's `.d-look` (where it looks), each
 * eye's `.d-eye` (blinks, round its own middle). `--dd` offsets each dot's loops. Lengths are the 120-unit box's.
 */
export const DOT_MOTION_CSS = `
.ab-dot{overflow:visible;color:color-mix(in srgb,var(--ab-fg,#888) 55%,transparent)}
.ab-dot .d-sway,.ab-dot .d-breathe{transform-origin:0px 40px}
.ab-dot .d-eye{transform-box:fill-box;transform-origin:center;animation:ab-dot-blink 5.2s infinite var(--dd,0s)}
.ab-dot .d-breathe{animation:ab-dot-breathe 3.4s ease-in-out infinite var(--dd,0s)}
.ab-dot .d-look,.ab-dot .d-brow{transition:transform .35s cubic-bezier(.3,.7,.3,1)}
@keyframes ab-dot-blink{0%,93%,100%{transform:scaleY(1)}96%{transform:scaleY(.08)}}
@keyframes ab-dot-breathe{0%,100%{transform:scale(1,1)}50%{transform:scale(1.022,.978)}}

.ab-dot[data-state=idle] .d-look{animation:ab-dot-wander 10s ease-in-out infinite var(--dd,0s)}
@keyframes ab-dot-wander{0%,16%,100%{transform:translate(0,0)}22%,38%{transform:translate(4px,-1.5px)}46%,60%{transform:translate(-4px,.5px)}68%,88%{transform:translate(1px,2px)}}

.ab-dot[data-state=listening] .d-hop{animation:ab-dot-nod 1.9s ease-in-out infinite}
.ab-dot[data-state=listening] .d-look{transform:translate(0,1.5px)}
.ab-dot[data-state=listening] .d-brow{transform:translateY(-2px)}
@keyframes ab-dot-nod{0%,44%,100%{transform:translateY(0)}11%,33%{transform:translateY(2.6px)}22%{transform:translateY(0)}}

.ab-dot[data-state=thinking] .d-look{animation:ab-dot-ponder 3.2s ease-in-out infinite}
.ab-dot[data-state=thinking] .d-sway{animation:ab-dot-sway 3.2s ease-in-out infinite}
.ab-dot[data-state=thinking] .d-eye{animation:ab-dot-squeeze 3.2s ease-in-out infinite}
.ab-dot[data-state=thinking] .d-bubble circle{opacity:.25;animation:ab-dot-bubble 1.4s ease-in-out infinite}
.ab-dot[data-state=thinking] .d-bubble circle:nth-child(2){animation-delay:.2s}
.ab-dot[data-state=thinking] .d-bubble circle:nth-child(3){animation-delay:.4s}
@keyframes ab-dot-ponder{0%,100%{transform:translate(5px,-5px)}45%{transform:translate(2px,-6px)}70%{transform:translate(6px,-4px)}}
@keyframes ab-dot-sway{0%,100%{transform:rotate(3deg)}50%{transform:rotate(-1.5deg)}}
@keyframes ab-dot-squeeze{0%,100%{transform:scaleY(.82)}60%{transform:scaleY(.7)}63%{transform:scaleY(.1)}66%{transform:scaleY(.82)}}
@keyframes ab-dot-bubble{0%,100%{opacity:.25;transform:translateY(0)}40%{opacity:1;transform:translateY(-2px)}}

.ab-dot[data-state=writing] .d-look{animation:ab-dot-read 1.5s ease-in-out infinite}
.ab-dot[data-state=writing] .d-sway{transform:rotate(-2deg)}
.ab-dot[data-state=writing] .d-lines rect{transform-box:fill-box;transform-origin:left center;animation:ab-dot-type 2.1s ease-out infinite}
.ab-dot[data-state=writing] .d-lines rect:nth-child(2){animation-delay:.35s}
.ab-dot[data-state=writing] .d-lines rect:nth-child(3){animation-delay:.7s}
@keyframes ab-dot-read{0%,100%{transform:translate(-3px,5px)}50%{transform:translate(3px,5px)}}
@keyframes ab-dot-type{0%{transform:scaleX(0);opacity:0}30%{transform:scaleX(1);opacity:1}85%{opacity:1}100%{transform:scaleX(1);opacity:0}}

.ab-dot[data-state=success] .d-hop{animation:ab-dot-hop 1.7s cubic-bezier(.3,0,.3,1) infinite}
.ab-dot[data-state=success] .d-breathe{animation:ab-dot-squash 1.7s ease-in-out infinite}
.ab-dot .d-sparks path{transform-box:fill-box;transform-origin:center;animation:ab-dot-twinkle 1.7s ease-in-out infinite}
.ab-dot .d-sparks path:nth-child(2){animation-delay:.3s}
.ab-dot .d-sparks path:nth-child(3){animation-delay:.6s}
@keyframes ab-dot-hop{0%,58%,100%{transform:translateY(0)}20%{transform:translateY(-10px)}38%{transform:translateY(0)}46%{transform:translateY(-2.5px)}}
@keyframes ab-dot-squash{0%,58%,100%{transform:scale(1,1)}6%{transform:scale(1.08,.92)}20%{transform:scale(.95,1.06)}38%{transform:scale(1.1,.9)}46%{transform:scale(1,1)}}
@keyframes ab-dot-twinkle{0%,100%{transform:scale(.2) rotate(0);opacity:0}35%{transform:scale(1) rotate(45deg);opacity:1}70%{transform:scale(.6) rotate(90deg);opacity:.6}}

.ab-dot[data-state=alert] .d-hop{animation:ab-dot-jolt 2.6s ease-out infinite}
.ab-dot[data-state=alert] .d-look{transform:translate(0,-2px) scale(1.1)}
.ab-dot .d-badge circle:last-of-type{transform-box:fill-box;transform-origin:center}
.ab-dot[data-state=alert] .d-badge circle:nth-of-type(2){animation:ab-dot-pulse 1.3s ease-in-out infinite}
@keyframes ab-dot-jolt{0%,14%,100%{transform:translate(0,0)}2%{transform:translate(0,-5px)}5%{transform:translate(-1.6px,0)}8%{transform:translate(1.6px,0)}11%{transform:translate(-.8px,0)}}
@keyframes ab-dot-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.18)}}

.ab-dot[data-state=error] .d-hop{animation:ab-dot-shake 2.8s ease-in-out infinite}
.ab-dot[data-state=error] .d-look{transform:translate(0,3px)}
.ab-dot[data-state=error] .d-sway{transform:rotate(-4deg)}
@keyframes ab-dot-shake{0%,22%,100%{transform:translateX(0)}3%{transform:translateX(-3.2px)}6%{transform:translateX(3.2px)}9%{transform:translateX(-2.6px)}12%{transform:translateX(2px)}15%{transform:translateX(-1.2px)}18%{transform:translateX(.6px)}}

.ab-dot[data-state=asleep] .d-breathe{animation:ab-dot-sleep 5s ease-in-out infinite var(--dd,0s)}
.ab-dot[data-state=asleep] .d-sway{transform:rotate(-6deg)}
.ab-dot[data-state=asleep] .d-look{transform:translate(0,4px)}
.ab-dot[data-state=asleep] .d-eye{animation:none}
.ab-dot[data-state=asleep] .d-zzz text{opacity:0;animation:ab-dot-z 3.6s ease-out infinite}
.ab-dot[data-state=asleep] .d-zzz text:nth-child(2){animation-delay:1.2s}
.ab-dot[data-state=asleep] .d-zzz text:nth-child(3){animation-delay:2.4s}
@keyframes ab-dot-sleep{0%,100%{transform:scale(1,1)}50%{transform:scale(1.045,.95)}}
@keyframes ab-dot-z{0%{opacity:0;transform:translate(-4px,6px)}25%{opacity:1}100%{opacity:0;transform:translate(6px,-8px)}}

.ab-dot[data-act=hop] .d-hop{animation:ab-dot-hop 1.7s cubic-bezier(.3,0,.3,1) 1}
.ab-dot[data-act=hop] .d-breathe{animation:ab-dot-squash 1.7s ease-in-out 1}
.ab-dot[data-act=nod] .d-hop{animation:ab-dot-nod 1.7s ease-in-out 1}
.ab-dot[data-act=glance] .d-look{animation:ab-dot-glance 1.7s ease-in-out 1}
.ab-dot[data-act=wiggle] .d-sway{animation:ab-dot-wiggle 1.2s ease-in-out 1}
.ab-dot[data-act=beam] .d-hop{animation:ab-dot-hop 1.7s cubic-bezier(.3,0,.3,1) 1}
@keyframes ab-dot-glance{0%,100%{transform:translate(0,0)}20%,45%{transform:translate(-6px,-1px)}60%,85%{transform:translate(6px,-1px)}}
@keyframes ab-dot-wiggle{0%,100%{transform:rotate(0)}20%{transform:rotate(-7deg)}45%{transform:rotate(6deg)}70%{transform:rotate(-3deg)}}

.ab-dot[data-still] *{animation:none!important;transition:none!important}
@media (prefers-reduced-motion: reduce){.ab-dot *{animation:none!important;transition:none!important}}
`;
