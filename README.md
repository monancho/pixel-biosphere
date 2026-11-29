<div align="center">

<img src="screenshots/logo.gif" width="120" alt="Pixel Biosphere logo: a small pixel-art planet with clouds">

# Pixel Biosphere

**A proof of concept: a procedural pixel-art planet you can zoom from orbit down to a single riverbank — generated live in your browser with WebGPU.**

### [▶ Open the live demo](https://monancho.github.io/pixel-biosphere/)

<sub>No install, no sign-up · Chrome or Edge on desktop · [How it works](#how-it-works) · [FAQ](#faq) · [한국어](README.ko.md)</sub>

[![License: MIT](https://img.shields.io/badge/code-MIT-3b7d6e)](LICENSE)
[![Assets: All rights reserved](https://img.shields.io/badge/assets-all%20rights%20reserved-6b5a3a)](ASSETS.md)
![WebGPU](https://img.shields.io/badge/renderer-WebGPU-2f5f8f)
![Status: proof of concept](https://img.shields.io/badge/status-proof%20of%20concept-8a6d2f)

<a href="https://monancho.github.io/pixel-biosphere/"><img src="screenshots/zoom.gif" alt="Zooming from the globe down to a forest ford, generated live in the browser" width="640"></a>

<sub>Not a video. A planet generated and rendered in the browser, from orbit to riverbank in one continuous zoom.</sub>

<a href="https://youtu.be/bp2Saqk6pbA"><img src="screenshots/trailer.png" alt="Watch the trailer on YouTube" width="480"></a>

<sub>▶ <a href="https://youtu.be/bp2Saqk6pbA">Watch the 1-minute trailer</a></sub>

</div>

## What this is

Pixel Biosphere is an open-source **procedural planet generator** written in TypeScript and rendered with **WebGPU**. It is a proof of concept for one idea: most world generators stop at a map, but this one keeps going. Every planet is a full sphere you can fly over, and every pixel of it can be explored on foot: rivers, gravel bars, forests and snowfields drawn in a consistent pixel-art style at every scale.

- **One seed, one planet.** Continents, mountains, coastlines, river networks, climate zones and vegetation, deterministic from a single seed. Open the same seed anywhere and you get the same world.
- **Orbit to ground, no loading screens.** The globe flattens into a map and then into a hand-drawn-looking ground view. Detail streams in tile by tile; you never stare at a blank screen.
- **Day, night and weather.** The sun keeps moving, from dawn light to dusk. Weather follows the land — snow over polar and alpine ground, fog over wetlands and humid valleys, passing rain where it's wet, clear skies over dry country — and clouds drift across the globe.
- **Walk the whole world.** 262,144 × 131,072 ground pixels per planet (about 34 billion). Keep walking and you circle the globe; cross a pole and you come out on the other side.
- **Ambient sound.** Wind at altitude, rivers, birds by day and forest at night, rain where it rains — mixed from what is on screen (off until you turn it on).
- **Runs in a browser tab.** TypeScript, Web Workers and WebGPU, no engine. Visited places are cached locally and reopen instantly.

## Showcase

![Ford, gravel bar, estuary, riverbank, wetland, alpine, tundra, polar](screenshots/gallery.png)

<sub>Top: forest ford · gravel bar on an inner bend · estuary · riverbank. Bottom: wetland · alpine rock · tundra · polar snowfield. All from the same generator.</sub>

| Time of day | Weather |
|---|---|
| ![Dawn, noon and dusk on an alpine slope](screenshots/daylight.png) | ![Clear day, foggy dusk and snow on a riverbank](screenshots/weather.png) |

## Try it

The hosted demo ships with pre-baked planets and opens instantly in a WebGPU browser (recent Chrome or Edge).

To run it locally (Node.js 24+):

```bash
npm install
npm run dev
# then open the printed address + /explore.html
```

| Control | Input |
|---|---|
| Move | Arrow keys / WASD, or drag (hold Shift to go faster) |
| Zoom | E / Q or mouse wheel — zooms toward the cursor and settles on crisp pixel scales |
| Travel | Pick a place from the **Places** menu to fly there |
| Light & time | **Light & weather** panel: time of day and its speed, light, waves and wind |
| Sound | Sound button or `M` (off by default) |

Start anywhere with `?x=86476&y=27148&level=0` (`level` 0 = ground, 11 = globe), or pick a different planet with `?seed=<any text>`. On a new seed's first visit the browser bakes the regional map in the background (about 2 minutes) while you explore; the hosted demo ships with its planets pre-baked.

## How it works

```mermaid
flowchart LR
  S[Seed] --> G[Generation<br/>terrain · rivers · climate zones · vegetation]
  G --> W[Worker pool<br/>bakes 256×256 tiles]
  W --> C[(IndexedDB<br/>tile cache)]
  C --> P[Pixel-art mip chain<br/>coarse levels from fine]
  P --> R[WebGPU renderer]
  R --> V[Globe → map → ground<br/>day/night · water · weather · clouds]
```

| Problem | Approach |
|---|---|
| Generating while walking causes stutters | Generation runs in a worker pool and is baked into tiles; the main thread only draws. Long tasks while walking for 30 s: 60 → 0. |
| Per-pixel light, water, fog and weather are expensive | Static ground, water and plants are baked; sun, shadows, ripples, fog and clouds are computed per frame in WGSL shaders (~0.8 ms/frame on the ground view). |
| Zooming changes what you see | Coarser levels are downsampled from finer ones with a pixel-art-preserving filter, so the same forest stays in the same place at every scale. |
| A globe and a map have different shapes | The sphere projection blends into the flat map over several zoom levels. |
| Pixel size "breathes" while zooming | Adjacent levels are dithered by the fractional zoom; releasing input snaps to an integer scale. |

Source layout: `src/core` (generation), `src/ui` (reference ground renderer), `src/engine` (tiles, workers, WebGPU explorer).

## FAQ

<details><summary><b>Which browsers work?</b></summary>

Tested on recent Chrome and Edge on Windows desktop. It needs WebGPU; browsers without it show a short notice and a preview instead. See [WebGPU support](https://caniuse.com/webgpu).
</details>

<details><summary><b>Is the same seed always the same planet?</b></summary>

Yes. Generation is deterministic: the same seed and coordinates produce the same terrain, water and plants. Day/night and weather change over time but follow the same schedule for the same seed.
</details>

<details><summary><b>How heavy is it?</b></summary>

On the test machine (AMD Ryzen 7 PRO 8840U, Radeon 780M, Edge) the ground view renders in about 0.8 ms of GPU time per frame. A new seed bakes its regional map in the background in about 2 minutes; the hosted demo ships its planet pre-baked. Baked tiles are cached in your browser.
</details>

<details><summary><b>Can I use the art?</b></summary>

The code is MIT. Images and sprites are all rights reserved; the ambient sounds are public-domain/CC0 recordings. See [ASSETS.md](ASSETS.md).
</details>

<details><summary><b>Was this made with AI?</b></summary>

Yes, openly. A human sets direction and reviews every change; AI coding agents (Claude Code, OpenAI Codex and Google Antigravity) implement and verify. The plant artwork in `src/art` was made with an AI image tool. Details: [docs/HOW-WE-BUILD.md](docs/HOW-WE-BUILD.md) (Korean).
</details>

## License

- **Code:** [MIT](LICENSE).
- **Art and images** (plant artwork, sprite sheets, screenshots, animations): all rights reserved — see [ASSETS.md](ASSETS.md). You're welcome to run and view them as part of this project; reuse elsewhere needs permission.
