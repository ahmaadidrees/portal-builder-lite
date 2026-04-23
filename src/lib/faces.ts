import type { CubeDirection, ScenePalette, ScenePayload } from "../types";

function encodeSvg(svg: string) {
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildSkyFace(scene: ScenePayload) {
  const title = escapeXml(scene.title);
  const mood = escapeXml(scene.ambience);

  return encodeSvg(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
      <defs>
        <radialGradient id="glow" cx="50%" cy="38%" r="58%">
          <stop offset="0%" stop-color="${scene.palette.accent}" stop-opacity="0.95" />
          <stop offset="52%" stop-color="${scene.palette.sky}" stop-opacity="0.82" />
          <stop offset="100%" stop-color="#07111e" stop-opacity="1" />
        </radialGradient>
      </defs>
      <rect width="1024" height="1024" fill="url(#glow)" />
      <circle cx="512" cy="310" r="126" fill="${scene.palette.accent}" fill-opacity="0.26" />
      <circle cx="768" cy="220" r="4" fill="#ffffff" fill-opacity="0.85" />
      <circle cx="286" cy="198" r="3" fill="#ffffff" fill-opacity="0.72" />
      <circle cx="692" cy="394" r="2.5" fill="#ffffff" fill-opacity="0.62" />
      <circle cx="192" cy="482" r="3" fill="#ffffff" fill-opacity="0.58" />
      <path d="M 0 674 C 258 624 480 716 1024 624 L 1024 1024 L 0 1024 Z" fill="#06101a" fill-opacity="0.38" />
      <text x="72" y="874" fill="white" fill-opacity="0.85" font-size="56" font-family="Georgia, serif">${title}</text>
      <text x="72" y="932" fill="white" fill-opacity="0.56" font-size="28" font-family="Helvetica, Arial, sans-serif">${mood}</text>
    </svg>
  `);
}

function buildGroundFace(scene: ScenePayload) {
  const era = escapeXml(scene.eraLabel);

  return encodeSvg(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
      <defs>
        <linearGradient id="floor" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${scene.palette.ground}" />
          <stop offset="52%" stop-color="${scene.palette.horizon}" />
          <stop offset="100%" stop-color="#130f0d" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" fill="url(#floor)" />
      <path d="M 0 0 L 1024 0 L 1024 220 C 768 178 342 236 0 156 Z" fill="#000000" fill-opacity="0.16" />
      <g stroke="rgba(255,255,255,0.08)" stroke-width="2">
        <line x1="128" y1="0" x2="128" y2="1024" />
        <line x1="320" y1="0" x2="320" y2="1024" />
        <line x1="512" y1="0" x2="512" y2="1024" />
        <line x1="704" y1="0" x2="704" y2="1024" />
        <line x1="896" y1="0" x2="896" y2="1024" />
        <line x1="0" y1="192" x2="1024" y2="192" />
        <line x1="0" y1="384" x2="1024" y2="384" />
        <line x1="0" y1="576" x2="1024" y2="576" />
        <line x1="0" y1="768" x2="1024" y2="768" />
        <line x1="0" y1="960" x2="1024" y2="960" />
      </g>
      <text x="74" y="936" fill="white" fill-opacity="0.42" font-size="34" font-family="Helvetica, Arial, sans-serif">${era}</text>
    </svg>
  `);
}

export function buildDemoPanorama(scene: ScenePayload) {
  const title = escapeXml(scene.title);
  const era = escapeXml(scene.eraLabel);
  const ambience = escapeXml(scene.ambience);

  return encodeSvg(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 1024">
      <defs>
        <linearGradient id="sky" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#0d1620" />
          <stop offset="18%" stop-color="${scene.palette.sky}" />
          <stop offset="50%" stop-color="${scene.palette.horizon}" />
          <stop offset="82%" stop-color="${scene.palette.sky}" />
          <stop offset="100%" stop-color="#0d1620" />
        </linearGradient>
        <linearGradient id="ground" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="${scene.palette.ground}" stop-opacity="0.35" />
          <stop offset="100%" stop-color="#090705" />
        </linearGradient>
      </defs>
      <rect width="2048" height="1024" fill="url(#sky)" />
      <circle cx="1014" cy="254" r="116" fill="${scene.palette.accent}" fill-opacity="0.24" />
      <path d="M0 558 C260 490 424 468 662 514 C860 552 1030 618 1240 552 C1512 466 1734 510 2048 438 L2048 1024 L0 1024 Z" fill="#15100d" fill-opacity="0.52" />
      <path d="M0 694 C238 634 520 642 764 690 C1068 750 1270 738 1538 668 C1744 614 1906 638 2048 662 L2048 1024 L0 1024 Z" fill="url(#ground)" />
      <path d="M96 604 L248 390 L402 604 Z" fill="rgba(255,255,255,0.11)" />
      <path d="M420 612 L610 354 L790 612 Z" fill="rgba(255,255,255,0.08)" />
      <path d="M1264 602 L1440 376 L1624 602 Z" fill="rgba(255,255,255,0.1)" />
      <path d="M1658 622 L1830 420 L1998 622 Z" fill="rgba(255,255,255,0.075)" />
      <text x="92" y="118" fill="white" fill-opacity="0.86" font-size="74" font-family="Georgia, serif">${title}</text>
      <text x="92" y="174" fill="white" fill-opacity="0.56" font-size="30" font-family="Helvetica, Arial, sans-serif">${era}</text>
      <text x="92" y="928" fill="white" fill-opacity="0.50" font-size="28" font-family="Helvetica, Arial, sans-serif">${ambience}</text>
    </svg>
  `);
}

function buildFallbackSide(scene: ScenePayload, direction: "front" | "right" | "back" | "left") {
  const label = escapeXml(direction);
  const caption = escapeXml(scene.captions[direction]);

  return encodeSvg(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${scene.palette.sky}" />
          <stop offset="52%" stop-color="${scene.palette.horizon}" />
          <stop offset="100%" stop-color="${scene.palette.ground}" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" fill="url(#bg)" />
      <path d="M 0 656 C 198 580 348 540 512 574 C 670 608 810 678 1024 586 L 1024 1024 L 0 1024 Z" fill="#140f0c" fill-opacity="0.35" />
      <circle cx="810" cy="186" r="82" fill="${scene.palette.accent}" fill-opacity="0.22" />
      <text x="72" y="116" fill="white" fill-opacity="0.82" font-size="78" font-family="Georgia, serif">${label}</text>
      <text x="72" y="180" fill="white" fill-opacity="0.58" font-size="28" font-family="Helvetica, Arial, sans-serif">${caption}</text>
    </svg>
  `);
}

export function buildCubeImages(scene: ScenePayload): Record<CubeDirection, string> {
  return {
    front: scene.images.front || buildFallbackSide(scene, "front"),
    right: scene.images.right || buildFallbackSide(scene, "right"),
    back: scene.images.back || buildFallbackSide(scene, "back"),
    left: scene.images.left || buildFallbackSide(scene, "left"),
    top: buildSkyFace(scene),
    bottom: buildGroundFace(scene),
  };
}

export function paletteSwatchStyle(palette: ScenePalette) {
  return {
    background: `linear-gradient(135deg, ${palette.sky} 0%, ${palette.horizon} 42%, ${palette.accent} 68%, ${palette.ground} 100%)`,
  };
}
