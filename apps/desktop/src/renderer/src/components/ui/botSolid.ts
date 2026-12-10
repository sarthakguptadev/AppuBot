/**
 * The bot avatar as markup: the app's BotAvatar.tsx and the agent cursor's overlay page (main/electron/agentCursorPage.ts)
 * both draw this, so the bot on the screen is the one in the app. Pure TS on purpose (tsconfig.node.json includes it).
 *
 * The body is one flat shape in the bot's colour and never changes as the head turns; the face (the visor and both
 * eyes, and the happy eyes' arcs) is drawn over it, cut to it, where chat-core's botFace puts it: painted on a sphere
 * under the body's front, so as the head turns the visor slides round toward the body's edge and narrows there, the
 * eyes with it (chat-core botRig.ts). BotAvatar.tsx moves it by rewriting those few paths each frame while it moves
 * (chat-core botFaceDraw); the body's own motion (the hops, the squash, collapsing into the dots) is CSS on the layers round it.
 *
 * Layers (each its own element, so the CSS motion moves each with transforms alone, which the compositor runs off the
 * main thread): .ab-bot-fill › joy › act › body › tilt › morph › turn › .ab-bot-shape › the svg (the body, then the face
 * cut to it: .ab-bot-visor, and in .ab-bot-look each .ab-bot-eye and .ab-bot-smile); beside the shape the plain dot and
 * the three dots it collapses into while thinking. A body with moving parts (chat-core BOT_PARTS: a cat's ears, a
 * robot's antenna) draws its hull in the svg and each part behind it, in a .ab-bot-part layer of its own that turns
 * round the part's pivot. A picture (a photo character) is drawn as a round photo instead, with no face.
 */
import { BOT_DOTS, BOT_FACE_REST, botBoxPath, botFace, botFaceGeo, botSmilePath, type BotAvatarLook, type BotFaceNodes, type BotFacePose, type BotFaceView } from '@appubot/chat-core';

const n = (v: number) => String(+v.toFixed(3));
const attr = (v: string) => v.replace(/[&"<>']/g, (c) => '&#' + c.charCodeAt(0) + ';');

/** A round dot, its middle at (x, y). */
const disc = (cls: string, x: number, y: number, r: number, fill: string, extra = '') =>
  '<span class="' + cls + '" style="left:' + n(x - r) + 'px;top:' + n(y - r) + 'px;width:' + n(2 * r) + 'px;height:' + n(2 * r) + 'px;background:' + attr(fill) + extra + '"></span>';

/** The face's drawing: the visor, each eye and each happy eye's arc, as botFace puts them. */
function faceSvg(look: BotAvatarLook, view: BotFaceView): string {
  const eyes = view.eyes.map((e) => '<path class="ab-bot-eye" d="' + botBoxPath(e) + '" fill="' + attr(look.eye) + '" opacity="' + n(view.open) + '"/>').join('');
  const smiles = view.smiles.map((s) => '<path class="ab-bot-smile" d="' + botSmilePath(s) + '" fill="none" stroke="' + attr(look.eye) + '" stroke-width="' + n(s.w) + '" stroke-linecap="round" opacity="' + n(s.o) + '"/>').join('');
  return '<path class="ab-bot-visor" d="' + botBoxPath(view.visor) + '" fill="' + attr(look.glass[0]) + '"/><g class="ab-bot-look">' + eyes + smiles + '</g>';
}

/**
 * The inside of an avatar's 100×100 stage (above). middle is the body's middle (chat-core BOT_MIDDLE), which everything
 * turns round. id names the face's cut (unique on the page). pose: the face's pose to draw (facing you by default).
 * photo: a picture's URL, drawn round in place of the body and face.
 */
export function botSolidHtml(o: { look: BotAvatarLook; middle: number; id: string; pose?: BotFacePose; photo?: string }): string {
  const { look, middle } = o;
  const fill = look.fill[1];
  let shape: string;
  if (o.photo) {
    shape = '<span class="ab-bot-shape"><span class="ab-bot-photo"><img src="' + attr(o.photo) + '" alt="" draggable="false"></span></span>';
  } else {
    const view = botFace(botFaceGeo(look), o.pose ?? BOT_FACE_REST);
    const hull = (d: string) => (d ? '<path class="ab-bot-hull' + (look.outline ? ' ab-bot-light' : '') + '" d="' + attr(d) + '" fill="' + attr(fill) + '"/>' : '');
    const parts = (look.parts?.parts ?? []).map((p) => '<span class="ab-bot-part ab-bot-part-' + p.name + '" style="transform-origin:' + n(p.x) + 'px ' + n(p.y) + 'px">'
      + '<svg class="ab-bot-svg" viewBox="0 0 100 100" width="100" height="100" overflow="visible" aria-hidden="true">' + hull(p.d) + '</svg></span>').join('');
    shape = '<span class="ab-bot-shape">' + parts + '<svg class="ab-bot-svg" viewBox="0 0 100 100" width="100" height="100" overflow="visible" aria-hidden="true">'
      + '<defs><clipPath id="' + attr(o.id) + '"><path d="' + attr(look.body) + '"/></clipPath></defs>'
      + hull(look.parts ? look.parts.hull : look.body)
      + '<g clip-path="url(#' + attr(o.id) + ')">' + faceSvg(look, view) + '</g></svg></span>';
  }
  const dots = [-1, 0, 1].map((k) => {
    const x = 50 + k * BOT_DOTS.gap;
    const r = BOT_DOTS.r;
    return '<span class="' + (k ? 'ab-bot-side' : 'ab-bot-mid') + '" style="left:' + n(x - r) + 'px;top:' + n(middle - r) + 'px;width:' + n(2 * r) + 'px;height:' + n(2 * r) + 'px">'
      + disc('ab-bot-dot ab-bot-dot-' + (k + 1), r, r, r, fill) + '</span>';
  }).join('');
  return '<span class="ab-bot-fill" style="translate:0 ' + n(50 - middle) + 'px"><span class="ab-bot-joy"><span class="ab-bot-act"><span class="ab-bot-body"><span class="ab-bot-tilt">'
    + '<span class="ab-bot-morph" style="transform-origin:50px ' + n(middle) + 'px">'
    + '<span class="ab-bot-turn">' + shape + '</span>'
    + disc('ab-bot-core', 50, middle, BOT_DOTS.r / BOT_DOTS.scale, fill)
    + '</span>'
    + '<span class="ab-bot-dots">' + dots + '</span>'
    + '</span></span></span></span></span>';
}

/** The face's paths in a drawn avatar, to move it (chat-core botFaceDraw); null for a picture. */
export function faceNodes(root: ParentNode): BotFaceNodes | null {
  const visor = root.querySelector('.ab-bot-visor');
  if (!visor) return null;
  return { visor, eyes: Array.from(root.querySelectorAll('.ab-bot-eye')), smiles: Array.from(root.querySelectorAll('.ab-bot-smile')), last: [] };
}
