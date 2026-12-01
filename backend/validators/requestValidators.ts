import { z } from 'zod';

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const MAX_IMAGE_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const analyzeImageryBodySchema = z.object({
  observationId: z.string().trim().min(2).max(64),
  sectorCode: z.string().trim().min(2).max(24),
  modality: z.enum(['EO_OPTICAL', 'THERMAL_IR', 'SAR_RADAR', 'OBLIQUE_UAV', 'LIDAR']),
  uncertaintyFocus: z.string().trim().min(3).max(300),
  operatorNotes: z.string().trim().max(600).optional(),
});

export const planNbvBodySchema = z.object({
  sectorCode: z.string().trim().min(2).max(24),
  currentUncertainty: z.number().min(0).max(1),
  dominantDriver: z.string().trim().min(2).max(80),
  affectedPeopleAtStake: z.number().int().min(0).max(1000000),
  availableModalities: z
    .array(z.enum(['EO_OPTICAL', 'THERMAL_IR', 'SAR_RADAR', 'OBLIQUE_UAV', 'LIDAR']))
    .min(1),
});

export const uploadImageMetadataSchema = z.object({
  sectorCode: z.string().trim().min(2).max(24).default('SEC-A1'),
  modality: z
    .enum(['EO_OPTICAL', 'THERMAL_IR', 'SAR_RADAR', 'OBLIQUE_UAV', 'LIDAR'])
    .default('OBLIQUE_UAV'),
  operatorNotes: z.string().trim().max(600).optional(),
});

export const normalizedBoundingBoxSchema = z.object({
  x: z.number().min(0).max(1000),
  y: z.number().min(0).max(1000),
  width: z.number().gt(0).max(1000),
  height: z.number().gt(0).max(1000),
});

export const geminiObservationSchema = z.object({
  object_class: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(600),
  confidence: z.number().min(0).max(1),
  severity: z.enum(['low', 'moderate', 'high', 'critical']),
  bounding_box: normalizedBoundingBoxSchema,
  uncertainty_reasons: z.array(z.string().trim().min(1).max(240)),
  requires_verification: z.boolean(),
});

export const geminiMultimodalResponseSchema = z.object({
  scene_summary: z.string().trim().min(1).max(1500),
  disaster_type: z.string().trim().min(1).max(160),
  observations: z.array(geminiObservationSchema),
  critical_zones: z.array(z.string().trim().min(1).max(300)),
  recommended_investigations: z.array(z.string().trim().min(1).max(300)),
  limitations: z.array(z.string().trim().min(1).max(300)),
});

export interface UploadedImageInput<T extends Uint8Array = Uint8Array> {
  mimetype: string;
  size: number;
  buffer: T;
  originalname: string;
}

export class ImageValidationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'ImageValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function hasValidImageMagicBytes(buffer: Uint8Array, mimeType: AllowedImageMimeType): boolean {
  if (buffer.length < 12) return false;

  switch (mimeType) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case 'image/webp':
      // "RIFF" (0..3) + "WEBP" (8..11)
      return (
        buffer[0] === 0x52 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46 &&
        buffer[3] === 0x46 &&
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50
      );
  }
}

export function validateUploadedImage<T extends Uint8Array>(
  file: UploadedImageInput<T> | undefined,
): { mimeType: AllowedImageMimeType; buffer: T; fileName: string; sizeBytes: number } {
  if (!file) {
    throw new ImageValidationError(
      'MISSING_IMAGE_FILE',
      'No image file was uploaded. Attach a JPEG, PNG, or WebP file under field name "image".',
      400,
    );
  }

  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.mimetype as AllowedImageMimeType)) {
    throw new ImageValidationError(
      'INVALID_IMAGE_TYPE',
      `Unsupported image MIME type "${file.mimetype}". Only JPEG, PNG, and WebP images are accepted.`,
      415,
    );
  }

  const mimeType = file.mimetype as AllowedImageMimeType;

  if (file.size <= 0 || file.buffer.length <= 0) {
    throw new ImageValidationError(
      'EMPTY_IMAGE_FILE',
      'Uploaded image file is empty (0 bytes).',
      400,
    );
  }

  if (file.size > MAX_IMAGE_FILE_SIZE_BYTES || file.buffer.length > MAX_IMAGE_FILE_SIZE_BYTES) {
    throw new ImageValidationError(
      'FILE_TOO_LARGE',
      `Image file exceeds the ${MAX_IMAGE_FILE_SIZE_BYTES / (1024 * 1024)} MB maximum limit.`,
      413,
    );
  }

  if (!hasValidImageMagicBytes(file.buffer, mimeType)) {
    throw new ImageValidationError(
      'INVALID_IMAGE_SIGNATURE',
      `File contents do not match the declared ${mimeType} image format.`,
      400,
    );
  }

  return {
    mimeType,
    buffer: file.buffer,
    fileName: file.originalname || 'aerial-upload',
    sizeBytes: file.buffer.length,
  };
}

export type AnalyzeImageryBody = z.infer<typeof analyzeImageryBodySchema>;
export type PlanNbvBody = z.infer<typeof planNbvBodySchema>;
export type UploadImageMetadata = z.infer<typeof uploadImageMetadataSchema>;
export type ValidatedGeminiMultimodalPayload = z.infer<typeof geminiMultimodalResponseSchema>;
