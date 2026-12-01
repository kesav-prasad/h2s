import { z } from 'zod';

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const MAX_IMAGE_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_FILENAME_LENGTH = 120;

const MODALITY_VALUES = [
  'EO_OPTICAL',
  'THERMAL_IR',
  'SAR_RADAR',
  'OBLIQUE_UAV',
  'LIDAR',
] as const;

const SECTOR_CODE_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{1,23}$/;
const OBSERVATION_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/;

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/g;
const PRESERVE_NEWLINE_CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const BIDI_AND_ZERO_WIDTH_REGEX = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const HTML_TAG_REGEX = /<\/?[a-zA-Z][^>]*>/g;

const MIME_EXTENSION_MAP: Record<AllowedImageMimeType, readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
};

const ALL_ALLOWED_IMAGE_EXTENSIONS = new Set<string>(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Normalizes single-line prompt fields by removing control/bidi characters and
 * collapsing newlines/tabs into single spaces to mitigate prompt-injection breakouts.
 */
export function sanitizePromptText(value: string): string {
  return value
    .replace(BIDI_AND_ZERO_WIDTH_REGEX, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(CONTROL_CHARS_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Sanitizes model or user text by stripping control characters, bidi overrides,
 * and HTML tag sequences while preserving readable punctuation.
 */
export function sanitizeTextOutput(value: string): string {
  return value
    .replace(BIDI_AND_ZERO_WIDTH_REGEX, '')
    .replace(PRESERVE_NEWLINE_CONTROL_CHARS_REGEX, '')
    .replace(HTML_TAG_REGEX, '')
    .trim();
}

/**
 * Redacts API keys, bearer tokens, and credential query parameters from error text.
 */
export function redactSensitiveText(
  message: string,
  extraSecrets: readonly (string | undefined)[] = [],
): string {
  let sanitized = message
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/ya29\.[0-9A-Za-z_-]{16,}/g, '[REDACTED_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi, '$1[REDACTED_TOKEN]')
    .replace(/([?&](?:key|api_key|apikey|token|access_token)=)[^&\s]+/gi, '$1[REDACTED_KEY]');

  for (const rawSecret of extraSecrets) {
    const secret = rawSecret?.trim();
    if (secret && secret.length >= 8) {
      sanitized = sanitized.split(secret).join('[REDACTED_KEY]');
    }
  }

  return sanitized;
}

export function normalizeImageMimeType(rawMime: string): string {
  return rawMime.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function sanitizeFileName(rawName: string | undefined): string {
  if (!rawName) return 'aerial-upload';
  const baseName = rawName.split(/[/\\]/).pop() ?? '';
  const cleaned = baseName
    .replace(BIDI_AND_ZERO_WIDTH_REGEX, '')
    .replace(CONTROL_CHARS_REGEX, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, MAX_FILENAME_LENGTH)
    .trim();

  return cleaned || 'aerial-upload';
}

function extractFileExtension(rawName: string | undefined): string | null {
  if (!rawName) return null;
  const baseName = rawName.split(/[/\\]/).pop()?.trim() ?? '';
  const lastDot = baseName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === baseName.length - 1) {
    return null;
  }
  return baseName.slice(lastDot).toLowerCase();
}

export function isAllowedImageExtension(
  rawName: string | undefined,
  mimeType?: AllowedImageMimeType,
): boolean {
  const ext = extractFileExtension(rawName);
  if (!ext) {
    // Allow extensionless blob/upload names when MIME and binary magic bytes pass
    return true;
  }
  if (!ALL_ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    return false;
  }
  if (mimeType) {
    return MIME_EXTENSION_MAP[mimeType].includes(ext);
  }
  return true;
}

const sanitizedPromptString = (min: number, max: number) =>
  z
    .string()
    .transform(sanitizePromptText)
    .pipe(z.string().min(min).max(max));

const sanitizedOptionalNotesSchema = z
  .string()
  .transform(sanitizePromptText)
  .pipe(z.string().max(600))
  .optional();

const sanitizedOutputString = (min: number, max: number) =>
  z
    .string()
    .transform(sanitizeTextOutput)
    .pipe(z.string().min(min).max(max));

export const analyzeImageryBodySchema = z.object({
  observationId: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(
      OBSERVATION_ID_REGEX,
      'observationId must contain only alphanumeric characters, underscores, hyphens, or dots.',
    ),
  sectorCode: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(
      SECTOR_CODE_REGEX,
      'sectorCode must contain only alphanumeric characters, underscores, or hyphens.',
    ),
  modality: z.enum(MODALITY_VALUES),
  uncertaintyFocus: sanitizedPromptString(3, 300),
  operatorNotes: sanitizedOptionalNotesSchema,
});

export const planNbvBodySchema = z.object({
  sectorCode: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(
      SECTOR_CODE_REGEX,
      'sectorCode must contain only alphanumeric characters, underscores, or hyphens.',
    ),
  currentUncertainty: z.number().finite().min(0).max(1),
  dominantDriver: sanitizedPromptString(2, 80),
  affectedPeopleAtStake: z.number().finite().int().min(0).max(1_000_000),
  availableModalities: z
    .array(z.enum(MODALITY_VALUES))
    .min(1)
    .max(10)
    .transform((items) => Array.from(new Set(items))),
});

export const uploadImageMetadataSchema = z.object({
  sectorCode: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(
      SECTOR_CODE_REGEX,
      'sectorCode must contain only alphanumeric characters, underscores, or hyphens.',
    )
    .default('SEC-A1'),
  modality: z.enum(MODALITY_VALUES).default('OBLIQUE_UAV'),
  operatorNotes: sanitizedOptionalNotesSchema,
});

export const normalizedBoundingBoxSchema = z.object({
  x: z.number().finite().min(0).max(1000),
  y: z.number().finite().min(0).max(1000),
  width: z.number().finite().gt(0).max(1000),
  height: z.number().finite().gt(0).max(1000),
});

export const geminiObservationSchema = z.object({
  object_class: sanitizedOutputString(1, 120),
  description: sanitizedOutputString(1, 600),
  confidence: z.number().finite().min(0).max(1),
  severity: z.enum(['low', 'moderate', 'high', 'critical']),
  bounding_box: normalizedBoundingBoxSchema,
  uncertainty_reasons: z.array(sanitizedOutputString(1, 240)).max(20),
  requires_verification: z.boolean(),
});

export const geminiMultimodalResponseSchema = z.object({
  scene_summary: sanitizedOutputString(1, 1500),
  disaster_type: sanitizedOutputString(1, 160),
  observations: z.array(geminiObservationSchema).max(100),
  critical_zones: z.array(sanitizedOutputString(1, 300)).max(30),
  recommended_investigations: z.array(sanitizedOutputString(1, 300)).max(30),
  limitations: z.array(sanitizedOutputString(1, 300)).max(30),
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
    case 'image/jpeg': {
      // SOI (FF D8) + valid JPEG marker prefix (FF C0..FE, excluding FF FF padding)
      const marker = buffer[3] ?? 0;
      return (
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff &&
        marker >= 0xc0 &&
        marker !== 0xff
      );
    }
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
    case 'image/webp': {
      // "RIFF" (0..3) + non-zero RIFF chunk size (4..7) + "WEBP" (8..11)
      const riffSize =
        (buffer[4] ?? 0) |
        ((buffer[5] ?? 0) << 8) |
        ((buffer[6] ?? 0) << 16) |
        ((buffer[7] ?? 0) << 24);
      return (
        buffer[0] === 0x52 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46 &&
        buffer[3] === 0x46 &&
        riffSize !== 0 &&
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50
      );
    }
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

  const normalizedMime = normalizeImageMimeType(file.mimetype || '');
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(normalizedMime as AllowedImageMimeType)) {
    throw new ImageValidationError(
      'INVALID_IMAGE_TYPE',
      'Unsupported image MIME type. Only JPEG, PNG, and WebP images are accepted.',
      415,
    );
  }

  const mimeType = normalizedMime as AllowedImageMimeType;

  if (!isAllowedImageExtension(file.originalname, mimeType)) {
    throw new ImageValidationError(
      'INVALID_IMAGE_TYPE',
      `File extension does not match the declared ${mimeType} image format.`,
      415,
    );
  }

  if (!(file.buffer instanceof Uint8Array) || file.size <= 0 || file.buffer.length <= 0) {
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
    fileName: sanitizeFileName(file.originalname),
    sizeBytes: file.buffer.length,
  };
}

export type AnalyzeImageryBody = z.infer<typeof analyzeImageryBodySchema>;
export type PlanNbvBody = z.infer<typeof planNbvBodySchema>;
export type UploadImageMetadata = z.infer<typeof uploadImageMetadataSchema>;
export type ValidatedGeminiMultimodalPayload = z.infer<typeof geminiMultimodalResponseSchema>;
