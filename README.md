# Beyin — interactive human brain atlas

[Open the web atlas](https://brain-sim.netlify.app) · [Download the signed Android APK](https://github.com/Eymistaken/brain-sim/releases/latest)

The web app and the offline Android app use the same 3D renderer, controls, lessons,
fonts and models. The atlas uses the FreeSurfer fsaverage cortex
with Desikan-Killiany regions, MASSP 2.0 subcortical nuclei, the Diedrichsen cerebellar
lobules, Harvard-Oxford brainstem and white matter, and BodyParts3D for the hypothalamus,
pineal and pituitary. The interface is in Turkish.

- Free rotate, pan and zoom with mouse, touch and keyboard, from the whole brain down to a
  single synapse.
- Select any structure by tapping the model, from the structure tree or by search. The
  information panel explains location, functions, inputs and outputs, everyday examples
  and terms, and says where each model comes from (atlas data or a schematic).
- A population of procedurally grown neurons covers every gray-matter surface. It is laid
  out hierarchically, so zooming reveals more cells continuously and the same place always
  shows the same cells. Cortical cells follow the layers: pyramidal cells with apical
  dendrites toward the pia, stellate cells in layer IV, basket cells; the cerebellum has
  Purkinje fans across the folia and granule cells.
- Processes (seeing, reaching, hearing, touch, movement, speech, balance, memory,
  breathing, CSF flow) play as staged, captioned animations with play, pause, speed and
  step controls. A cell-level lesson walks through an action potential, saltatory
  conduction and synaptic release.
- Parts can be pulled apart and they wobble like soft tissue.
- Three quality tiers (low, medium, high), switchable at runtime and remembered.

## Android and Samsung DeX

Install the APK from the release page. The app targets Android 16 (API 36),
requires Android 10 or later and uses Android System WebView with WebGL 2.
The APK contains both detail levels and works offline from the first launch.
The app requests no internet permission.

| Action | Mouse and keyboard | Touch |
| --- | --- | --- |
| Select | Click | Tap |
| Rotate | Drag or use arrow keys | Drag with one finger |
| Pan | Shift-drag, middle-drag or right-drag | Drag with two fingers |
| Zoom | Scroll wheel or + / − | Pinch |
| Find a structure | / or Ctrl+K, then arrows and Enter | Tap search |
| Pause or resume a lesson | Space | Tap play or pause |
| Full screen, hide controls, reset | F, H, R | Use the top toolbar |

To follow a signal, open **Süreçler** and choose **Bir nöronda sinyal iletimi**
at the bottom. Select **Yapılar** to browse the structure tree.

## Development

```bash
npm ci
npm test
npm run dev
```

The data in `public/data/` is generated. To rebuild it from the raw atlases (downloaded on
first run into `tools/.raw/`, about 100 MB):

```bash
npm run data
```

## Build and deploy

```bash
npm run build
```

`dist/` is a static site. `netlify.toml` sets the build command, the publish folder and
cache headers.

## Android build

Use Node.js 22.12+ with npm, JDK 21 and Android SDK platform 36. Set
`JAVA_HOME` and `ANDROID_HOME` before running these commands from the repo root.

```bash
npm ci
npm run android:debug
```

Gradle runs the web build and packages the generated `dist/` as local assets.
The debug APK is in `android/app/build/outputs/apk/debug/`. No release key is
needed for a debug build.

For a signed build, `npm run android` reads a PKCS12 keystore from
`android/signing/beyin.p12` (alias `beyin`) and its password from
`android/signing/password` or the `ANDROID_KEYSTORE_PASSWORD` environment variable.
The release APK is in `android/app/build/outputs/apk/release/`. Keep signing files
out of source control and release archives. The Netlify build needs only npm.

## Layout

- `android/` — Gradle project and WebView host. The web app remains at the repo root.
- `tests/` — atlas framing, zoom, cell selection and camera regression tests.

- `tools/` — data pipeline: surface extraction, smoothing, folding detail, ambient
  occlusion bake, vessel tracing, region metadata, meshopt encoding.
- `src/brain/` — loading and rendering the tissue (wet-tissue shading, per-region state).
- `src/neurons/` — neuron morphologies, the sprite atlas and the hierarchical population.
- `src/gfx/` — HDR pipeline: glow pass, bloom, AgX tone mapping.
- `src/core/` — engine and camera controls.
- `src/app/` — application state, signals, labels, the cell view.
- `src/data/` — anatomy content and process scripts (Turkish).
- `src/ui/` — interface.

Credits and licenses: `public/credits.html` and `tools/SOURCES.md`.
