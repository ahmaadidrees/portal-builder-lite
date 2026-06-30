# Portal Builder Lite

A classroom-friendly 360 portal builder wired to a Runpod Flash image worker.

## What it does

- Takes a short place prompt such as "outside the Krusty Krab"
- Uses the Runpod queue path to generate a 2:1 equirectangular panorama
- Defaults the paid worker to SDXL base plus `360Redmond` and SDXL Lightning 4-step
- Targets the cheaper, more available `AMPERE_24` GPU pool
- Renders the result inside a draggable/WASD Three.js panorama viewer
- Lets the user place portals that trigger more Runpod generations in parallel
- Provides explicit GPU on/off controls so billing state is visible

## Run it

```bash
npm run build
PORT=8880 NODE_ENV=production \
  PORTAL_BUILDER_MODE=runpod-queue \
  PORTAL_RUNTIME_ENABLE_CLI=1 \
  PORTAL_FLASH_WORKER_DIR=/absolute/path/to/runpod-hackathon \
  PORTAL_FLASH_MODEL_ID=stabilityai/stable-diffusion-xl-base-1.0 \
  PORTAL_FLASH_MODEL_LABEL="SDXL Lightning 360" \
  PORTAL_FLASH_LORA_ID=artificialguybr/360Redmond \
  PORTAL_FLASH_LORA_WEIGHT=View360.safetensors \
  PORTAL_FLASH_LIGHTNING_MODEL_ID=ByteDance/SDXL-Lightning \
  PORTAL_FLASH_LIGHTNING_WEIGHT=sdxl_lightning_4step_unet.safetensors \
  PORTAL_FLASH_GPU_GROUP=AMPERE_24 \
  PORTAL_FLASH_CREATE_VOLUME=0 \
  PORTAL_FLASH_WIDTH=1600 \
  PORTAL_FLASH_HEIGHT=800 \
  PORTAL_FLASH_STEPS=4 \
  PORTAL_FLASH_GUIDANCE_SCALE=0 \
  npm run start
```

Then open `http://localhost:8880`.

## Notes

- Copy `.env.example` to `.env.local` and fill in `RUNPOD_API_KEY` plus the local worker path.
- Runtime controls read `RUNPOD_API_KEY` from `PORTAL_FLASH_ENV_FILE`, `.env.local`, or the process environment.
- Turn the GPU on to deploy and warm the paid endpoint. Turn it off when testing is done.
- The access-code gate and reference-image toggle are intentionally absent in this POC.
