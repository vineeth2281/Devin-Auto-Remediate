const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

// Manually parse and load .env file if it exists in the root directory
const dotenvPath = path.join(__dirname, '.env');
if (fs.existsSync(dotenvPath)) {
  try {
    const envContent = fs.readFileSync(dotenvPath, 'utf8');
    envContent.split(/\r?\n/).forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const firstEquals = trimmed.indexOf('=');
        if (firstEquals !== -1) {
          const key = trimmed.substring(0, firstEquals).trim();
          const val = trimmed.substring(firstEquals + 1).trim().replace(/^['"]|['"]$/g, ''); // strip optional enclosing quotes
          if (key) {
            process.env[key] = val;
          }
        }
      }
    });
    console.log("Loaded configurations from .env file successfully.");
  } catch (err) {
    console.error("Error reading .env file:", err);
  }
}

const app = express();
const PORT = process.env.PORT || 3000;
const DEVIN_API_KEY = process.env.DEVIN_API_KEY || "apk_user_ZW1haWx8NmExZGFhZWEyZmFlODBkMDdiZWI3ZDFlX29yZy1lMDMwYzQ0MmI4YzM0MjJkYTE1MTQ1MzM0NmRkOTAzMjplODI3N2FlMGFmZTU0ZGFkOTMwOTQyNWEyMTU1MGZiOQ==";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || ""; // Can be set via GITHUB_TOKEN=ghp_xxx npm start
const TARGET_REPO = "vineeth2281/superset_fork";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Simple file-based database path
const DB_FILE = path.join(__dirname, 'db.json');

// Initialize database
let db = { runs: [], autoMerge: false };
if (fs.existsSync(DB_FILE)) {
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (db.autoMerge === undefined) {
      db.autoMerge = false;
    }
  } catch (err) {
    console.error("Error reading database, creating new one:", err);
  }
}

function saveDB() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
  } catch (err) {
    console.error("Error saving database:", err);
  }
}

// Fetch all runs and compute metrics
app.get('/api/runs', (req, res) => {
  const runs = db.runs;
  const totalRuns = runs.length;
  const running = runs.filter(r => r.status === 'running').length;
  const completed = runs.filter(r => r.status === 'completed' || r.status === 'finished').length;
  const failed = runs.filter(r => r.status === 'failed' || r.status === 'suspended').length;
  
  // New metrics
  const totalPRs = runs.filter(r => r.pull_request).length;
  const mergedPRs = runs.filter(r => r.pr_status === 'merged').length;
  const issuesClosed = runs.filter(r => r.issue_status === 'closed').length;

  // Calculate average resolution time for completed runs (in seconds)
  const completedRunsWithDuration = runs.filter(r => (r.status === 'completed' || r.status === 'finished') && r.duration);
  const avgDuration = completedRunsWithDuration.length > 0
    ? Math.round(completedRunsWithDuration.reduce((acc, r) => acc + r.duration, 0) / completedRunsWithDuration.length)
    : 0;

  // Calculate developer hours saved: estimate 2.5 hours per successful remediation
  const devHoursSaved = completed * 2.5;

  res.json({
    runs,
    autoMerge: db.autoMerge,
    autoMergeEnabledAt: db.autoMergeEnabledAt,
    metrics: {
      totalRuns,
      running,
      completed,
      failed,
      avgDuration,
      devHoursSaved,
      totalPRs,
      mergedPRs,
      issuesClosed
    }
  });
});

// Update settings (e.g. Automate Merge status)
app.post('/api/settings', async (req, res) => {
  const { autoMerge } = req.body;
  if (typeof autoMerge === 'boolean') {
    db.autoMerge = autoMerge;
    if (autoMerge) {
      db.autoMergeEnabledAt = new Date().toISOString();
    } else {
      db.autoMergeEnabledAt = null;
    }
    saveDB();

    return res.json({ success: true, autoMerge: db.autoMerge });
  }
  res.status(400).json({ error: "Invalid autoMerge value." });
});

// Delete a specific run (and close the Devin session if running)
app.delete('/api/runs/:id', (req, res) => {
  const { id } = req.params;
  const initialLength = db.runs.length;
  db.runs = db.runs.filter(r => r.session_id !== id);
  
  if (db.runs.length === initialLength) {
    return res.status(404).json({ error: "Run not found" });
  }

  saveDB();
  res.json({ success: true, message: "Run deleted successfully" });

  // Attempt to close/delete the Devin session on the Devin API side in the background
  fetch(`https://api.devin.ai/v1/sessions/${id}`, {
    method: 'DELETE',
    headers: {
      "Authorization": `Bearer ${DEVIN_API_KEY}`
    }
  }).then(async (response) => {
    if (response.ok) {
      console.log(`Successfully closed/deleted Devin session ${id} on Devin API.`);
    } else {
      const errText = await response.text();
      console.warn(`Devin API returned status ${response.status} when deleting session ${id}: ${errText}`);
    }
  }).catch((err) => {
    console.error(`Failed to delete Devin session ${id} via API:`, err);
  });
});

// Get detailed run info, fetching live messages directly from Devin API
app.get('/api/runs/:id', async (req, res) => {
  const { id } = req.params;
  const run = db.runs.find(r => r.session_id === id);
  if (!run) {
    return res.status(404).json({ error: "Run not found" });
  }

  try {
    const response = await fetch(`https://api.devin.ai/v1/sessions/${id}`, {
      headers: {
        "Authorization": `Bearer ${DEVIN_API_KEY}`
      }
    });

    if (response.status === 200) {
      const sessionData = await response.json();
      
      // Update stored record with latest messages and statuses
      run.messages = sessionData.messages || [];
      run.updated_at = new Date().toISOString();
      
      if (sessionData.pull_request && sessionData.pull_request.url) {
        run.pull_request = sessionData.pull_request.url;
      }

      if (sessionData.status === 'finished' || sessionData.status === 'completed' || sessionData.status_enum === 'completed' || run.pull_request) {
        run.status = 'completed';
      } else if (sessionData.status === 'suspended' || sessionData.status_enum === 'suspended' || sessionData.status_enum === 'failed') {
        run.status = 'failed';
      } else {
        run.status = 'running';
      }

      // Check GitHub comments for PR feedback if pull_request is active and GITHUB_TOKEN is set
      if (run.pull_request && !run.has_reviewer_comment && run.pr_status !== 'merged' && GITHUB_TOKEN) {
        try {
          const parsed = parsePullRequestUrl(run.pull_request);
          if (parsed) {
            const { prNumber, repoName, ownerName } = parsed;
            const commentsRes = await fetch(`https://api.github.com/repos/${ownerName}/${repoName}/issues/${prNumber}/comments`, {
              headers: {
                "Authorization": `token ${GITHUB_TOKEN}`,
                "Accept": "application/vnd.github.v3+json",
                "User-Agent": "Devin-Auto-Remediate-App"
              }
            });
            if (commentsRes.ok) {
              const comments = await commentsRes.json();
              if (comments.length > 0) {
                run.has_reviewer_comment = true;
              }
            }
          }
        } catch (commentErr) {
          console.error("Failed to check PR comments:", commentErr);
        }
      }

      // Calculate final duration if completed
      calculateRunDuration(run);

      // If auto-merge is enabled, and PR is available but not merged, merge it now
      if (shouldAutoMerge(run)) {
        await performAutoMerge(run);
      }

      saveDB();
    }
  } catch (err) {
    console.error(`Failed to fetch live details for run ${id}:`, err);
  }

  res.json({ run });
});

// Merge Pull Request and Close Associated GitHub Issue programmatically
app.post('/api/runs/:id/merge', async (req, res) => {
  const { id } = req.params;
  const run = db.runs.find(r => r.session_id === id);
  if (!run) {
    return res.status(404).json({ error: "Run not found" });
  }

  if (!run.pull_request) {
    return res.status(400).json({ error: "No Pull Request available for this run." });
  }

  if (!GITHUB_TOKEN) {
    return res.status(400).json({ error: "GITHUB_TOKEN environment variable is not set on the server. Please launch the server with GITHUB_TOKEN configured." });
  }

  try {
    const parsed = parsePullRequestUrl(run.pull_request);
    if (!parsed) {
      return res.status(400).json({ error: "Invalid Pull Request URL structure." });
    }
    const { prNumber, repoName, ownerName } = parsed;

    console.log(`Attempting to merge PR #${prNumber} for ${ownerName}/${repoName}...`);

    // 1. Merge the Pull Request
    const mergeResponse = await fetch(`https://api.github.com/repos/${ownerName}/${repoName}/pulls/${prNumber}/merge`, {
      method: "PUT",
      headers: {
        "Authorization": `token ${GITHUB_TOKEN}`,
        "Accept": "application/vnd.github.v3+json",
        "Content-Type": "application/json",
        "User-Agent": "Devin-Auto-Remediate-App"
      },
      body: JSON.stringify({
        commit_title: `Auto-merge: Devin fix for Issue #${run.issue_number || ''}`,
        commit_message: `Merged automatically via Devin Auto-Remediate Dashboard.`
      })
    });

    if (!mergeResponse.ok) {
      const errText = await mergeResponse.text();
      throw new Error(`GitHub Merge Error (Status ${mergeResponse.status}): ${errText}`);
    }

    console.log(`PR #${prNumber} merged successfully!`);
    run.pr_status = 'merged';

    // 2. Close the associated issue
    if (run.issue_number) {
      console.log(`Attempting to close associated Issue #${run.issue_number}...`);
      const closeIssueResponse = await fetch(`https://api.github.com/repos/${ownerName}/${repoName}/issues/${run.issue_number}`, {
        method: "PATCH",
        headers: {
          "Authorization": `token ${GITHUB_TOKEN}`,
          "Accept": "application/vnd.github.v3+json",
          "Content-Type": "application/json",
          "User-Agent": "Devin-Auto-Remediate-App"
        },
        body: JSON.stringify({
          state: "closed",
          state_reason: "completed"
        })
      });

      if (closeIssueResponse.ok) {
        console.log(`Issue #${run.issue_number} closed successfully!`);
        run.issue_status = 'closed';
      } else {
        const errText = await closeIssueResponse.text();
        console.error(`Failed to close issue #${run.issue_number}: status ${closeIssueResponse.status}, response: ${errText}`);
      }
    }

    saveDB();
    res.json({ success: true, pr_status: run.pr_status, issue_status: run.issue_status });
  } catch (error) {
    console.error("Failed to execute merge and close operations:", error);
    res.status(500).json({ error: error.message });
  }
});



// Pause a running session (Dashboard state)
app.post('/api/runs/:id/pause', (req, res) => {
  const { id } = req.params;
  const run = db.runs.find(r => r.session_id === id);
  if (!run) {
    return res.status(404).json({ error: "Run not found" });
  }
  if (run.status !== 'running') {
    return res.status(400).json({ error: "Only running sessions can be paused." });
  }
  run.status = 'paused';
  saveDB();
  res.json({ success: true, run });
});

// Resume a paused session (Dashboard state)
app.post('/api/runs/:id/resume', (req, res) => {
  const { id } = req.params;
  const run = db.runs.find(r => r.session_id === id);
  if (!run) {
    return res.status(404).json({ error: "Run not found" });
  }
  if (run.status !== 'paused') {
    return res.status(400).json({ error: "Only paused sessions can be resumed." });
  }
  run.status = 'running';
  saveDB();
  res.json({ success: true, run });
});

// Trigger a new Devin session
app.post('/api/trigger', async (req, res) => {
  const { type, issueTitle, issueDescription } = req.body;
  if (!type) {
    return res.status(400).json({ error: "Missing trigger type." });
  }

  let prompt = "";
  let runTitle = "";

  if (type === 'dependabot') {
    runTitle = issueTitle || "Dependabot: Upgrade Flask vulnerability in superset_fork";
    prompt = `Please clone my fork of the Apache Superset repository: https://github.com/${TARGET_REPO}
You need to inspect the python dependencies (specifically flask). Upgrade flask to a secure and compatible version (for example, latest in 2.2.x series or 2.3.x series, making sure it aligns with other constraints).
${issueDescription ? `Additional instructions: ${issueDescription}\n` : ''}Verify that package installation succeeds, make sure the project builds or runs its tests.
Once verified, commit the changes to a new branch, push it to my fork, and open a Pull Request on GitHub back to the repository https://github.com/${TARGET_REPO}.`;
  } else if (type === 'lint') {
    runTitle = issueTitle || "Code Quality: Fix Python lint and formatting issues";
    prompt = `Please clone my fork of the Apache Superset repository: https://github.com/${TARGET_REPO}
Identify and resolve python formatting, style or lint violations (e.g. using lint commands, flake8 or checking file syntax).
${issueDescription ? `Additional instructions: ${issueDescription}\n` : ''}Focus on fixing 2-3 minor files to show a clean lint build.
Run python checks to verify correctness, commit the fixes to a new branch, push it to my fork, and create a Pull Request on GitHub back to the repository https://github.com/${TARGET_REPO}.`;
  } else {
    runTitle = issueTitle || "Custom task for superset_fork";
    prompt = `Clone my fork of the Apache Superset repository: https://github.com/${TARGET_REPO}
Task: ${issueDescription || issueTitle || "Conduct a scan and check code quality."}
Commit changes and open a Pull Request back to the repository.`;
  }

  console.log(`Triggering Devin run: "${runTitle}"`);

  try {
    const response = await fetch("https://api.devin.ai/v1/sessions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${DEVIN_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: prompt,
        title: runTitle
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Devin API Error (Status ${response.status}): ${errText}`);
    }

    const data = await response.json();
    console.log("Devin Session Created:", data);

    const newRun = {
      session_id: data.session_id,
      title: runTitle,
      status: "running",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      devin_url: data.url || `https://devin.ai/sessions/${data.session_id}`,
      pull_request: null,
      pr_status: null,
      trigger_type: type,
      target_repo: TARGET_REPO,
      duration: 0,
      messages: [
        {
          type: "initial_user_message",
          message: prompt,
          timestamp: new Date().toISOString(),
          username: "Dashboard Trigger"
        }
      ]
    };

    db.runs.unshift(newRun);
    saveDB();

    res.json({ success: true, run: newRun });
  } catch (error) {
    console.error("Failed to trigger Devin:", error);
    res.status(500).json({ error: error.message });
  }
});

// GitHub Webhook Endpoint: triggers Devin automatically on new issues & listens to comments
app.post('/api/webhook/github', async (req, res) => {
  const githubEvent = req.headers['x-github-event'];
  console.log(`Received GitHub Webhook event: ${githubEvent}`);

  if (githubEvent === 'issue_comment' || githubEvent === 'pull_request_review' || githubEvent === 'pull_request_review_comment') {
    const { issue, pull_request } = req.body;
    const item = issue || pull_request;
    if (item && item.number) {
      const run = db.runs.find(r => r.issue_number === item.number);
      if (run) {
        run.has_reviewer_comment = true;
        saveDB();
        console.log(`[Webhook] Set has_reviewer_comment=true for run ${run.session_id} on issue #${item.number}`);
        return res.json({ success: true, message: "Comment registered" });
      }
    }
  }

  if (githubEvent === 'issues') {
    const { action, issue, repository } = req.body;
    
    // We are only interested in new issues being created (action: "opened")
    if (action === 'opened') {
      const issueTitle = issue.title;
      const issueBody = issue.body || '';
      const repoFullName = repository.full_name;

      console.log(`New issue opened: "${issueTitle}" in repository ${repoFullName}`);

      // Craft the prompt for Devin to resolve this specific issue
      const runTitle = `GitHub Issue #${issue.number}: ${issueTitle}`;
      const prompt = `Please clone the repository: https://github.com/${repoFullName}
A new issue has been reported:
Title: ${issueTitle}
Description:
${issueBody}

Your task is to identify the source of this issue in the codebase, write a fix, verify that the fix works (by running package installation and/or tests if available), commit the change to a new branch, push it, and create a Pull Request on GitHub back to the repository https://github.com/${repoFullName}.`;

      console.log(`Triggering Devin run for issue #${issue.number}...`);

      try {
        const response = await fetch("https://api.devin.ai/v1/sessions", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${DEVIN_API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            prompt: prompt,
            title: runTitle
          })
        });

        if (!response.ok) {
          const errText = await response.text();
          throw new Error(`Devin API Error (Status ${response.status}): ${errText}`);
        }

        const data = await response.json();
        console.log("Devin Session Created for GitHub Issue:", data);

        const newRun = {
          session_id: data.session_id,
          title: runTitle,
          status: "running",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          devin_url: data.url || `https://devin.ai/sessions/${data.session_id}`,
          pull_request: null,
          pr_status: null,
          issue_status: "open",
          issue_number: issue.number,
          trigger_type: "github_issue",
          target_repo: repoFullName,
          duration: 0,
          messages: [
            {
              type: "initial_user_message",
              message: prompt,
              timestamp: new Date().toISOString(),
              username: issue.user ? issue.user.login : "webhook"
            }
          ]
        };

        db.runs.unshift(newRun);
        saveDB();

        return res.json({ success: true, message: "Devin session triggered", session_id: data.session_id });
      } catch (error) {
        console.error("Failed to trigger Devin for GitHub issue:", error);
        return res.status(500).json({ error: error.message });
      }
    }
  }

  // Acknowledge receipt of other actions/events
  res.json({ message: "Webhook received" });
});

// Periodic background polling for active sessions
async function pollActiveSessions() {
  // If auto-merge is enabled, scan and merge any pending unmerged PRs (even if status is not running)
  if (db.autoMerge) {
    const pendingRuns = db.runs.filter(r => shouldAutoMerge(r));
    if (pendingRuns.length > 0) {
      console.log(`[Auto-Merge Poll] Found ${pendingRuns.length} pending PRs. Checking auto-merge...`);
      for (let run of pendingRuns) {
        await performAutoMerge(run);
      }
    }
  }

  const activeRuns = db.runs.filter(r => r.status === 'running');
  if (activeRuns.length === 0) {
    saveDB();
    return;
  }

  console.log(`Polling status for ${activeRuns.length} active Devin sessions...`);

  for (let run of activeRuns) {
    try {
      const response = await fetch(`https://api.devin.ai/v1/sessions/${run.session_id}`, {
        headers: {
          "Authorization": `Bearer ${DEVIN_API_KEY}`
        }
      });

      if (response.status === 200) {
        const sessionData = await response.json();
        
        // Update fields
        run.updated_at = new Date().toISOString();
        
        // Determine status: Devin API status enum can be running, blocked, finished, suspended
        if (sessionData.pull_request && sessionData.pull_request.url) {
          run.pull_request = sessionData.pull_request.url;
        }

        if (sessionData.status === 'finished' || sessionData.status === 'completed' || sessionData.status_enum === 'completed' || run.pull_request) {
          run.status = 'completed';
        } else if (sessionData.status === 'suspended' || sessionData.status_enum === 'suspended' || sessionData.status_enum === 'failed') {
          run.status = 'failed';
        } else {
          run.status = 'running';
        }

        // Check comments via GitHub API during polling if GITHUB_TOKEN is active
        if (run.pull_request && !run.has_reviewer_comment && run.pr_status !== 'merged' && GITHUB_TOKEN) {
          try {
            const parsed = parsePullRequestUrl(run.pull_request);
            if (parsed) {
              const { prNumber, repoName, ownerName } = parsed;
              const commentsRes = await fetch(`https://api.github.com/repos/${ownerName}/${repoName}/issues/${prNumber}/comments`, {
                headers: {
                  "Authorization": `token ${GITHUB_TOKEN}`,
                  "Accept": "application/vnd.github.v3+json",
                  "User-Agent": "Devin-Auto-Remediate-App"
                }
              });
              if (commentsRes.ok) {
                const comments = await commentsRes.json();
                if (comments.length > 0) {
                  run.has_reviewer_comment = true;
                }
              }
            }
          } catch (commentErr) {
            console.error("Failed to check comments during poll:", commentErr);
          }
        }

        // Store messages history
        run.messages = sessionData.messages || [];

        // If status is completed or failed, calculate final duration in seconds
        calculateRunDuration(run);

        console.log(`Run ${run.session_id} updated: Status = ${run.status}, PR = ${run.pull_request}`);
        
        // Auto-merge PR if one is available, not merged yet, and autoMerge is enabled
        if (shouldAutoMerge(run)) {
          await performAutoMerge(run);
        }
      } else {
        console.error(`Error polling run ${run.session_id}: status ${response.status}`);
      }
    } catch (err) {
      console.error(`Network error polling run ${run.session_id}:`, err);
    }
  }

  saveDB();
}

// Helper function to parse pull request URL parts (prNumber, repoName, ownerName)
function parsePullRequestUrl(prUrl) {
  if (!prUrl) return null;
  const parts = prUrl.split('/');
  return {
    prNumber: parts[parts.length - 1],
    repoName: parts[parts.length - 3],
    ownerName: parts[parts.length - 4]
  };
}

// Helper function to calculate and set run duration
function calculateRunDuration(run) {
  if (run.status !== 'running' && !run.duration) {
    const start = new Date(run.created_at).getTime();
    const end = new Date(run.updated_at).getTime();
    run.duration = Math.round((end - start) / 1000);
  }
}

// Helper function to verify if a run is eligible for auto-merging
function shouldAutoMerge(run) {
  return (
    run.pull_request &&
    run.pr_status !== 'merged' &&
    db.autoMerge &&
    db.autoMergeEnabledAt &&
    new Date(run.created_at) >= new Date(db.autoMergeEnabledAt)
  );
}

// Helper function to auto-merge PR and close associated issue autonomously
async function performAutoMerge(run) {
  if (!run.pull_request || run.pr_status === 'merged' || !GITHUB_TOKEN) return;
  
  try {
    const parsed = parsePullRequestUrl(run.pull_request);
    if (!parsed) return;
    const { prNumber, repoName, ownerName } = parsed;

    console.log(`[Auto-CI] Automatically merging PR #${prNumber} for ${ownerName}/${repoName}...`);

    // 1. Merge the Pull Request
    const mergeResponse = await fetch(`https://api.github.com/repos/${ownerName}/${repoName}/pulls/${prNumber}/merge`, {
      method: "PUT",
      headers: {
        "Authorization": `token ${GITHUB_TOKEN}`,
        "Accept": "application/vnd.github.v3+json",
        "Content-Type": "application/json",
        "User-Agent": "Devin-Auto-Remediate-App"
      },
      body: JSON.stringify({
        commit_title: `Auto-merge: Devin fix for Issue #${run.issue_number || ''}`,
        commit_message: `Merged automatically via Devin Auto-Remediate Dashboard CI/CD.`
      })
    });

    if (mergeResponse.ok) {
      console.log(`[Auto-CI] PR #${prNumber} merged successfully!`);
      run.pr_status = 'merged';

      // 2. Close the associated issue
      if (run.issue_number) {
        console.log(`[Auto-CI] Automatically closing associated Issue #${run.issue_number}...`);
        const closeIssueResponse = await fetch(`https://api.github.com/repos/${ownerName}/${repoName}/issues/${run.issue_number}`, {
          method: "PATCH",
          headers: {
            "Authorization": `token ${GITHUB_TOKEN}`,
            "Accept": "application/vnd.github.v3+json",
            "Content-Type": "application/json",
            "User-Agent": "Devin-Auto-Remediate-App"
          },
          body: JSON.stringify({
            state: "closed",
            state_reason: "completed"
          })
        });

        if (closeIssueResponse.ok) {
          console.log(`[Auto-CI] Issue #${run.issue_number} closed successfully!`);
          run.issue_status = 'closed';
        } else {
          const errText = await closeIssueResponse.text();
          console.error(`[Auto-CI] Failed to close issue #${run.issue_number}: status ${closeIssueResponse.status}, response: ${errText}`);
        }
      }
      saveDB();
    } else {
      const errText = await mergeResponse.text();
      console.error(`[Auto-CI] Failed to merge PR #${prNumber}: status ${mergeResponse.status}`, errText);
    }
  } catch (err) {
    console.error("[Auto-CI] Error during auto-merge operations:", err);
  }
}

// Poll every 15 seconds
setInterval(pollActiveSessions, 15000);

// Send message endpoint: posts a custom instruction to Devin
app.post('/api/runs/:id/message', async (req, res) => {
  const { id } = req.params;
  const { message } = req.body;
  if (!message) {
    return res.status(400).json({ error: "Missing message body" });
  }

  console.log(`Sending user instruction to Devin run ${id}: "${message}"`);

  try {
    const response = await fetch(`https://api.devin.ai/v1/sessions/${id}/message`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${DEVIN_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ message })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Failed to send message: ${errText}`);
    }

    // Force update messages array immediately in the DB
    const detailResponse = await fetch(`https://api.devin.ai/v1/sessions/${id}`, {
      headers: {
        "Authorization": `Bearer ${DEVIN_API_KEY}`
      }
    });

    if (detailResponse.status === 200) {
      const sessionData = await detailResponse.json();
      const run = db.runs.find(r => r.session_id === id);
      if (run) {
        run.messages = sessionData.messages || [];
        run.updated_at = new Date().toISOString();
        saveDB();
      }
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Failed to send message to Devin:", error);
    res.status(500).json({ error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`Automation server running on port ${PORT}`);
});
