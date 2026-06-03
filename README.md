# Devin Event-Driven Automation & Observability Engine

An automated, event-driven remediation orchestration pipeline built with the **Devin API** to programmatically resolve codebase issues, dependencies, and lint violations. This project features a glassmorphic dashboard tracking real-time agent observability, metrics, and interactive execution controls.

---

## Architecture Flow

```mermaid
graph TD
    A[GitHub Webhook / Trigger Form] --> B[Express Orchestration Server]
    B --> C[Devin API: POST /v1/sessions]
    C --> D[Devin Agent: Clone Fork, Remediate, Push Branch, Open PR]
    B --> E[Local JSON Database db.json]
    E --> F[Observability Dashboard: Glassmorphic UI]
    D --> B[Devin API Status Polling & Webhook Feedback]
    F --> G[Merge PR & Close Issue Action Button]
    G --> B[Express Server calls GitHub pulls/merge API]
```

---

## Core Features

1. **Remediation Control Center (Custom Triggers)**:
   * Launch Devin sessions on-demand with custom instructions using the sidebar widget.
   * Specify a **Task Title**, select the **Remediation Type** (Custom, Dependabot, or Lint), and provide **Detailed Instructions** (e.g. specific file paths, package requirements).
   * Generates instant feedback by immediately saving and displaying the instruction prompt in the agent log modal.

2. **GitHub Webhook Integration**:
   * Listens to issue events (`POST /api/webhook/github`) for automated remediation.
   * Spawns a Devin session automatically when an issue is opened on your repository, feeding the issue's title and description to the agent as instructions.

3. **Dynamic Observability Metrics**:
   * **Total Triggers:** Volume of automated/manual runs.
   * **Active Sessions:** Current count of running agents.
   * **Pull Requests Opened/Merged:** Tracks outputs created by Devin.
   * **Remediation Success Rate:** Percentage of completed runs that succeeded.
   * **Average Resolution Time:** Average duration taken by successful runs (formatted as `Xm Ys`).
   * **Developer Hours Saved:** ROI indicator estimating 2.5 hours of dev labor saved per successful remediation.

4. **Interactive Agent Logs Timeline**:
   * Click any row to expand a live timeline log displaying chat messages exchanged between Devin and the server/user.
   * Send new instructions to active sessions directly from the chat prompt inside the log modal.
   * Trigger programmatical PR merges and issue closures upon successful fixes.

5. **Advanced Automated Merging**:
   * Toggle the **Automate Merge** switch to let the system merge PRs autonomously.
   * Enforces strict chronological filtering: toggling Auto-Merge ON will **only** merge runs triggered *after* the toggle action. Existing/historical runs must still be reviewed and merged manually (notifying you via glassmorphic toast popups).

6. **Runs Table Pagination**:
   * Limits the dashboard table to **4 runs per page** using symmetrical grid bounds and responsive Previous/Next pagination buttons.

---

## Setting up GitHub Webhooks (Real-Time Triggers)

To connect repository events (like opening a new issue) directly to your local automation server:

1. **Expose Local Host**:
   Install and run a tunneling tool like ngrok or serveo to expose local port 3000:
   ```bash
   ssh -R 80:localhost:3000 serveo.net
   # or
   ngrok http 3000
   ```
   Copy the generated HTTPS URL (e.g. `https://12345.serveousercontent.com` or `https://abcdef.ngrok-free.app`).

2. **Configure Webhook on GitHub**:
   * Navigate to your fork repository settings: `https://github.com/<your-username>/superset_fork/settings/hooks`.
   * Click **Add webhook**.
   * Set **Payload URL** to: `https://<your-tunnel-url>/api/webhook/github`.
   * Set **Content type** to `application/json`.
   * Select **Let me select individual events** and check **Issues** (or Issue comments).
   * Click **Add webhook**.

---

## Installation & Setup

### Prerequisites
* [Node.js v22+](https://nodejs.org/) (for Windows / native execution)
* [Docker Desktop](https://www.docker.com/) (for containerized execution)
* A valid `DEVIN_API_KEY` (configured in the code or environment)
* A `GITHUB_TOKEN` with write access to merge PRs and close issues.

---

### Running on Windows (Native Node.js)

1. **Clone and Configure Environment:**
   Place a `.env` file in the **root directory** (`e:\challenge\.env`):
   ```env
   DEVIN_API_KEY=your_devin_api_key_here
   GITHUB_TOKEN=your_github_personal_access_token
   PORT=3000
   ```
   > [!WARNING]
   > Ensure the `.env` file is in the root directory (not in the `/public` folder) to prevent credential exposure.

2. **Install Dependencies:**
   ```powershell
   npm install
   ```

3. **Start in Development Mode:**
   ```powershell
   npm run dev
   ```
   The dev server will watch files for changes and run on `http://localhost:3000`.

---

### Running with Docker

1. **Set Up the Image Ignore Rules:**
   Verify that `.dockerignore` exists to prevent node modules and sensitive `.env` files from leaking into image layers.

2. **Build and Start Container:**
   Execute Docker Compose in the root folder:
   ```bash
   docker-compose up --build
   ```

3. **Access Dashboard:**
   Navigate to `http://localhost:3000` to interact with the dashboard.

---


