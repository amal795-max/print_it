# Object storage

Neon PostgreSQL stores product image rows and custom request attachment metadata, including the key that identifies each file. The storage driver holds the bytes. Switching drivers needs no schema migration. Catalog images retain their UUID and optional image extension, and request photos retain their extensionless UUID.

## Adapter Pattern and Dependency Inversion

`ProductImageStorage` and `AttachmentStorage` are the contracts the feature services depend on. Each feature module uses Nest dependency injection to supply its local or S3 adapter. The local adapters use the filesystem. The S3 adapters share one AWS SDK client and use a separate bucket for each feature. The services own validation, database writes, and authorization. They never need the endpoint, credentials, or bucket names.

Catalog upload routes stage one file in a private per-request temporary directory and validate actual content with Sharp before copying or streaming it to the selected store. The upload interceptor removes the directory after processing, including when parsing or validation fails. Custom request uploads keep their existing bounded memory strategy, with one to five photos. Both accept JPEG, PNG, and WebP up to 10 MiB each and limit decoded images to 40 million pixels. Downloads stream through the backend.

## Configuration and security

| Variable | Local | S3 |
| --- | --- | --- |
| `STORAGE_DRIVER` | `local` (default) | `s3` |
| `S3_ENDPOINT` | Ignored | Supabase S3 endpoint, for example `https://PROJECT_REF.storage.supabase.co/storage/v1/s3` |
| `S3_REGION` | Ignored | Project region displayed in Supabase |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Ignored | Server-side S3 credentials from the Supabase dashboard |
| `S3_PRODUCTS_BUCKET` | Ignored | `products` by default |
| `S3_ATTACHMENTS_BUCKET` | Ignored | `custom-requests` by default |

Enable the S3 protocol in Supabase Storage settings and create both buckets as private. Allow JPEG, PNG, and WebP and set the bucket and project upload limits to at least 10 MiB. Keep credentials in the backend environment. Supabase S3 access keys bypass RLS and can access every bucket in the project. The SDK uses Signature V4 with path-style addressing and sets optional request and response checksums to `WHEN_REQUIRED`. Production endpoints must use HTTPS. The application validates configuration at startup and discovers connectivity or permissions problems on storage requests. [Supabase S3 authentication](https://supabase.com/docs/guides/storage/s3/authentication) · [Supported S3 operations](https://supabase.com/docs/guides/storage/s3/compatibility) · [AWS SDK checksum settings](https://docs.aws.amazon.com/sdkref/latest/guide/feature-dataintegrity.html)

`GET /media/{key}` uses PostgreSQL to look up the product and its publication state before reading bytes. Published images are public via that route and draft images require a verified administrator session. `GET /api/v1/custom-requests/{id}/attachments/{attachmentId}/content` requires a verified owner or administrator and matching request and attachment IDs. The backend returns its existing URLs and never issues signed URLs or redirects to Storage. It validates object keys before filesystem or S3 calls. Catalog responses use an allowed image MIME type and photo downloads use the validated type from PostgreSQL. Both responses use `private, no-store` and `nosniff`.

## Failure handling and consistency

- Each S3 operation has a 15-second deadline, including the download body, and a 3-second connection timeout. The SDK makes one attempt per operation. An unconfirmed upload may take an additional deadline for the compensating delete. A request with multiple photos can run multiple operations, and resubmission retains the existing PostgreSQL row lock while uploading replacements.
- A missing object returns `404`. S3 failures before a response body starts return a generic `503`. A failure after streaming starts aborts the response. S3 mode always reads and writes through S3.
- Uploads write bytes before creating metadata. If a database write fails before the transaction reaches commit, the service tries to delete the newly written objects. If commit fails after writes succeeded, it retains the objects because PostgreSQL may have committed the references before losing the connection.
- Deletions commit metadata changes first and attempt object cleanup afterward. The API can return success when cleanup fails. An unreferenced private object remains unreachable through application routes.
- The existing publication check counts image rows. A missing object can still leave an image row, and concurrent publish and remove requests can race because they check those rows in separate operations.
- A process exit after upload or metadata deletion, a failed cleanup, or a timed-out PUT that finishes after its compensating delete can leave orphaned objects. An interrupted process or a failed local cleanup can also leave temporary files until the host clears them. There is no outbox or durable cleanup job. Reconcile suspected orphans against committed rows after active writes have drained.

## Isolated Supabase smoke test

1. Use a disposable Supabase project and a separate local PostgreSQL database with the application schema. Provision two private test buckets and a revocable S3 access key. Put the credentials in the local backend environment and point `S3_ENDPOINT` to the disposable project.
2. With the local backend running in S3 mode, sign in through Swagger as a verified Admin. Upload a small PNG to a draft product. Check the returned backend URL with the Admin session and anonymously. Add an active variant, publish the product, and verify anonymous access.
3. As a verified Customer, submit a photo and open its returned content URL as the owner and Admin. Verify that a different Customer receives `404`. Direct unauthenticated access to the private buckets should fail. Restart the backend and verify that both uploads are still available through the authorized routes.
4. Unpublish the test product and remove the test image through the API. Check that the corresponding object was removed. Remove only the disposable test resources and revoke the test key when finished.

Automated verification uses a loopback S3 fixture and mocked SDK failures. A real Supabase project is a separate operator smoke test.

## Deployment and rollback

1. Before switching an existing deployment, pause media writes and inventory storage keys referenced by Neon. Copy surviving local files into the matching private bucket under their exact keys. Supply the correct image `Content-Type` metadata and verify the sizes. Files already lost from Render need a backup or replacement. The catalog seeder can repair seed-managed Catalog images through the API. [Demo media repair](../../demo/README.md)
2. Set `STORAGE_DRIVER=s3` and the S3 settings in the Render backend environment. Keep the existing Neon connection and media base URL. Verify one published image, one draft preview, and one private attachment before resuming writes.
3. For an application rollback, prefer a release that can still use the same S3 buckets. To switch back to local, pause writes, copy all currently referenced objects including post-cutover uploads into the corresponding local directories, and verify them before restarting with `STORAGE_DRIVER=local`. On Render Free this restores the risk of file loss. Keep the S3 copies until rollback verification finishes.
