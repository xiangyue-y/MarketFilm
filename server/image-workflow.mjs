export const imageModel = {
  name: 'FLUX.2 Klein 4B',
  diffusion: process.env.IMAGE_FLUX_UNET || 'flux-2-klein-4b-fp8.safetensors',
  encoder: process.env.IMAGE_FLUX_ENCODER || 'qwen_3_4b.safetensors',
  vae: process.env.IMAGE_FLUX_VAE || 'flux2-vae.safetensors',
};

export const imageLoaders = {
  UNETLoader: ['unet_name', imageModel.diffusion],
  CLIPLoader: ['clip_name', imageModel.encoder],
  VAELoader: ['vae_name', imageModel.vae],
};

export const backgroundModel = process.env.IMAGE_BACKGROUND_MODEL || 'birefnet.safetensors';

export const imageSizes = { '16:9': [1024, 576], '9:16': [576, 1024], '1:1': [896, 896] };

export function editSize(width, height) {
  const scale = Math.min(1024 / Math.max(width, height), Math.sqrt(1024 * 768 / (width * height)));
  return [width, height].map((side) => Math.max(64, Math.round(side * scale / 16) * 16));
}

export function makeImageWorkflow({ prompt, width, height, seed, count, input, continuityInput, prefix, background }) {
  const node = (class_type, inputs) => ({ class_type, inputs });
  return {
    1: node('UNETLoader', { unet_name: imageModel.diffusion, weight_dtype: 'default' }),
    2: node('CLIPLoader', { clip_name: imageModel.encoder, type: 'flux2', device: 'default' }),
    3: node('VAELoader', { vae_name: imageModel.vae }),
    4: node('CLIPTextEncode', { clip: ['2', 0], text: prompt }),
    5: node('ConditioningZeroOut', { conditioning: ['4', 0] }),
    6: node('EmptyFlux2LatentImage', { width, height, batch_size: count }),
    7: node('Flux2Scheduler', { steps: 4, width, height }),
    8: node('KSamplerSelect', { sampler_name: 'euler' }),
    9: node('RandomNoise', { noise_seed: seed }),
    10: node('CFGGuider', { model: ['1', 0], positive: [continuityInput ? '24' : input ? '16' : '4', 0], negative: [continuityInput ? '25' : input ? '17' : '5', 0], cfg: 1 }),
    11: node('SamplerCustomAdvanced', { noise: ['9', 0], guider: ['10', 0], sampler: ['8', 0], sigmas: ['7', 0], latent_image: ['6', 0] }),
    12: node('VAEDecode', { samples: ['11', 0], vae: ['3', 0] }),
    13: node('SaveImage', { images: ['12', 0], filename_prefix: prefix }),
    ...(input && {
      14: node('LoadImage', { image: input }),
      15: node('VAEEncode', { pixels: ['14', 0], vae: ['3', 0] }),
      16: node('ReferenceLatent', { conditioning: ['4', 0], latent: ['15', 0] }),
      17: node('ReferenceLatent', { conditioning: ['5', 0], latent: ['15', 0] }),
    }),
    ...(continuityInput && {
      22: node('LoadImage', { image: continuityInput }),
      23: node('VAEEncode', { pixels: ['22', 0], vae: ['3', 0] }),
      24: node('ReferenceLatent', { conditioning: ['16', 0], latent: ['23', 0] }),
      25: node('ReferenceLatent', { conditioning: ['17', 0], latent: ['23', 0] }),
    }),
    ...(background && {
      18: node('LoadBackgroundRemovalModel', { bg_removal_name: backgroundModel }),
      19: node('RemoveBackground', { bg_removal_model: ['18', 0], image: ['14', 0] }),
      20: node('MaskToImage', { mask: ['19', 0] }),
      21: node('SaveImage', { images: ['20', 0], filename_prefix: `${prefix}-mask` }),
    }),
  };
}
