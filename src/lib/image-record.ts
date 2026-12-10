export type ImageRecord = {
  id: string;
  createdAt: string;
  model: string;
  prompt: string;
  width: number;
  height: number;
  parameters: {
    size: string;
    quality: string;
  };
  referenceImages: string[];
};
