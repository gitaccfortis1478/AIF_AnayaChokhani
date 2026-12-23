# FormaOS MVP App

Multi-page prototype for a grounded interior-design assistant. Each top-level
navigation item is implemented as its own route:

- `/` - Overview
- `/workspace` - full frontend-to-backend design journey
- `/project/{id}` - project wizard and saved design
- `/planner` - interactive room and budget planner
- `/catalogue` - sample furniture catalogue
- `/image-smoke` - product image mapping smoke page
- `/validation` - fit, budget, sourceability, and Vastu checks
- `/design/{id}/brief` - shareable export brief for a saved backend design
- `/research` - measurable research comparison
- `/evaluation` - frozen evaluation plan and metrics
- `/roadmap` - implementation phases

## Prerequisites

- Node.js `>=22.13.0`
- npm
- Python `>=3.11`
- uv

This workspace includes local tool installs under `.tools/`. Use this command
from the repository root before running app commands:

```bash
export PATH="$PWD/.tools/node/bin:$PWD/.tools/bin:$PATH"
export UV_CACHE_DIR="$PWD/.uv-cache"
export PYTHONPATH=backend
```

Or for Windows, run these commands in the Powershell

```powershell
$env:PATH = "$PWD\.tools\node\bin;$PWD\.tools\bin;$env:PATH"
$env:UV_CACHE_DIR = "$PWD\.uv-cache"
$env:PYTHONPATH = "backend"
```

## Frontend

Set `NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL` in the repository-root `.env` to the Python
API URL. The frontend reads this value at startup or build time. Restart the
dev server after changing it.

```bash
cd frontend
npm install
npm run dev
```

Then open the local URL printed by the development server.

`npm run dev` uses the Next.js development server on Windows and macOS.
The frontend calls the Python
backend below and needs no local Workers bindings. Use `npm run dev:cloudflare`
to test with vinext and Cloudflare Workers. Deployment builds still use vinext
and target Cloudflare.

On Windows, install Node.js and run `npm ci` in this checkout rather than copying
`node_modules` or `.tools` from a Mac: these contain platform-specific binaries.
If Worker mode fails at startup with `fetch failed`, `ECONNRESET`, or a timeout,
use `npm run dev` for local app development.

## Backend

### Google accounts on Supabase

For account deletion, apply [the deletion migration](supabase/migrations/20261221000000_delete_account.sql)
after the account and project migrations and before deployment. It checks the session and
project list before deleting projects and the user in one transaction. Keep R2 list and
delete permissions enabled. Deploy the updated sign-in page before enforcing both
agreement fields on the backend. Test with a disposable account.

Apply [the account migration](supabase/migrations/20261122000000_google_accounts.sql)
in the Supabase SQL Editor. In the Render backend environment, set
`SUPABASE_URL` to the project URL and `SUPABASE_SECRET_KEY` to a Supabase
secret key. Keep the secret key in the backend environment. Redeploy the
backend with its existing Google and cookie settings.

The backend verifies Google credentials and stores account profiles and
sessions in Supabase. On first sign-in it creates a random user ID. Repeat
sign-ins use the verified Google account ID and restore the saved profile.
If the existing account file is available, Google accounts keep their IDs and
profiles when they next sign in. Preserve that file when deploying, and expect
existing sessions to require a fresh sign-in. Local development can leave both
Supabase variables empty to use the file-backed account store.

Apply [the projects and designs migration](supabase/migrations/20261122000001_projects_and_designs.sql)
after the accounts migration. With the same Supabase configuration, FastAPI
lists and saves project drafts at `/api/projects` and reads and writes generated
designs through the Supabase Data API. The browser sends the session cookie
and FastAPI resolves the owner before querying.

The backend uses HTTP through `httpx`. For example, listing projects sends
`GET /rest/v1/yourspace_projects` with an owner filter. Reading a design joins
its project with PostgREST's embedded relationship syntax and filters on the
project's owner. Writes send JSON, and Postgres enforces the migration's
constraints.

New drafts require Supabase. Drafts with photos also require private R2 storage.
The workspace does not write a browser fallback. If online saving fails, keep
the page open and retry before leaving. Older device-only drafts can be
recovered from the workspace as new projects after signing in on that device.
Existing file-backed designs remain readable while their files are available.
Saving an existing design writes its metadata to Supabase.

```bash
uv sync
uv run uvicorn formaos.api.main:app --app-dir backend --reload
```

For the deterministic local demo flow without OpenRouter/API spend:

```bash
FORMAOS_DEMO_PLANNER=1 uv run uvicorn formaos.api.main:app --app-dir backend --reload
```

Health check:

```bash
curl "${NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL}/api/health"
```

### Production catalogue and project images

In the Supabase SQL Editor, apply any pending files in [supabase/migrations](supabase/migrations)
in filename order. The catalogue migration enables pgvector and creates a service-role-only
search function. The app uses the existing 384-dimensional catalogue embeddings and applies
the category, dimensions and budget filters in Postgres.

From the repository root, load the target project's `SUPABASE_URL` and
`SUPABASE_SECRET_KEY` into the shell or the local `.env`, then run:

```sh
uv run --directory backend python -m formaos.catalogue.index_catalogue --catalogue data/curated/abo_mvp_catalogue_with_images.csv --seed-pgvector --smoke-pgvector
```

Seeding upserts by item ID. Run it again when catalogue rows change. Removed CSV rows
remain in the table until removed explicitly. Set `CATALOGUE_VECTOR_STORE=pgvector`
on the backend after the smoke checks pass.

In Cloudflare, create a private R2 bucket, such as `myspace-project-images`, with public
access and public custom domains disabled. Create an R2
API token with **Object Read & Write** access restricted to that bucket. Copy the account's
S3 endpoint URL, access key ID and secret access key to the backend's Render environment:

```dotenv
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SECRET_KEY=<server-side Supabase secret key>
CATALOGUE_VECTOR_STORE=pgvector
R2_ENDPOINT_URL=https://<account-id>.r2.cloudflarestorage.com
R2_BUCKET=myspace-project-images
R2_ACCESS_KEY_ID=<R2 access key ID>
R2_SECRET_ACCESS_KEY=<R2 secret access key>
NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL=https://www.myspace.design
MYSPACE_COOKIE_SECURE=1
MYSPACE_COOKIE_SAMESITE=lax
```

### Render Static Site

Keep FastAPI running as a Web Service. Attach `api.myspace.design` to it and
verify HTTPS before switching the frontend. Create a Static Site from
`feature/static-frontend` with root directory `frontend`, build command
`npm ci && npm run build` and publish directory `out`. No start command is needed.
Set these public build variables on the Static Site:

```dotenv
NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL=https://www.myspace.design
NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL=https://api.myspace.design
```

The browser calls FastAPI directly. Register the exact frontend origin in Google
OAuth and in the backend's comma-separated allowed frontend origins. For staging,
use another HTTPS subdomain of myspace.design and include it in both lists.
Separate onrender.com hosts can lose session cookies in Incognito. Rebuild after
changing public variables. Never put backend keys on the static site.

New links use `/project/?id=...` and `/design/brief/?id=...&revision_id=...`.
For old bookmarks add Render **Rewrite** rules from `/project/*` and `/design/*`
to `/legacy-project.html`. Existing files take precedence. Do not rewrite all
paths to the homepage. For local preview run `npm start` from frontend after a
build (requires Python 3). This file-only preview does not emulate Render rewrites.

To verify image storage, sign in, create a project with a room photo, generate an image,
and reopen the project in another browser with the same account. Generated images and
draft photos are written to R2 on save, with object references in Supabase. Workspace
image URLs point to the backend, which checks the signed-in project owner on each request.
Opening an image URL while signed out or from a different account should deny access.
Keep the existing backend disk and browser
drafts for older images until those projects have been saved with R2 enabled.
Project deletion verifies ownership, deletes all objects under the project's private
R2 prefix (including superseded uploads), and verifies the prefix is empty before
deleting the Supabase project and its cascading design records. Keep R2 list and
delete permissions enabled. If cleanup fails, retry deletion. Previously deleted
projects are not swept by this operation.

### ABO catalogue images

Upload the JPGs from `frontend/public/product-images/` into the private
`myspace-abo-catalogue` bucket under the `product-images/` prefix. Use a
bucket-scoped Object Read token on the Render backend and set
`CATALOGUE_R2_ENDPOINT_URL`, `CATALOGUE_R2_BUCKET`, `CATALOGUE_R2_ACCESS_KEY_ID`,
and `CATALOGUE_R2_SECRET_ACCESS_KEY` there. The upload script needs a separate
Object Read & Write token. The backend serves curated images at
`GET /api/catalogue/images/{filename}` and uses the same objects for generation
and product matching. Catalogue search still uses the seeded Supabase records.

Core API routes:

- `GET /api/health`
- `POST /api/session`
- `POST /api/chat`
- `GET /api/design/{id}`
- `POST /api/design/{id}/revise`
- `GET /api/catalogue/search`
- `GET /api/export/{id}`

## Validate

```bash
npm run build
npm test
uv run python -c "from formaos.contracts import RoomBrief; print(RoomBrief(room_type='living_room', width=10, depth=12, units='ft', budget_inr=85000).room_type)"
uv run pytest backend/tests/test_room_state.py
```

Run the frozen evaluation and final acceptance check:

```bash
uv run python backend/formaos/eval/run_eval.py
npm run demo:acceptance
```

## Dataset Commands

Download the ABO (Amazon Berkeley Objects) dataset

```bash
uv run python backend/formaos/catalogue/download_abo.py
```

Extract the ABO dataset tar files

```bash
uv run python backend/formaos/catalogue/extract_abo.py
```

Inventory extracted ABO listings:

```bash
uv run python backend/formaos/catalogue/inspect_abo.py --input data/external/abo --output artifacts/metrics/abo_inventory.json
```

Create the starter curated catalogue:

```bash
uv run python backend/formaos/catalogue/curate_abo_subset.py --input data/external/abo --output data/curated/abo_mvp_catalogue.csv --limit 200
```

Validate the curated catalogue and create a price review queue:

```bash
uv run python backend/formaos/catalogue/validate_catalogue.py --catalogue data/curated/abo_mvp_catalogue.csv --summary artifacts/metrics/catalogue_validation.json --price-review data/curated/price_review_queue.csv
```

Map ABO product images after `abo-images-small.tar` has been downloaded and
extracted:

```bash
uv run python backend/formaos/catalogue/map_images.py --catalogue data/curated/abo_mvp_catalogue.csv --abo-root data/external/abo --images-root data/external/abo/images --output data/curated/abo_mvp_catalogue_with_images.csv --summary artifacts/metrics/image_mapping_summary.json --strict
```

Build and smoke test the local Chroma retrieval index:

```bash
uv run python backend/formaos/catalogue/index_catalogue.py --catalogue data/curated/abo_mvp_catalogue_with_images.csv --chroma-path data/vectorstores/chroma --summary artifacts/metrics/chroma_index_summary.json --smoke-report artifacts/metrics/retrieval_smoke_report.json --strict
```

## Main files

- `app/layout.tsx` - shared app shell and navigation
- `app/globals.css` - visual system and responsive layout
- `app/data.ts` - nav items, sample catalogue, metrics, and helpers
- `app/components/PlannerTool.tsx` - interactive MVP planner
- `app/components/ZoneGrid.tsx` - 3 by 3 placement grid for Vastu zone chips
- `app/*/page.tsx` - distinct route pages
- `docs/product_scope.md` - MVP scope and deferred list
- `docs/contracts.md` - shared frontend/backend contracts
- `backend/formaos/contracts.py` - Pydantic state and API models
- `backend/formaos/api/main.py` - initial FastAPI surface
- `backend/formaos/agents/planner.py` - OpenRouter-backed Planner node with strict JSON validation
- `backend/formaos/agents/designer.py` - Designer node that turns planner needs into validated retrieval slots
- `backend/formaos/agents/grounder.py` - Grounder node that retrieves real ABO catalogue items or typed no-fit failures
- `backend/formaos/agents/critic.py` - Critic node for fit, budget, sourceability, and opt-in Vastu checks
- `backend/formaos/agents/reviser.py` - deterministic Reviser that edits slots from Critic repair notes
- `backend/formaos/agents/graph_loop.py` - bounded LangGraph Planner to Designer to Grounder to Critic retry loop
- `backend/formaos/agents/pipeline.py` - typed Planner to Designer pipeline helper
- `backend/formaos/placement/zones.py` - 3 by 3 zone model and automatic placement defaults
- `backend/formaos/catalogue/*.py` - ABO inventory, curation, validation, and image mapping scripts
- `backend/formaos/vastu/schema.py` - Pydantic schema and generator for opt-in Vastu seed rules
- `backend/formaos/vastu/checker.py` - deterministic Vastu scorer with per-item badges and repair notes
- `data/vastu/seeds.csv` and `data/vastu/vastu_rules_v1.json` - manually curated Vastu MVP seed rules

## Explorable interior worlds (Marble)

Set `WORLDLABS_MARBLE_API_KEY` in the backend's `.env` and restart the Python
server. In Workspace, generate a concept image, then click **Create 3D world**.
The selected `displayedConcept.image_data_url` is sent to the backend, validated
against that saved design, and submitted as base64 image input to Marble with a
prompt to reconstruct the interior as an explorable world. Generation uses your
World Labs API credits and starts only when you click the button.

The backend endpoints are `POST /api/design/{design_id}/worlds` (start/reuse a job)
and `GET /api/design/{design_id}/worlds/{image_hash}` (poll/load the result). Jobs
are saved per image with the design, so reopening it resumes generation and each
image revision has its own world. The key stays on the server. Worlds are created
with `permission.public=false`.

The workspace renders returned SPZ assets in an interactive Spark viewer with
keyboard movement, mouse/touch looking, reset and fullscreen controls. It requires
WebGL and access to the pinned Three.js/Spark CDN modules and World Labs asset URLs.
Reloading the view refreshes asset URLs; **Open in Marble** is also available and
may require signing in with the generating World Labs account. A world is an AI
reconstruction of an image, not a dimensionally validated room model.

References: [World generation API](https://docs.worldlabs.ai/api/reference/worlds/generate),
[World assets](https://docs.worldlabs.ai/api/reference/worlds/get), and
[SPZ rendering conventions](https://docs.worldlabs.ai/api/rendering-spz).
