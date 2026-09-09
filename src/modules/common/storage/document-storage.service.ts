import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Storage } from '@google-cloud/storage';

/** Wraps Cloud Storage for identity-document uploads. The bucket is
 *  private with uniform bucket-level access and no public/allUsers binding
 *  (see main.tf) — the only read path this service exposes is a
 *  short-lived signed URL minted for a single registry-admin review
 *  action, never a permanent or public link. */
@Injectable()
export class DocumentStorageService {
  private readonly storage = new Storage();

  constructor(private readonly config: ConfigService) {}

  private get bucketName(): string {
    const bucketName = this.config.get<string>('identityDocs.bucketName');
    if (!bucketName) {
      throw new Error('IDENTITY_DOCS_BUCKET is not configured');
    }
    return bucketName;
  }

  async upload(
    objectPath: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<void> {
    const file = this.storage.bucket(this.bucketName).file(objectPath);
    await file.save(buffer, {
      contentType,
      resumable: false,
      metadata: { cacheControl: 'private, max-age=0, no-store' },
    });
  }

  async getSignedReadUrl(
    objectPath: string,
    expiresInMinutes = 10,
  ): Promise<string> {
    const file = this.storage.bucket(this.bucketName).file(objectPath);
    const [url] = await file.getSignedUrl({
      action: 'read',
      expires: Date.now() + expiresInMinutes * 60_000,
    });
    return url;
  }

  async delete(objectPath: string): Promise<void> {
    await this.storage
      .bucket(this.bucketName)
      .file(objectPath)
      .delete({ ignoreNotFound: true });
  }
}
