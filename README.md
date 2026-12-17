# Beyin — interactive human brain atlas

A browser-based 3D brain built from open neuroimaging atlases: the FreeSurfer fsaverage cortex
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

## Development

```bash
npm install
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

## Layout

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
