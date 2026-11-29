// G15: cropping a photo for an avatar should work with a thumb (pinch) as well
// as a mouse, and a dead image should never be a broken-image glyph.
import fs from 'node:fs';
import { loadSlice, makeRunner } from './harness.js';

const { eq, ok, done } = makeRunner();

const U = (() => {
  try { return loadSlice('/* AVATAR-CROP-START */', '/* AVATAR-CROP-END */'); }
  catch (e) { ok('the crop helpers are present', false, e.message); return {}; }
})();

const { avatarCropZoom, avatarCropClamp, avatarCropCentered } = U;

// ── pinch zoom ─────────────────────────────────────────────────
eq('fingers apart double the zoom', Math.round(avatarCropZoom(1, 100, 200) * 100) / 100, 2);
eq('pinching in halves it', Math.round(avatarCropZoom(2, 200, 100) * 100) / 100, 1);
eq('it cannot zoom out past fitting the frame', avatarCropZoom(1, 200, 20), 1);
eq('it cannot zoom past the ceiling', avatarCropZoom(2.9, 100, 500), 3);
eq('a still pinch changes nothing', avatarCropZoom(1.7, 120, 120), 1.7);
eq('a zero starting distance is treated as one pixel', avatarCropZoom(1, 0, 100), 3);
eq('a zero ending distance keeps the zoom', avatarCropZoom(1.4, 120, 0), 1.4);
eq('nonsense zoom falls back to fitting the frame', avatarCropZoom('nope', 100, 200), 2);

// ── clamping ───────────────────────────────────────────────────
{
  const scaled = { w: 400, h: 320 };
  eq('an image inside the frame stays where it is', avatarCropClamp(-20, -10, scaled.w, scaled.h, 280), { x: -20, y: -10 });
  eq('it cannot be dragged off the right edge', avatarCropClamp(30, -10, scaled.w, scaled.h, 280), { x: 0, y: -10 });
  eq('it cannot be dragged off the bottom edge', avatarCropClamp(-50, -90, scaled.w, scaled.h, 280), { x: -50, y: -40 });
  eq('it cannot leave a gap on the left', avatarCropClamp(-999, -999, scaled.w, scaled.h, 280), { x: -120, y: -40 });
  eq('a NaN offset is ignored', avatarCropClamp('x', undefined, scaled.w, scaled.h, 280), { x: 0, y: 0 });
}

// ── centring ───────────────────────────────────────────────────
{
  const landscape = avatarCropCentered(800, 600, Math.max(280 / 800, 280 / 600), 1, 280);
  eq('a landscape photo is centred horizontally', Math.round(landscape.x), -47);
  eq('and fills the frame vertically', Math.round(landscape.y), 0);

  const portrait = avatarCropCentered(600, 1200, Math.max(280 / 600, 280 / 1200), 1, 280);
  eq('a portrait photo is centred vertically', Math.round(portrait.y), -140);
  eq('and fills the frame horizontally', Math.round(portrait.x), 0);
}

// ── the modal wiring ───────────────────────────────────────────
{
  const modals = fs.readFileSync(new URL('../src/hmm-modals.jsx', import.meta.url), 'utf8');
  const utils = fs.readFileSync(new URL('../src/hmm-utils.jsx', import.meta.url), 'utf8');

  ok('the zoom range lives in one place', /AVATAR_CROP_MIN_ZOOM = 1;/.test(utils) && /AVATAR_CROP_MAX_ZOOM = 3;/.test(utils));
  ok('the helpers are published for the modals', /avatarCropZoom, avatarCropClamp, avatarCropCentered, AVATAR_CROP_MIN_ZOOM, AVATAR_CROP_MAX_ZOOM/.test(utils));
  ok('the crop box tracks every pointer', /const pointersRef = useRef\(new Map\(\)\);/.test(modals));
  ok('a second finger starts a pinch', /pinchRef\.current = \{[\s\S]{0,200}?dist: Math\.hypot/.test(modals));
  ok('the pinch zooms around its own midpoint', /p\.cx - \(p\.cx - p\.pos\.x\) \* ratio/.test(modals));
  ok('letting go forgets the pinch', /pointersRef\.current\.delete\(e\.pointerId\)/.test(modals) && /pointersRef\.current\.size < 2\) pinchRef\.current = null/.test(modals));
  ok('the slider is bound to the shared range', /min=\{AVATAR_CROP_MIN_ZOOM\} max=\{AVATAR_CROP_MAX_ZOOM\}/.test(modals));
  ok('there is a reset button and a double-click reset', /onClick=\{resetCrop\}/.test(modals) && /onDoubleClick=\{resetCrop\}/.test(modals));
  ok('a cancelled gesture does not leave a drag behind', /onPointerCancel=\{onPointerUp\}/.test(modals));
  ok('the hint names both gestures', /pinch or slide to zoom/.test(modals));
  ok('uploading a photo crops it in the character editor', modals.match(/cropSrc && <AvatarCropModal/g)?.length === 2);
  ok('a broken avatar in the editor falls back to initials', /const \[avatarBroken, setAvatarBroken\] = useState\(false\)/.test(modals) && /onError=\{\(\) => setAvatarBroken\(true\)\}/.test(modals));
  ok('the fallback clears when a new URL is typed', /useEffect\(\(\) => \{ setAvatarBroken\(false\); \}, \[avatarPreview\]\)/.test(modals));
}

done();
