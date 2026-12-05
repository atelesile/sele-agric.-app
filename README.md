# Sele Farm Companion

Sele Farm Companion is a mobile-first, offline-capable farm fieldwork app. The current starter release focuses on field measurements, row spacing, crop input arithmetic, a local fieldbook, weather/daylight, and optional Supabase sync.

## Run locally

This is a static app with no npm dependencies or build step. Python 3 is only needed to serve it locally. From the project folder, run:

```powershell
python -m http.server 8000 --directory frontend
```

Open `http://localhost:8000`. GPS and service-worker support require localhost or HTTPS. Stop the local server with **Ctrl+C**.

## Deploy to Render

This app is a static site. Render should publish the `frontend` directory, where the app's `index.html` is located. A Render Blueprint configuration is included in [`render.yaml`](./render.yaml). The repository root also includes a small redirect page as a fallback if an existing Render service publishes the repository root.

For an existing Render service, open its **Settings** and confirm:

- The service type is **Static Site**, not **Web Service**.
- The deploy branch is `main`.
- The build command is `echo "No build step required"`.
- The publish directory is `frontend`.

Save any changes and trigger a new deploy. If the deployment says it succeeded but the site still returns an error, use **Manual Deploy → Clear build cache & deploy**. Open the public `onrender.com` URL shown on the service page; with the correct publish directory, the app is served from `/`.

For a new service using the Blueprint, choose **New → Blueprint** and connect this repository. For an existing service, adding `render.yaml` does not automatically change its dashboard settings; update the settings above or create/sync a Blueprint.

## Push to GitHub and deploy

1. Create an empty **public** GitHub repository named `repo` under your account. Do not initialize it with a README, license, or `.gitignore`.
2. Open PowerShell in this project folder and run the following. Replace `YOUR_USERNAME` with your GitHub username:

   ```powershell
   git init -b main
   git add .
   git status
   git commit -m "Initial Sele Farm Companion app"
   git remote add origin https://github.com/YOUR_USERNAME/repo.git
   git push -u origin main
   ```

   Review `git status` before committing and make sure no credentials or private files are staged. If Git asks for your identity, set it with your own details:

   ```powershell
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   ```
3. In the GitHub repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
4. Check the **Actions** tab for the `Deploy Sele Farm Companion to GitHub Pages` workflow. Once it succeeds, the site URL is `https://YOUR_USERNAME.github.io/repo/`.

The workflow publishes `frontend` on relevant pushes to `main` or when manually run. The service worker caches the app shell; field records and the last downloaded forecast are saved in browser storage when offline.

## Included tools

- Rectangle, square, triangle, circle, and irregular polygon area calculations in square metres, hectares, and acres.
- Optional row length, within-row spacing, and between-row spacing notes, with an estimated planting-position count when both spacings are supplied.
- GPS boundary capture: select **Irregular / GPS boundary** and start the walk. The first GPS fix is the start; tap **Add corner** at each bend. A live line follows the walk. Return near the start, tap **Finish & close boundary**, then calculate. At least three corner points are required; phone GPS area is approximate and not survey-grade.
- GPS field-walk tracking with distance, duration, route preview, recovery of unfinished drafts, and offline saving.
- Seed, fertilizer, pesticide, nematicide, herbicide, fungicide, and expected-yield quantity calculations. Enter the rate from the applicable product label or trusted local recommendation; the app does not recommend chemical rates.
- Current conditions, a seven-day forecast, UV index, sunshine duration, sunrise, and sunset from Open-Meteo when online and location is available.
- Local field notes and measurements, with account-scoped, two-way record sync to Supabase.

## Supabase

Follow [backend/README.md](./backend/README.md) to deploy all migrations and enable row-level access. To enable sync in GitHub Pages, add `SUPABASE_URL` and `SUPABASE_ANON_KEY` as GitHub repository variables; the Actions workflow injects them into the deployed copy of `config.js`. Do not put a service-role key in browser code.

## Not included yet

Photo-based pest, disease, and nutrient diagnosis is not enabled. It requires a verified agronomy inference service and should not be inferred from photos without one. Basemaps, farm/crop catalogs, region-specific planting-rate presets, editing/deleting records, and production-grade account/data management are also future work. Weather and sync need an internet connection; GPS needs location permission and a secure origin.
