# Supabase setup

1. Create a Supabase project.
2. Apply the two SQL files under `supabase/migrations/` in order in the SQL Editor, or connect this project with the Supabase CLI (`supabase link --project-ref <your-project-ref>`) and run `supabase db push`.
3. For local testing, copy the project URL and public anon key into `frontend/config.js`. For GitHub Pages, add them as repository variables named `SUPABASE_URL` and `SUPABASE_ANON_KEY`; the Pages workflow injects them at deploy time.
4. In GitHub, set **Settings → Pages → Source** to **GitHub Actions**. The workflow publishes `frontend` on pushes to `main`. Set the Supabase Auth **Site URL** to the resulting GitHub Pages URL so email confirmation redirects return to the app. Installability and geolocation require HTTPS or localhost.

The browser app stores measurements and notes locally first. Sign in from the account button and choose **Sync records** to upload this device's pending records and download records for that account. The migrations enable row-level security and restrict records to their owner. Supabase provides the authentication and database backend; the frontend is hosted separately as a static PWA. Never put a Supabase service-role key in the frontend.
