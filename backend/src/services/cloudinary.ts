import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env';

let isCloudinaryConfigured = false;

const hasCloudinaryEnv =
  env.CLOUDINARY_CLOUD_NAME &&
  env.CLOUDINARY_API_KEY &&
  env.CLOUDINARY_API_SECRET;

if (hasCloudinaryEnv) {
  try {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    isCloudinaryConfigured = true;
    console.log('☁️ Cloudinary integration initialized successfully');
  } catch (error) {
    console.error('⚠️ Error configuring Cloudinary. Falling back to mock/offline mode:', error);
  }
} else {
  console.warn(
    '⚠️ Cloudinary credentials are not set in the environment. Asset upload APIs will require valid storage configuration in non-test environments.'
  );
}

export { cloudinary, isCloudinaryConfigured };

export type CloudinaryDeliveryType = 'upload' | 'authenticated';
export type CloudinaryResourceType = 'image' | 'raw' | 'video' | 'auto';

export interface CloudinaryUploadResult {
  public_id: string;
  secure_url: string;
  version?: number;
  format?: string;
  width?: number;
  height?: number;
  resource_type?: 'image' | 'raw';
  delivery_type?: CloudinaryDeliveryType;
}

export interface ParsedCloudinaryResource {
  cloudName: string;
  resourceType: 'image' | 'raw';
  deliveryType: CloudinaryDeliveryType;
  version?: string | number;
  publicId: string;
  format: string;
}

export function uploadBufferToCloudinary(
  buffer: Buffer,
  options: {
    folder: string;
    public_id: string;
    resource_type?: CloudinaryResourceType;
    deliveryType?: CloudinaryDeliveryType;
    format?: string;
  }
): Promise<CloudinaryUploadResult> {
  const deliveryType: CloudinaryDeliveryType = options.deliveryType || 'authenticated';
  const requestedResourceType = options.resource_type || 'image';

  return new Promise((resolve, reject) => {
    if (!isCloudinaryConfigured || process.env.NODE_ENV === 'test') {
      if (process.env.NODE_ENV === 'test' && process.env.FORCE_REAL_CLOUDINARY !== 'true') {
        const mockPublicId = `${options.folder}/${options.public_id}`;
        const normalizedResType: 'image' | 'raw' = requestedResourceType === 'raw' ? 'raw' : 'image';
        const ext = options.format || (normalizedResType === 'raw' ? 'pdf' : 'png');
        const pathPart =
          normalizedResType === 'raw'
            ? `${normalizedResType}/${deliveryType}/v1/${mockPublicId}`
            : `${normalizedResType}/${deliveryType}/v1/${mockPublicId}.${ext}`;
        const mockUrl = `https://res.cloudinary.com/mock-cloud/${pathPart}`;
        return resolve({
          public_id: mockPublicId,
          secure_url: mockUrl,
          version: 1,
          format: ext,
          resource_type: normalizedResType,
          delivery_type: deliveryType,
        });
      } else {
        return reject(new Error('Cloudinary storage is not configured or unavailable.'));
      }
    }

    const uploadOpts: Record<string, any> = {
      folder: options.folder,
      public_id: options.public_id,
      resource_type: requestedResourceType,
      type: deliveryType,
      overwrite: true,
    };

    if (deliveryType === 'upload') {
      uploadOpts.access_mode = 'public';
    }

    const stream = cloudinary.uploader.upload_stream(uploadOpts, (error, result) => {
      if (error || !result) {
        return reject(error || new Error('Upload stream returned undefined result'));
      }
      const resType: 'image' | 'raw' = result.resource_type === 'raw' ? 'raw' : 'image';
      const canonicalSecureUrl =
        deliveryType === 'authenticated'
          ? result.secure_url.replace(/\/s--[^/]+--\//, '/')
          : result.secure_url;
      resolve({
        public_id: result.public_id,
        secure_url: canonicalSecureUrl,
        version: result.version,
        format: result.format || options.format || (resType === 'raw' ? 'pdf' : 'png'),
        width: result.width,
        height: result.height,
        resource_type: resType,
        delivery_type: deliveryType,
      });
    });
    stream.write(buffer);
    stream.end();
  });
}

/**
 * Extracts Cloudinary delivery metadata from a stored HTTPS URL and optional hints.
 */
export function parseCloudinaryDeliveryInfo(
  rawUrl: string,
  hints?: {
    publicId?: string | null;
    resourceType?: 'image' | 'raw' | null;
    deliveryType?: CloudinaryDeliveryType | null;
    format?: string | null;
    version?: string | number | null;
  }
): ParsedCloudinaryResource | null {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'res.cloudinary.com' && !host.endsWith('.res.cloudinary.com')) {
      return null;
    }

    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 4) return null;

    const cloudName = parts[0];
    const urlResType: 'image' | 'raw' = parts[1] === 'raw' ? 'raw' : 'image';
    const urlDeliveryType: CloudinaryDeliveryType =
      parts[2] === 'authenticated' ? 'authenticated' : 'upload';

    let rest = parts.slice(3);
    // Strip optional signature segment s--xxx--
    if (rest[0] && /^s--[^/]+--$/.test(rest[0])) {
      rest = rest.slice(1);
    }
    let version: string | number | undefined = hints?.version ?? undefined;
    if (rest[0] && /^v\d+$/.test(rest[0])) {
      version = rest[0].slice(1);
      rest = rest.slice(1);
    }

    const joinedPath = decodeURIComponent(rest.join('/'));
    const lastDot = joinedPath.lastIndexOf('.');
    const urlFormat =
      lastDot > 0 && lastDot < joinedPath.length - 1 ? joinedPath.slice(lastDot + 1).toLowerCase() : '';
    const resourceType = hints?.resourceType || urlResType;
    const deliveryType = hints?.deliveryType || urlDeliveryType;
    const format = (hints?.format || urlFormat || (resourceType === 'raw' ? 'pdf' : 'png')).toLowerCase();

    let publicId = hints?.publicId ? String(hints.publicId).trim() : joinedPath;
    if (!hints?.publicId && resourceType === 'image' && lastDot > 0) {
      publicId = joinedPath.slice(0, lastDot);
    }

    if (!publicId) return null;

    return {
      cloudName,
      resourceType,
      deliveryType,
      version,
      publicId,
      format,
    };
  } catch {
    return null;
  }
}

/**
 * Generates an authorized short-lived Cloudinary delivery URL using private_download_url
 * (enforces server-side expiration and succeeds for both image & raw authenticated objects).
 */
export function buildAuthorizedCloudinaryDownloadUrl(params: {
  publicId: string;
  resourceType: 'image' | 'raw';
  format: string;
  deliveryType: CloudinaryDeliveryType;
  expiresInSeconds?: number;
  attachment?: boolean;
}): string | null {
  if (!isCloudinaryConfigured) return null;
  const ttl = Math.max(30, Math.min(900, params.expiresInSeconds ?? 120));
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  return cloudinary.utils.private_download_url(params.publicId, params.format || '', {
    resource_type: params.resourceType,
    type: params.deliveryType,
    expires_at: expiresAt,
    attachment: Boolean(params.attachment),
  });
}

/**
 * Fetches bytes from Cloudinary, automatically authenticating private ('authenticated') resources
 * using server-side credentials while enforcing redirect blocking and timeouts.
 */
export async function fetchAuthorizedCloudinaryBuffer(
  rawUrl: string,
  options?: {
    publicId?: string | null;
    resourceType?: 'image' | 'raw' | null;
    deliveryType?: CloudinaryDeliveryType | null;
    format?: string | null;
    version?: string | number | null;
    timeoutMs?: number;
    maxBytes?: number;
  }
): Promise<{ buffer: Buffer; contentType?: string } | null> {
  const parsed = parseCloudinaryDeliveryInfo(rawUrl, {
    publicId: options?.publicId,
    resourceType: options?.resourceType,
    deliveryType: options?.deliveryType,
    format: options?.format,
    version: options?.version,
  });
  if (!parsed) return null;

  if (process.env.NODE_ENV === 'test' && parsed.cloudName === 'mock-cloud') {
    return null;
  }

  let fetchUrl = rawUrl;
  if (parsed.deliveryType === 'authenticated') {
    if (!isCloudinaryConfigured) return null;
    const signed = buildAuthorizedCloudinaryDownloadUrl({
      publicId: parsed.publicId,
      resourceType: parsed.resourceType,
      format: parsed.format,
      deliveryType: 'authenticated',
      expiresInSeconds: 120,
      attachment: false,
    });
    if (!signed) return null;
    fetchUrl = signed;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 8000);
  try {
    const res = await fetch(fetchUrl, {
      method: 'GET',
      signal: controller.signal,
      redirect: 'error',
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    const buf = Buffer.from(arr);
    if (options?.maxBytes && buf.length > options.maxBytes) {
      return null;
    }
    return {
      buffer: buf,
      contentType: res.headers.get('content-type') || undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export default cloudinary;
