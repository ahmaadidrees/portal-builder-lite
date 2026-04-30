# Image Explorer

A classroom-friendly 360 image explorer built on your Desktop at [chronoscape-poc](/Users/maad/Desktop/chronoscape-poc).

## What it does

- Takes one destination prompt such as "Kyoto in 1603 during a spring storm"
- Uses `gpt-5.4-mini` to turn it into a focused classroom-safe panorama prompt
- Uses `gpt-image-2` to generate one 2:1 equirectangular panorama
- Renders the panorama inside an explorable Three.js sphere viewer
- Falls back to a local demo mode when no API key is provided

## Run it

```bash
cd /Users/maad/Desktop/chronoscape-poc
npm run dev
```

Then open `http://localhost:5173`.

## Notes

- Copy `.env.example` to `.env.local` and set `OPENAI_API_KEY`.
- Draft mode generates `2048x1024`; Sharper mode generates `3072x1536`.
- `4096x2048` is intentionally not used because GPT Image 2's documented max edge is `3840px`.
- Use mouse drag to look around. There is intentionally no movement system in this simplified classroom version.
