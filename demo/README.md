# Catalog demo seeders

Run this operator CLI from the backend checkout after `npm ci` (Node.js 22+). Use an existing verified administrator account for the selected backend. Enter its credentials without echoing the password or putting it in shell history.

```bash
read -r -p 'Admin email: ' PRINT_IT_ADMIN_EMAIL
read -r -s -p 'Admin password: ' PRINT_IT_ADMIN_PASSWORD
printf '\n'
export PRINT_IT_ADMIN_EMAIL PRINT_IT_ADMIN_PASSWORD
```

## Catalog V2

V2 adds 100 distinct Arabic-language 3D-printing products in nine categories. The dataset has 200 variants with decimal SYP prices and unit costs. The current Admin API and canonical contract accept only `IN_STOCK` catalog variants. V2 imports 162 in-stock variants and reports the other 38 as deferred. The deferred records retain `MADE_TO_ORDER`, zero stock, and their planned lead times in the dataset.

```bash
# Validate the data, manifest, and local image bytes offline
npm run seed:catalog:v2 -- --validate

# Preview and then apply against a V2-capable local backend
LOCAL_BACKEND_ORIGIN=http://localhost:3003
npm run seed:catalog:v2 -- --base-url "$LOCAL_BACKEND_ORIGIN"
npm run seed:catalog:v2 -- --base-url "$LOCAL_BACKEND_ORIGIN" --apply
```

Dry-run authenticates, reads the catalog and checks existing media. `--apply` enables catalog writes. A remote apply also requires HTTPS and `--confirm-remote` set to the exact origin. The CLI requires the `X-Catalog-Product-Idempotency: uuid-v8` response header on the Admin Product list, which older backends lack.

V2 uses a deterministic version-8 UUID in the optional `Idempotency-Key` header on Admin Product creation. The UUID is the draft's product ID. The server inserts under that primary key and returns the existing product for a matching replay. Reusing the key with different copy or category returns HTTP 409. Requests without the header use the original Admin Product create behavior. Category slugs and variant SKUs are stable. Product titles, descriptions, and image alt text are clean Arabic.

Use one V2 writer per backend and avoid concurrent edits to its products. Rerun the same command after an interrupted request. It scans all Admin Product pages, checks for collisions before writes, resumes drafts, preserves existing variants and stock, matches uploaded media by its bytes, and publishes completed drafts. Conflicting product titles, category matches, SKU specifications, multiple image records, and existing image records with missing or unexpected bytes stop the run for review. Existing legacy rows and orders remain in place. The legacy commands below are still available for their own records.

Review [the contact sheet](catalog-v2/contact-sheet.webp) and [the image manifest](catalog-v2/image-manifest.json). The manifest records each asset's source, creator, attribution, license where applicable, and checksum. Commons photos carry visible credit and license information and preserve title, source, and change details in WebP metadata. Share-alike applies to the corresponding adapted WebPs. Original illustrations were rendered for the products and are demo representations. The CLI uploads each local WebP through the existing image API.

```bash
# Rebuild the contact sheet from the checked-in WebPs
node demo/catalog-v2/prepare-artwork.mjs
# Regenerate original illustrations and rebuild the contact sheet
node demo/catalog-v2/prepare-artwork.mjs --render
```

## Legacy catalog

## Seed and resume

```bash
# Inspect the local catalog and preview a 20-product seed
LOCAL_BACKEND_ORIGIN=http://localhost:3003
npm run seed:catalog -- --base-url "$LOCAL_BACKEND_ORIGIN" --count 20

# Apply to the local backend
npm run seed:catalog -- --base-url "$LOCAL_BACKEND_ORIGIN" --count 20 --apply

# After final deployment, preview and confirm an explicit origin for Render
RENDER_ORIGIN=https://print-it-g3bv.onrender.com
npm run seed:catalog -- --base-url "$RENDER_ORIGIN" --count 100
npm run seed:catalog -- --base-url "$RENDER_ORIGIN" --count 100 --apply --confirm-remote "$RENDER_ORIGIN"
```

The CLI defaults to `http://localhost:3002`. The backend setup uses port `3003`, so pass `--base-url http://localhost:3003` for that setup. All remote targets require HTTPS. Dry-runs create an administrator login session and use read requests for Catalog inspection. Catalog mutations require `--apply`. Remote mutations additionally require the exact origin in `--confirm-remote`. [Backend setup](../README.md#local-setup)

Seed counts are 20, 50, 100 (default), and 200. Each larger count extends the same catalog. The CLI scans all Admin Product pages and reuses compatible active categories, creating only missing demo groupings. It uses the product identifier in the title and ownership marker in the description, deterministic variant SKUs, and an exact image alt-text marker. Keep these markers on managed records and reserve them for this tool. The seed uses the ten local illustrative WebPs, two or three active in-stock variants per new product, and decimal SYP prices and costs. The server assigns the SYP currency. A draft is published once it has an active variant and verified seed media.

Rerun with the same target and count after an interrupted request. Existing products and matching variants keep their IDs, prices, and current stock. Separate media repair handles stale image records. Manually created matching titles, reserved identifiers with ambiguous ownership, or conflicting SKUs and specifications stop the run and require operator review. Run one writer per backend and avoid concurrent edits of managed records. The current API checks product title availability without a database uniqueness constraint or an idempotency key for creation. Requests run serially, with remote pacing and bounded retries on HTTP 429. Timeouts and other ambiguous write failures stop the run so the next run can inspect current state.

## Localize the existing 20 products and expand to 100

Use the same backend for both stages. These commands target the hosted demo. For the local setup, use `--base-url http://localhost:3003` in each command and omit `--confirm-remote`.

```bash
RENDER_ORIGIN=https://print-it-g3bv.onrender.com

# Preview and apply Arabic copy to the existing 20 products
npm run seed:catalog -- --base-url "$RENDER_ORIGIN" --count 20 --localize-arabic
npm run seed:catalog -- --base-url "$RENDER_ORIGIN" --count 20 --localize-arabic --apply --confirm-remote "$RENDER_ORIGIN"

# Preview and complete a 100-product seed with Arabic copy on new products
npm run seed:catalog -- --base-url "$RENDER_ORIGIN" --count 100
npm run seed:catalog -- --base-url "$RENDER_ORIGIN" --count 100 --apply --confirm-remote "$RENDER_ORIGIN"
```

`--localize-arabic` selects existing products by their title identifier and description ownership marker. It skips missing products and copy that already matches. Apply sends only the title and description to the Admin Product PATCH endpoint, preserving product and variant IDs, publication status, categories, existing images, prices, stock, and historical orders. Rerun the same command after an interruption. Keep the identifiers and markers in the Arabic copy so the seed and media repair can still find these products. Run localization and media repair separately.

The normal seed creates new drafts with Arabic titles and descriptions and completes any unfinished seed drafts in the selected range. Review the expansion dry-run for any pending work on the existing 20 before applying.

## Recover media after a restart, spin-down, or redeploy

```bash
RENDER_ORIGIN=https://print-it-g3bv.onrender.com
npm run seed:catalog -- --base-url "$RENDER_ORIGIN" --repair-media
npm run seed:catalog -- --base-url "$RENDER_ORIGIN" --repair-media --apply --confirm-remote "$RENDER_ORIGIN"
unset PRINT_IT_ADMIN_EMAIL PRINT_IT_ADMIN_PASSWORD
```

Repair checks all seed-managed products by default. An explicit `--count` limits it to the corresponding seed identifiers. Render Free can lose files uploaded in local storage mode while Neon retains products, variants, orders, and image metadata. The checked-in assets survive as deployment source files, and the CLI can restore the seed-managed images through the Admin API with either storage driver. [Object storage configuration](../docs/architecture/OBJECT_STORAGE.md) · [Render Free filesystem behavior](https://render.com/docs/free#local-files-lost-on-redeploy)

Repair uses HTTP GET and checks that the complete WebP bytes match the local asset. A missing image (HTTP 404 or 410) triggers upload to the **same product** if there is no verified seed image already. The replacement gets a new image ID and storage key. Before deleting each stale seed image record, the CLI rereads metadata and rechecks that the stale URL is missing and a different URL serves the expected image. An unexpected response or corrupt image stops the run for review. Repair preserves publication, product and variant identity, stock, prices, orders, and manual images. Private request photos and legacy uploads without the exact seed marker are outside its scope. Recovery runs only by explicit operator command.
