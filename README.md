# CampusFlow · University Chaos

CampusFlow is a synthetic campus registration and fee portal for CITE 2026. It includes student and administrator workspaces, simulated payments, atomic registration and waitlist handling, date sheets, timed MCQ exams, and published results. Academic times in the interface use Asia/Karachi.

## Setup

Requirements are Node.js 22.12 or newer, npm, and either a local Supabase stack or a dedicated Supabase demo project. Starting the local Supabase stack with the CLI requires Docker on Windows.

From the repository root, or from the extracted ZIP root:

```sh
npx supabase --workdir backend start
npx supabase --workdir backend status
```

The local start applies the migrations. To use a dedicated hosted project, apply the SQL files in `backend/supabase/migrations/` in filename order with the Supabase SQL Editor. Use a demo project reserved for this competition. Disable public signup in the hosted Auth settings.

Copy the root `.env.example` to `.env.local`. Fill in the database/API URL, the publishable (or legacy anon) key, and the server-only service role key using the local CLI output or Supabase dashboard. The frontend variables are `VITE_SUPABASE_URL` and either `VITE_SUPABASE_ANON_KEY` or `VITE_SUPABASE_PUBLISHABLE_KEY`. The seed and load scripts also read `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_PUBLISHABLE_KEY`. Service credentials belong in the root environment only.

The organizer data folder defaults to `UniversityChaos_Dataset/UniversityChaos_Dataset/data`. The submission ZIP uses a backend-only fixture directory. For another local location set `DATASET_DIR` relative to this README or to an absolute path.

### Run from the Git repository

```sh
npm ci
npm run seed
npm run dev
```

### Run from the competition ZIP

Create `frontend/.env.local` with **only** the frontend URL and public key variables above. The backend scripts read the root `.env.local`.

```sh
npm --prefix backend install
npm --prefix frontend ci
npm --prefix backend run seed
npm --prefix frontend run dev
```

Vite serves the portal at http://localhost:5173. Supabase serves the API, so there is no separate application server to start. For a Vercel deployment, configure the two frontend environment variables in the project and rebuild the frontend. The included Vercel rewrite handles direct loads of React Router routes.

## Demo accounts

| Role | Roll number | Password | Scenario |
| --- | --- | --- | --- |
| Admin | `ADMIN-001` | `Admin@123` | Manage records and publish date sheets/results |
| Student | `FA24-BCS-001` | `Student@123` | Paid fee, registered in CSC361, active MCQ available after fresh seed |
| Student | `FA24-BCS-002` | `Student@123` | Paid fee, competes for the last CSC363 seat |
| Student | `FA24-BCS-003` | `Student@123` | Unpaid fee, can simulate payment |
| Student | `FA24-BAI-002` | `Student@123` | 17 registered credits |
| Student | `FA25-BCS-001` | `Student@123` | Semester 4 registration window is closed |
| Student | `FA25-BCS-002` | `Student@123` | Unpaid fee and defaulter flag |
| Teacher | `TCH-001` | `Teacher@123` | Optional account reserved for a future teacher workspace |

Student emails follow `<lowercase-roll-number>@student.cite.test`. The admin signs in with `admin@cite.test` and the teacher email is `teacher@cite.test`. Use the organizer’s challan test cases from the backend fixtures to demo public verification.

The seed uses the supplied 202 accounts, 24 offered courses, 24 date-sheet entries, three quizzes, and 4,220 historical results. It shifts the active registration schedule relative to seed time, preserves the deliberately closed semester-4 window, and gives the core demo accounts an active slot. It preserves student submissions, payment changes, and corrected marks on reruns. New demo exam windows are relative to the seed time. The original date-sheet clashes are preserved for the admin to resolve.

## Load demonstration

From the Git repository, run `npm run load-test`. From the ZIP, run `npm --prefix backend run load-test`.

The script creates an isolated open registration window in an unused odd semester, a new five-seat course, and 50 paid synthetic students. It authenticates them before releasing their registration requests simultaneously. It checks the returned statuses and the stored seat count, then removes its own fixtures. Use a dedicated demo backend.

Expected output:

```text
Requests: 50, succeeded: 5, waitlisted: 45, failed: 0, overbooked: 0
```

The application spreads traffic through staggered registration slots, paginates and filters the large lists, indexes roll/challan/course identifiers, selects the fields used by each page, and shows loading, retry, and error states. PostgreSQL serializes registration writes within a semester to enforce the shared credit limit. Each seat and waitlist mutation locks its course row. The next eligible student in FIFO order gets a dropped seat.

## Results and grading

| Minimum percentage | Grade | Grade points |
| ---: | :--- | ---: |
| 85 | A | 4.00 |
| 80 | A− | 3.67 |
| 75 | B+ | 3.33 |
| 70 | B | 3.00 |
| 65 | B− | 2.67 |
| 60 | C+ | 2.33 |
| 55 | C | 2.00 |
| 50 | D | 1.00 |
| 0 | F | 0.00 |

Semester GPA and running CGPA are weighted by course credit hours across published results. Answer keys remain in administrator-only exam records. Autosave stores individual answers before the server deadline. A scheduled database job finalizes expired attempts from saved answers. Opening an expired in-progress attempt also finalizes it when the scheduler is unavailable.

## Known limitations

Payments and accounts are synthetic. The optional teacher workspace and real payment integrations are outside this implementation. Roll-number login uses the demo dataset’s predictable email pattern. The hosted Supabase and Vercel environments require explicit project credentials and deployment configuration. Do not upload the organizer fixture folder to a public repository or put it under the frontend directory.
