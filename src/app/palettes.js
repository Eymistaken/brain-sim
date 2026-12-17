import { NODES, nodeForRegion, LOBE_OF } from '../data/anatomy.js';

const LOBE = {
  frontal: [0.86, 0.54, 0.36], parietal: [0.86, 0.75, 0.4], temporal: [0.47, 0.71, 0.44],
  occipital: [0.37, 0.59, 0.86], limbic: [0.69, 0.5, 0.86], insula: [0.88, 0.44, 0.57],
};
const DEEP = {
  caudate: [0.36, 0.66, 0.76], putamen: [0.27, 0.55, 0.72], pallidum: [0.55, 0.8, 0.88], accumbens: [0.88, 0.62, 0.38],
  thalamus: [0.42, 0.76, 0.54], lgn: [0.33, 0.56, 0.96], mgn: [0.25, 0.82, 0.66], stn: [0.96, 0.86, 0.3],
  nigra: [0.5, 0.42, 0.6], rednucleus: [0.92, 0.34, 0.3], amygdala: [0.96, 0.46, 0.36], hippocampus: [0.96, 0.72, 0.36],
  latventricle: [0.45, 0.76, 0.96], thirdventricle: [0.45, 0.76, 0.96], fourthventricle: [0.45, 0.76, 0.96], aqueduct: [0.45, 0.76, 0.96],
  fornix: [0.95, 0.9, 0.78], anteriorcommissure: [0.95, 0.9, 0.78], corpuscallosum: [0.96, 0.92, 0.82], claustrum: [0.76, 0.56, 0.86],
  habenula: [0.96, 0.6, 0.8], pag: [0.8, 0.7, 0.96], hypothalamus: [0.96, 0.55, 0.55], pineal: [0.86, 0.5, 0.76], pituitary: [0.92, 0.4, 0.56],
  dentate: [0.86, 0.76, 0.36], vermis: [0.42, 0.77, 0.72], cerebellumhemi: [0.32, 0.64, 0.62],
  midbrain: [0.78, 0.6, 0.44], pons: [0.88, 0.68, 0.5], medulla: [0.74, 0.56, 0.42], spinalcord: [0.84, 0.76, 0.6],
  superiorcolliculus: [0.96, 0.76, 0.44], inferiorcolliculus: [0.62, 0.86, 0.56], hemisfer: [0.5, 0.47, 0.45],
};
export const FUNCTION = {
  motor: { color: [0.92, 0.38, 0.3], label: 'Hareket' },
  sensory: { color: [0.96, 0.66, 0.28], label: 'Dokunma ve beden duyusu' },
  visual: { color: [0.34, 0.6, 0.94], label: 'Görme' },
  auditory: { color: [0.36, 0.8, 0.62], label: 'İşitme' },
  language: { color: [0.68, 0.46, 0.92], label: 'Dil ve konuşma' },
  executive: { color: [0.62, 0.66, 0.78], label: 'Planlama ve yürütücü işlevler' },
  association: { color: [0.52, 0.52, 0.58], label: 'Çağrışım ve bütünleştirme' },
  emotion: { color: [0.92, 0.46, 0.66], label: 'Duygu ve ödül' },
  memory: { color: [0.96, 0.82, 0.42], label: 'Bellek ve yön bulma' },
  autonomic: { color: [0.86, 0.56, 0.42], label: 'Yaşamsal ve hormonal düzen' },
  relay: { color: [0.5, 0.76, 0.76], label: 'Aktarım' },
  balance: { color: [0.4, 0.82, 0.7], label: 'Denge' },
};
export const LOBE_LEGEND = [
  ['Frontal lob', LOBE.frontal], ['Parietal lob', LOBE.parietal], ['Temporal lob', LOBE.temporal],
  ['Oksipital lob', LOBE.occipital], ['Limbik lob', LOBE.limbic], ['İnsula', LOBE.insula],
  ['Beyincik', DEEP.cerebellumhemi], ['Beyin sapı', DEEP.pons], ['Derin çekirdekler', DEEP.thalamus], ['Karıncıklar', DEEP.latventricle],
];

function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
function toHsl([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

export function paletteFor(mode) {
  const gyrusIndex = {};
  let gi = 0;
  return (region) => {
    const node = nodeForRegion(region.id);
    if (region.id.includes('medialwall')) return [0.5, 0.47, 0.45];
    const lobe = LOBE_OF[node];
    if (mode === 'lobes') {
      if (lobe) return LOBE[lobe];
      return DEEP[node] || [0.6, 0.6, 0.6];
    }
    if (mode === 'regions') {
      if (lobe) {
        if (gyrusIndex[node] === undefined) gyrusIndex[node] = gi++;
        const [h, s, l] = toHsl(LOBE[lobe]);
        const k = gyrusIndex[node];
        return hsl((h + ((k * 47) % 70) - 35 + 360) % 360, Math.min(0.85, s + 0.05), Math.max(0.35, Math.min(0.72, l + (((k * 29) % 30) - 15) / 100)));
      }
      return DEEP[node] || [0.6, 0.6, 0.6];
    }
    if (mode === 'function') {
      const fn = NODES[node]?.fn;
      if (fn && FUNCTION[fn]) return FUNCTION[fn].color;
      return [0.4, 0.38, 0.4];
    }
    return [0.7, 0.5, 0.4];
  };
}
