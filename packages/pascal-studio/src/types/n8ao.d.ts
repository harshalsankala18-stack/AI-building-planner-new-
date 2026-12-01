declare module 'n8ao' {
  import type { Camera, Scene } from 'three';
  import type { Pass } from 'postprocessing';

  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    configuration: {
      halfRes: boolean;
      aoRadius: number;
      distanceFalloff: number;
      intensity: number;
      aoSamples: number;
      denoiseSamples: number;
      denoiseRadius: number;
      denoiseIterations: number;
      gammaCorrection: boolean;
      transparencyAware: boolean;
      renderMode: number;
    };
    setQualityMode(mode: string): void;
  }
}
