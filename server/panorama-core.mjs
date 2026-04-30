import fs from "node:fs";
import path from "node:path";

export function getApiKey(rootDir = process.cwd()) {
  if (process.env.OPENAI_API_KEY?.trim()) {
    return process.env.OPENAI_API_KEY.trim();
  }

  for (const envFile of [".env.local", ".env"]) {
    const envPath = path.join(rootDir, envFile);

    if (!fs.existsSync(envPath)) {
      continue;
    }

    const envText = fs.readFileSync(envPath, "utf8");
    const match = envText.match(/^OPENAI_API_KEY=(.+)$/m);
    const apiKey = match?.[1]?.trim().replace(/^["']|["']$/g, "");

    if (apiKey) {
      return apiKey;
    }
  }

  return "";
}

export async function buildPanoramaScene({ prompt, quality, rootDir = process.cwd(), referenceImage = "" }) {
  const apiKey = getApiKey(rootDir);
  const normalizedReferenceImage = normalizeReferenceImage(referenceImage);

  return apiKey
    ? buildLivePanorama({ apiKey, prompt, quality, referenceImage: normalizedReferenceImage })
    : buildDemoPanoramaScene(prompt, quality);
}

export function isAccessAllowed(accessCode, rootDir = process.cwd()) {
  const expectedCode = getClassAccessCode(rootDir);

  if (!expectedCode) {
    return true;
  }

  return typeof accessCode === "string" && accessCode.trim() === expectedCode;
}

function getClassAccessCode(rootDir) {
  if (process.env.CLASS_ACCESS_CODE?.trim()) {
    return process.env.CLASS_ACCESS_CODE.trim();
  }

  for (const envFile of [".env.local", ".env"]) {
    const envPath = path.join(rootDir, envFile);

    if (!fs.existsSync(envPath)) {
      continue;
    }

    const envText = fs.readFileSync(envPath, "utf8");
    const match = envText.match(/^CLASS_ACCESS_CODE=(.+)$/m);
    const accessCode = match?.[1]?.trim().replace(/^["']|["']$/g, "");

    if (accessCode) {
      return accessCode;
    }
  }

  return "";
}

async function buildLivePanorama({ apiKey, prompt, quality, referenceImage }) {
  const scenePlan = await createScenePlan(apiKey, prompt);
  const size = quality === "medium" ? "3072x1536" : "2048x1024";
  const imagePrompt = buildPanoramaPrompt(scenePlan, prompt, Boolean(referenceImage));
  const image = referenceImage
    ? await editImageWithReference(apiKey, imagePrompt, quality, size, referenceImage)
    : await generateImage(apiKey, imagePrompt, quality, size);

  return {
    mode: "openai",
    title: scenePlan.title,
    subtitle: scenePlan.subtitle,
    description: scenePlan.description,
    prompt: scenePlan.panoramaPrompt,
    image,
    size,
  };
}

function buildDemoPanoramaScene(prompt, quality) {
  const size = quality === "medium" ? "3072x1536" : "2048x1024";

  return {
    mode: "demo",
    title: "Demo Panorama",
    subtitle: "Local preview",
    description: `A local preview inspired by: ${prompt}. Add OPENAI_API_KEY in .env.local for live GPT Image 2 panoramas.`,
    prompt: `true 2:1 equirectangular 360 panorama, ${prompt}, first-person eye-level view, seamless left/right edge continuity, no text, no labels, no watermark`,
    image: buildMockPanorama({ title: "Demo Panorama", subtitle: prompt }),
    size,
  };
}

async function createScenePlan(apiKey, prompt) {
  const planPrompt = `
Create a concise plan for a single explorable classroom-safe 360 panorama.

Return valid JSON only:
{
  "title": "short title",
  "subtitle": "short time/place label",
  "description": "one sentence students can read before exploring",
  "panoramaPrompt": "detailed image prompt"
}

Rules for panoramaPrompt:
- Must request a true 2:1 equirectangular 360 panorama.
- Must request seamless left/right edge continuity and a continuous horizon.
- Must specify first-person eye-level view from a single standing point.
- Must include rich visible details students can inspect.
- Must be classroom-safe.
- Must say: no text, no labels, no watermark, no split panels, no fisheye.

Student request:
${prompt}
  `.trim();

  const payload = await callOpenAI(apiKey, "https://api.openai.com/v1/responses", {
    model: "gpt-5.4-mini",
    input: planPrompt,
    max_output_tokens: 500,
  });

  const rawText = extractTextOutput(payload);
  const parsed = JSON.parse(extractJsonObject(rawText));

  return {
    title: asString(parsed?.title, "Generated World"),
    subtitle: asString(parsed?.subtitle, "360 panorama"),
    description: asString(parsed?.description, "Drag to look around and inspect the world."),
    panoramaPrompt: asString(
      parsed?.panoramaPrompt,
      `true 2:1 equirectangular 360 panorama, ${prompt}, first-person eye-level view, seamless left/right edge continuity, no text, no labels, no watermark, no split panels, no fisheye`,
    ),
  };
}

function buildPanoramaPrompt(scenePlan, originalPrompt, includesReferenceImage = false) {
  return `
Draw one true 2:1 equirectangular 360 panorama for students to explore.

Original request:
${originalPrompt}

Scene:
- Title: ${scenePlan.title}
- Subtitle: ${scenePlan.subtitle}
- Description: ${scenePlan.description}

Panorama brief:
${scenePlan.panoramaPrompt}

${includesReferenceImage ? "Use the attached square crop as reference for visual continuity near the portal entrance, but expand it into a full new 360 equirectangular destination." : ""}

Requirements:
- true equirectangular projection, full 360 degree spherical environment
- 2:1 aspect ratio, continuous horizon, seamless left and right edges
- first-person eye-level standing viewpoint from a single fixed point
- rich inspectable details across the full panorama
- classroom-safe content
- no text, labels, UI, border, logos, watermark, split panels, collage, or fisheye distortions
  `.trim();
}

async function generateImage(apiKey, prompt, quality, size) {
  const payload = await callOpenAI(apiKey, "https://api.openai.com/v1/images/generations", {
    model: "gpt-image-2",
    prompt,
    size,
    quality,
    output_format: "jpeg",
    output_compression: 88,
  });
  const imageData = payload?.data?.[0];

  if (typeof imageData?.b64_json === "string" && imageData.b64_json.length > 0) {
    return `data:image/jpeg;base64,${imageData.b64_json}`;
  }

  if (typeof imageData?.url === "string" && imageData.url.length > 0) {
    const fetched = await fetch(imageData.url);

    if (!fetched.ok) {
      throw new Error("OpenAI returned an image URL, but fetching it failed.");
    }

    const contentType = fetched.headers.get("content-type") || "image/jpeg";
    const bytes = Buffer.from(await fetched.arrayBuffer()).toString("base64");
    return `data:${contentType};base64,${bytes}`;
  }

  throw new Error("OpenAI image generation returned no usable image payload.");
}

async function editImageWithReference(apiKey, prompt, quality, size, referenceImage) {
  const form = new FormData();
  const referenceFile = dataUrlToFile(referenceImage, "portal-reference.png");

  form.append("model", "gpt-image-2");
  form.append("image[]", referenceFile);
  form.append("prompt", prompt);
  form.append("size", size);
  form.append("quality", quality);
  form.append("output_format", "jpeg");
  form.append("output_compression", "88");

  const payload = await callOpenAIForm(apiKey, "https://api.openai.com/v1/images/edits", form);
  const imageData = payload?.data?.[0];

  if (typeof imageData?.b64_json === "string" && imageData.b64_json.length > 0) {
    return `data:image/jpeg;base64,${imageData.b64_json}`;
  }

  throw new Error("OpenAI image edit returned no usable image payload.");
}

async function callOpenAI(apiKey, url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      payload?.error?.message || payload?.message || `OpenAI request failed with status ${response.status}.`,
    );
  }

  return payload;
}

async function callOpenAIForm(apiKey, url, form) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      payload?.error?.message || payload?.message || `OpenAI request failed with status ${response.status}.`,
    );
  }

  return payload;
}

function normalizeReferenceImage(referenceImage) {
  if (typeof referenceImage !== "string") {
    return "";
  }

  const trimmed = referenceImage.trim();
  return /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(trimmed) ? trimmed : "";
}

function dataUrlToFile(dataUrl, filename) {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);

  if (!match) {
    throw new Error("Reference image must be a base64 image data URL.");
  }

  const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const bytes = Buffer.from(match[2], "base64");
  return new File([bytes], filename, { type: mimeType });
}

function buildMockPanorama({ title, subtitle }) {
  const hue = Array.from(subtitle).reduce((total, char) => total + char.charCodeAt(0), 0) % 360;
  const encoded = encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 1024">
      <defs>
        <linearGradient id="sky" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="hsl(${hue}, 74%, 88%)" />
          <stop offset="24%" stop-color="hsl(${(hue + 40) % 360}, 82%, 78%)" />
          <stop offset="50%" stop-color="hsl(${(hue + 86) % 360}, 90%, 72%)" />
          <stop offset="76%" stop-color="hsl(${(hue + 40) % 360}, 82%, 78%)" />
          <stop offset="100%" stop-color="hsl(${hue}, 74%, 88%)" />
        </linearGradient>
      </defs>
      <rect width="2048" height="1024" fill="url(#sky)" />
      <circle cx="1030" cy="242" r="116" fill="rgba(255,255,255,0.40)" />
      <path d="M0 550 C240 468 464 512 688 540 C904 568 1108 624 1322 550 C1588 458 1770 518 2048 438 L2048 1024 L0 1024 Z" fill="rgba(0,126,139,0.30)" />
      <path d="M0 716 C310 626 606 676 866 722 C1114 766 1356 728 1590 662 C1790 606 1930 626 2048 664 L2048 1024 L0 1024 Z" fill="rgba(6,182,212,0.28)" />
      <path d="M108 614 L262 388 L414 614 Z" fill="rgba(255,255,255,0.42)" />
      <path d="M484 626 L682 348 L872 626 Z" fill="rgba(255,255,255,0.30)" />
      <path d="M1248 612 L1438 360 L1632 612 Z" fill="rgba(255,255,255,0.34)" />
      <path d="M1660 632 L1838 418 L2012 632 Z" fill="rgba(255,255,255,0.26)" />
      <text x="92" y="118" fill="#083344" fill-opacity="0.86" font-size="72" font-family="Georgia, serif">${escapeXml(title)}</text>
      <text x="92" y="178" fill="#0f766e" fill-opacity="0.78" font-size="30" font-family="Helvetica, Arial, sans-serif">${escapeXml(subtitle)}</text>
    </svg>
  `);

  return `data:image/svg+xml;charset=UTF-8,${encoded}`;
}

function extractTextOutput(payload) {
  if (typeof payload?.output_text === "string" && payload.output_text.trim()) {
    return payload.output_text;
  }

  const parts = [];

  for (const outputItem of payload?.output || []) {
    for (const contentItem of outputItem?.content || []) {
      if (contentItem?.type === "output_text" && typeof contentItem?.text === "string") {
        parts.push(contentItem.text);
      }
    }
  }

  if (parts.length > 0) {
    return parts.join("\n");
  }

  throw new Error("The planning model returned no text output.");
}

function extractJsonObject(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");

  if (start === -1 || end === -1 || end <= start) {
    throw new Error("The planning model did not return valid JSON.");
  }

  return text.slice(start, end + 1);
}

function asString(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
