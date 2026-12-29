# UG147MOVIES large-video storage (Cloudflare R2)

This Worker adds authenticated, resumable multipart uploads to Cloudflare R2. It keeps Supabase for accounts and movie metadata. It does not upgrade Supabase or Vercel.

## Cloudflare setup (free testing)

1. Sign in to Cloudflare and open **R2 Object Storage**.
2. Create a Standard bucket named `ug147movies-videos`.
3. Open **Workers & Pages**, create a Worker named `ug147movies-r2-upload`.
4. Deploy the contents of `worker.js` as the Worker entrypoint. Add an R2 binding named `MOVIE_BUCKET` pointing to `ug147movies-videos`.
5. Add these Worker variables:
   - `APP_ORIGIN` = `https://ug147movies.vercel.app`
   - `SUPABASE_URL` = `https://ulczalymemwrgfbuxgfm.supabase.co`
   - `SUPABASE_ANON_KEY` = the project's publishable key (it is a public client key, not a secret).
6. Deploy the Worker. Its address will look like `https://ug147movies-r2-upload.<your-subdomain>.workers.dev`.
7. In UG147MOVIES, sign in as admin, open **Admin**, and paste that Worker address into the **Large upload service URL** field. Save it in that browser.

No Cloudflare API token or R2 secret is placed in the browser. The Worker checks the current Supabase session and verifies that the signed-in user's profile role is `admin`.

## Upload behaviour

- Admin uploads use 32 MiB multipart chunks; failed parts can be retried by restarting the upload.
- The Worker accepts MP4, WebM and MOV files up to 300 GB.
- Playback is served through the Worker at `/media/<object-key>` with HTTP byte-range support.
- The old Supabase Storage path remains available for files up to its configured 50 MB limit.

## Cost guardrail

Cloudflare R2's current free allowance is 10 GB-month of Standard storage, 1 million Class A operations, 10 million Class B operations, and no internet-egress charge. A single 1 GB file can be uploaded, but storing more than 10 GB-month or exceeding operation allowances can incur charges. Keep the test library below the free allowance and check usage before uploading multiple full-length films. No paid upgrade is required for this integration.
