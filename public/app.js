document.addEventListener('DOMContentLoaded', () => {
  const btnRefresh = document.getElementById('btn-refresh-logs');
  const tableBody = document.getElementById('runs-table-body');

  // Deletion Modal elements
  const deleteModal = document.getElementById('delete-modal');
  const btnCancelDelete = document.getElementById('btn-cancel-delete');
  const btnConfirmDelete = document.getElementById('btn-confirm-delete');

  // Interactive Log Modal elements
  const logModal = document.getElementById('log-modal');
  const logModalTimeline = document.getElementById('log-modal-timeline');
  const logModalInput = document.getElementById('log-modal-input');
  const btnLogModalSend = document.getElementById('btn-log-modal-send');
  const btnCloseLogModal = document.getElementById('btn-close-log-modal');
  const logModalTitle = document.getElementById('log-modal-title');
  const logModalRepo = document.getElementById('log-modal-repo');
  const logModalPrAction = document.getElementById('log-modal-pr-action');

  // Merge Confirmation Modal elements
  const mergeConfirmModal = document.getElementById('merge-confirm-modal');
  const btnCancelMergeConfirm = document.getElementById('btn-cancel-merge-confirm');
  const btnSubmitMergeConfirm = document.getElementById('btn-submit-merge-confirm');
  let activeMergeSessionId = null;

  let activeDeleteSessionId = null;
  let activeDeleteRow = null;
  let activeLogSessionId = null; // Track which log modal is active
  let cachedRuns = [];
  let autoMergeInitialized = false;
  const notifiedSessions = new Set();
  let currentPage = 1;
  const runsPerPage = 4;

  // Metrics elements
  const metricTotal = document.getElementById('metric-total');
  const metricRunning = document.getElementById('metric-running');
  const metricPRs = document.getElementById('metric-prs');
  const metricMerged = document.getElementById('metric-merged');
  const metricAvgTime = document.getElementById('metric-avg-time');
  const metricHoursSaved = document.getElementById('metric-hours-saved');

  // Fetch runs list and update general dashboard
  async function fetchAndUpdateDashboard() {
    try {
      const response = await fetch(`/api/runs?_=${Date.now()}`);
      if (!response.ok) throw new Error('Failed to fetch runs');
      const data = await response.json();
      
      cachedRuns = data.runs;
      updateMetrics(data.metrics);
      renderTable(data.runs);

      // Handle autoMerge toggle initialization
      if (!autoMergeInitialized) {
        const toggle = document.getElementById('toggle-auto-merge');
        if (toggle) {
          toggle.checked = !!data.autoMerge;
          autoMergeInitialized = true;
        }
      }

      // Check for newly raised PRs to show popup notifications (for runs not eligible for auto-merge)
      data.runs.forEach(run => {
        if (run.pull_request && run.pr_status !== 'merged') {
          const willAutoMerge = data.autoMerge && data.autoMergeEnabledAt && new Date(run.created_at) >= new Date(data.autoMergeEnabledAt);
          if (!willAutoMerge) {
            if (!notifiedSessions.has(run.session_id)) {
              showPRNotification(run);
              notifiedSessions.add(run.session_id);
            }
          }
        }
      });

      // If the log modal is currently open, query its live messages directly from the server
      if (activeLogSessionId) {
        await fetchLiveRunDetails(activeLogSessionId);
      }
    } catch (error) {
      console.error('Error fetching runs:', error);
    }
  }

  // Fetch detailed run info (live messages) on-demand
  async function fetchLiveRunDetails(sessionId) {
    try {
      const response = await fetch(`/api/runs/${sessionId}?_=${Date.now()}`);
      if (!response.ok) throw new Error('Failed to fetch run details');
      const data = await response.json();
      
      // Update our cached run
      const runIndex = cachedRuns.findIndex(r => r.session_id === sessionId);
      if (runIndex !== -1) {
        cachedRuns[runIndex] = data.run;
      }

      // Check if this modal is still the active one before rendering
      if (activeLogSessionId === sessionId) {
        const wasAtBottom = logModalTimeline.scrollHeight - logModalTimeline.scrollTop <= logModalTimeline.clientHeight + 60;
        
        logModalTimeline.innerHTML = renderMessages(data.run.messages);
        updatePrActionButton(data.run);
        
        // Auto-scroll if already at the bottom
        if (wasAtBottom) {
          logModalTimeline.scrollTop = logModalTimeline.scrollHeight;
        }
      }
    } catch (error) {
      console.error('Error fetching live run details:', error);
    }
  }

  // Update metrics section
  function updateMetrics(metrics) {
    metricTotal.textContent = metrics.totalRuns || 0;
    metricRunning.textContent = metrics.running || 0;
    metricPRs.textContent = metrics.totalPRs || 0;
    metricMerged.textContent = metrics.mergedPRs || 0;

    // Format and set average resolution time
    const avgDuration = metrics.avgDuration || 0;
    let timeStr = '0s';
    if (avgDuration > 0) {
      if (avgDuration < 60) {
        timeStr = `${avgDuration}s`;
      } else {
        const mins = Math.floor(avgDuration / 60);
        const secs = avgDuration % 60;
        timeStr = secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
      }
    }
    if (metricAvgTime) {
      metricAvgTime.textContent = timeStr;
    }

    // Set developer hours saved
    if (metricHoursSaved) {
      metricHoursSaved.textContent = `${metrics.devHoursSaved || 0}h`;
    }

    // Calculate and render circular progress success rate
    const completed = metrics.completed || 0;
    const failed = metrics.failed || 0;
    const totalFinished = completed + failed;
    const rate = totalFinished > 0 ? Math.round((completed / totalFinished) * 100) : 0;

    const rateText = document.getElementById('success-rate-text');
    if (rateText) {
      rateText.textContent = `${rate}%`;
    }

    const circle = document.getElementById('success-rate-ring');
    if (circle) {
      const radius = 22;
      const circumference = 2 * Math.PI * radius; // 138.23
      const offset = circumference - (rate / 100) * circumference;
      circle.style.strokeDashoffset = offset;
    }
  }



  // Helper to render merge action inside the log modal
  function updatePrActionButton(run) {
    if (!run.pull_request) {
      logModalPrAction.innerHTML = '';
      return;
    }

    if (run.pr_status === 'merged') {
      logModalPrAction.innerHTML = `<span class="badge badge-completed"><span class="badge-dot"></span>PR Merged & Issue Closed</span>`;
    } else {
      logModalPrAction.innerHTML = `<button class="btn btn-primary btn-merge" data-id="${run.session_id}">Merge PR & Close Issue</button>`;
    }
  }

  // Helper to render message lists inside the expanded card
  function renderMessages(messages) {
    if (!messages || messages.length === 0) {
      return `<p class="no-messages">Devin is spinning up... Capturing run log stream.</p>`;
    }
    return messages.map(msg => {
      const isUser = msg.type === 'initial_user_message' || msg.username;
      const typeLabel = isUser ? 'User' : 'Devin';
      const typeClass = isUser ? 'user-msg' : 'devin-msg';
      const formattedTime = msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString() : '';
      
      return `
        <div class="timeline-message ${typeClass}">
          <div class="message-meta">
            <span class="message-sender">${typeLabel}</span>
            <span class="message-time">${formattedTime}</span>
          </div>
          <div class="message-body">${msg.message}</div>
        </div>
      `;
    }).join('');
  }

  // Render runs table
  function renderTable(runs) {
    if (!runs || runs.length === 0) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="7" class="table-empty">No active or historical runs found. Create a new issue in your GitHub repository to trigger Devin automatically!</td>
        </tr>
      `;
      updatePaginationControls(0);
      return;
    }

    const totalPages = Math.ceil(runs.length / runsPerPage) || 1;
    if (currentPage > totalPages) {
      currentPage = totalPages;
    }

    const startIndex = (currentPage - 1) * runsPerPage;
    const endIndex = startIndex + runsPerPage;
    const paginatedRuns = runs.slice(startIndex, endIndex);

    updatePaginationControls(runs.length);

    tableBody.innerHTML = paginatedRuns.map(run => {
      let statusBadge = '';
      let progress = 0;

      if (run.status === 'completed') {
        progress = 100;
        statusBadge = `<span class="badge badge-completed"><span class="badge-dot"></span>Success</span>`;
      } else if (run.status === 'failed') {
        progress = 100;
        statusBadge = `<span class="badge badge-failed"><span class="badge-dot"></span>Failed</span>`;
      } else if (run.status === 'paused') {
        progress = 15;
        if (run.pull_request) {
          progress = 90;
        } else if (run.messages && run.messages.length > 0) {
          const len = run.messages.length;
          if (len === 1) progress = 40;
          else if (len === 2) progress = 70;
          else progress = 85;
        }
        statusBadge = `<span class="badge badge-paused"><span class="badge-dot"></span>Paused</span>`;
      } else {
        // running status progress estimation
        progress = 15;
        if (run.pull_request) {
          progress = 90;
        } else if (run.messages && run.messages.length > 0) {
          const len = run.messages.length;
          if (len === 1) progress = 40;
          else if (len === 2) progress = 70;
          else progress = 85;
        }
        statusBadge = `<span class="badge badge-running"><span class="badge-dot"></span>Running</span>`;
      }

      // Micro circular progress calculation (radius = 7)
      const radius = 7;
      const circumference = 2 * Math.PI * radius; // 43.98
      const offset = circumference - (progress / 100) * circumference;
      const barColor = run.status === 'completed' 
        ? 'var(--color-success)' 
        : run.status === 'failed' 
          ? 'var(--color-danger)' 
          : 'var(--color-warning)';

      const progressRing = `
        <div class="row-progress" title="Estimated progress: ${progress}%">
          <svg width="20" height="20">
            <circle class="row-progress-bg" stroke="rgba(0, 0, 0, 0.05)" stroke-width="2" fill="transparent" r="${radius}" cx="10" cy="10"/>
            <circle class="row-progress-bar" stroke="${barColor}" stroke-width="2" fill="transparent" r="${radius}" cx="10" cy="10" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"/>
          </svg>
          <span class="row-progress-text">${progress}%</span>
        </div>
      `;

      const formattedDate = new Date(run.created_at).toLocaleString();
      let prCell = `<span class="text-muted">None yet</span>`;
      if (run.pull_request) {
        if (run.pr_status === 'merged') {
          prCell = `<a href="${run.pull_request}" target="_blank" class="link-action" style="color: var(--color-success);">💜 PR Merged</a>`;
        } else {
          prCell = `
            <a href="${run.pull_request}" target="_blank" class="link-action">🐙 View PR &rarr;</a>
            <button class="btn-inline-merge" data-id="${run.session_id}">Merge</button>
          `;
        }
      }

      const sourceBadge = run.trigger_type === 'github_issue' 
        ? '🐙 GitHub Webhook' 
        : '⚙️ External Event';

      let pauseResumeBtn = '';
      if (run.status === 'running') {
        pauseResumeBtn = `<button class="btn-pause" data-id="${run.session_id}" title="Pause polling this session">⏸️</button>`;
      } else if (run.status === 'paused') {
        pauseResumeBtn = `<button class="btn-resume" data-id="${run.session_id}" title="Resume polling this session">▶️</button>`;
      }

      return `
        <tr id="row-${run.session_id}" class="run-row" data-id="${run.session_id}">
          <td>
            <div class="text-bold">${run.title}</div>
            <div class="text-small">${run.target_repo}</div>
          </td>
          <td>
            <span class="text-bold">${sourceBadge}</span>
          </td>
          <td>
            <div class="status-flex">
              ${statusBadge}
              ${progressRing}
            </div>
          </td>
          <td class="text-small">${formattedDate}</td>
          <td>
            <a href="${run.devin_url}" target="_blank" class="link-action">💻 Open Workspace &rarr;</a>
          </td>
          <td>${prCell}</td>
          <td>
            <div style="display: flex; gap: 4px; align-items: center;">
              ${pauseResumeBtn}
              <button class="btn-delete" data-id="${run.session_id}" title="Delete this run record">🗑️</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  // Update runs table pagination controls
  function updatePaginationControls(totalRuns) {
    const btnPrev = document.getElementById('btn-prev-page');
    const btnNext = document.getElementById('btn-next-page');
    const paginationInfo = document.getElementById('pagination-info');

    if (!btnPrev || !btnNext || !paginationInfo) return;

    const totalPages = Math.ceil(totalRuns / runsPerPage) || 1;

    paginationInfo.textContent = `Page ${currentPage} of ${totalPages}`;
    btnPrev.disabled = currentPage === 1;
    btnNext.disabled = currentPage === totalPages;
  }

  // Pagination navigation listeners
  const btnPrevPage = document.getElementById('btn-prev-page');
  const btnNextPage = document.getElementById('btn-next-page');

  if (btnPrevPage) {
    btnPrevPage.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        renderTable(cachedRuns);
      }
    });
  }

  if (btnNextPage) {
    btnNextPage.addEventListener('click', () => {
      const totalPages = Math.ceil(cachedRuns.length / runsPerPage);
      if (currentPage < totalPages) {
        currentPage++;
        renderTable(cachedRuns);
      }
    });
  }

  // Open Log Modal on Row Click
  tableBody.addEventListener('click', async (e) => {
    // Block modal if clicking actions
    if (e.target.closest('a') || e.target.closest('.btn-delete') || e.target.closest('.btn-inline-merge') || e.target.closest('.btn-pause') || e.target.closest('.btn-resume')) {
      return;
    }
    
    const runRow = e.target.closest('.run-row');
    if (!runRow) return;
    
    const sessionId = runRow.getAttribute('data-id');
    const run = cachedRuns.find(r => r.session_id === sessionId);
    
    if (run) {
      activeLogSessionId = sessionId;
      logModalTitle.textContent = run.title;
      logModalRepo.textContent = `Repository: ${run.target_repo}`;
      
      // Load cached messages first
      logModalTimeline.innerHTML = renderMessages(run.messages);
      updatePrActionButton(run);
      
      // Open modal
      logModal.classList.add('active');
      logModalTimeline.scrollTop = logModalTimeline.scrollHeight;

      // Immediately fetch live messages from the API
      await fetchLiveRunDetails(sessionId);
    }
  });

  // Close Log Modal
  btnCloseLogModal.addEventListener('click', () => {
    logModal.classList.remove('active');
    activeLogSessionId = null;
  });

  // Close log modal on clicking overlay background
  logModal.addEventListener('click', (e) => {
    if (e.target === logModal) {
      logModal.classList.remove('active');
      activeLogSessionId = null;
    }
  });

  // Merge PR Event Action listener
  logModalPrAction.addEventListener('click', async (e) => {
    const mergeBtn = e.target.closest('.btn-merge');
    if (!mergeBtn) return;

    const sessionId = mergeBtn.getAttribute('data-id');
    if (!sessionId) return;

    if (confirm("Are you sure you want to merge this Pull Request on GitHub and close the associated issue?")) {
      mergeBtn.disabled = true;
      mergeBtn.innerText = 'Merging...';

      try {
        const response = await fetch(`/api/runs/${sessionId}/merge`, {
          method: 'POST'
        });

        if (!response.ok) {
          const err = await response.json();
          throw new Error(err.error || 'Failed to merge PR');
        }

        showStatusToast('Pull Request merged and associated GitHub issue closed successfully!', true);
        
        // Refresh details & dashboard
        fetchAndUpdateDashboard();
      } catch (err) {
        console.error(err);
        alert(`Error merging PR: ${err.message}`);
      } finally {
        mergeBtn.disabled = false;
        mergeBtn.innerText = 'Merge PR & Close Issue';
      }
    }
  });

  // Send message from Log Modal
  async function sendMessageToDevin() {
    if (!activeLogSessionId) return;
    const text = logModalInput.value.trim();
    if (!text) return;
    
    btnLogModalSend.disabled = true;
    btnLogModalSend.innerText = 'Sending...';
    
    try {
      const response = await fetch(`/api/runs/${activeLogSessionId}/message`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ message: text })
      });
      
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || 'Failed to send message');
      }
      
      logModalInput.value = '';
      
      // Fetch live details immediately to show the user's message
      await fetchLiveRunDetails(activeLogSessionId);
    } catch (err) {
      console.error(err);
      alert(`Error sending message: ${err.message}`);
    } finally {
      btnLogModalSend.disabled = false;
      btnLogModalSend.innerText = 'Send';
    }
  }

  btnLogModalSend.addEventListener('click', sendMessageToDevin);

  // Send message on Enter keypress
  logModalInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      sendMessageToDevin();
    }
  });

  // Trigger Deletion Modal Open
  tableBody.addEventListener('click', (e) => {
    const deleteBtn = e.target.closest('.btn-delete');
    if (!deleteBtn) return;
    
    activeDeleteSessionId = deleteBtn.getAttribute('data-id');
    activeDeleteRow = deleteBtn.closest('tr');
    
    if (activeDeleteSessionId && activeDeleteRow) {
      deleteModal.classList.add('active');
    }
  });

  // Cancel Deletion Modal Close
  btnCancelDelete.addEventListener('click', () => {
    deleteModal.classList.remove('active');
    activeDeleteSessionId = null;
    activeDeleteRow = null;
  });

  // Confirm Deletion Modal Delete Execution
  btnConfirmDelete.addEventListener('click', async () => {
    if (!activeDeleteSessionId || !activeDeleteRow) return;
    
    deleteModal.classList.remove('active');
    activeDeleteRow.classList.add('row-deleting');
    
    const sessionId = activeDeleteSessionId;
    if (activeLogSessionId === sessionId) {
      logModal.classList.remove('active');
      activeLogSessionId = null;
    }
    
    setTimeout(async () => {
      try {
        const response = await fetch(`/api/runs/${sessionId}`, {
          method: 'DELETE'
        });
        
        if (!response.ok) {
          let errMsg = 'Failed to delete run';
          try {
            const err = await response.json();
            errMsg = err.error || errMsg;
          } catch (e) {
            errMsg = `Server returned status ${response.status}`;
          }
          throw new Error(errMsg);
        }
        
        fetchAndUpdateDashboard();
      } catch (err) {
        console.error(err);
        alert(`Error deleting run: ${err.message}`);
        fetchAndUpdateDashboard();
      } finally {
        activeDeleteSessionId = null;
        activeDeleteRow = null;
      }
    }, 400);
  });

  // Close deletion modal when clicking outside
  deleteModal.addEventListener('click', (e) => {
    if (e.target === deleteModal) {
      deleteModal.classList.remove('active');
      activeDeleteSessionId = null;
      activeDeleteRow = null;
    }
  });

  btnRefresh.addEventListener('click', fetchAndUpdateDashboard);

  // Shared function to execute merge operations
  function executeMerge(sessionId) {
    activeMergeSessionId = sessionId;
    if (mergeConfirmModal) {
      mergeConfirmModal.classList.add('active');
    }
  }

  if (btnCancelMergeConfirm) {
    btnCancelMergeConfirm.addEventListener('click', () => {
      if (mergeConfirmModal) mergeConfirmModal.classList.remove('active');
      activeMergeSessionId = null;
    });
  }

  if (mergeConfirmModal) {
    mergeConfirmModal.addEventListener('click', (e) => {
      if (e.target === mergeConfirmModal) {
        mergeConfirmModal.classList.remove('active');
        activeMergeSessionId = null;
      }
    });
  }

  if (btnSubmitMergeConfirm) {
    btnSubmitMergeConfirm.addEventListener('click', async () => {
      if (!activeMergeSessionId) return;
      const sessionId = activeMergeSessionId;
      if (mergeConfirmModal) mergeConfirmModal.classList.remove('active');
      activeMergeSessionId = null;

      try {
        const response = await fetch(`/api/runs/${sessionId}/merge`, {
          method: 'POST'
        });

        if (!response.ok) {
          const err = await response.json();
          throw new Error(err.error || 'Failed to merge PR');
        }

        showStatusToast('Pull Request merged and associated GitHub issue closed successfully!', true);
        fetchAndUpdateDashboard();
      } catch (err) {
        console.error(err);
        alert(`Error merging PR: ${err.message}`);
      }
    });
  }

  // Toast / Popup notification helpers
  const prNotification = document.getElementById('pr-notification');
  const toastBackdrop = document.getElementById('toast-backdrop');
  const toastTitle = document.getElementById('toast-title');
  const toastMessage = document.getElementById('toast-message');
  const toastBtnView = document.getElementById('toast-btn-view');
  const toastBtnMerge = document.getElementById('toast-btn-merge');
  const btnCloseToast = document.getElementById('btn-close-toast');

  function showPRNotification(run) {
    if (!prNotification) return;
    toastTitle.textContent = `Issue Fixed!`;
    toastMessage.textContent = `Devin fixed: "${run.title}". Pull Request is ready for merge.`;
    toastBtnView.href = run.pull_request;
    toastBtnMerge.setAttribute('data-id', run.session_id);
    prNotification.classList.add('active');
    if (toastBackdrop) toastBackdrop.classList.add('active');
  }

  if (btnCloseToast) {
    btnCloseToast.addEventListener('click', () => {
      prNotification.classList.remove('active');
      if (toastBackdrop) toastBackdrop.classList.remove('active');
    });
  }

  const toastBtnCancelPr = document.getElementById('toast-btn-cancel-pr');
  if (toastBtnCancelPr) {
    toastBtnCancelPr.addEventListener('click', () => {
      prNotification.classList.remove('active');
      if (toastBackdrop) toastBackdrop.classList.remove('active');
    });
  }

  if (toastBtnMerge) {
    toastBtnMerge.addEventListener('click', async () => {
      const sessionId = toastBtnMerge.getAttribute('data-id');
      if (sessionId) {
        prNotification.classList.remove('active');
        if (toastBackdrop) toastBackdrop.classList.remove('active');
        
        try {
          const response = await fetch(`/api/runs/${sessionId}/merge`, {
            method: 'POST'
          });

          if (!response.ok) {
            const err = await response.json();
            throw new Error(err.error || 'Failed to merge PR');
          }

          showStatusToast('Pull Request merged and associated GitHub issue closed successfully!', true);
          fetchAndUpdateDashboard();
        } catch (err) {
          console.error(err);
          alert(`Error merging PR: ${err.message}`);
        }
      }
    });
  }

  // Dismiss popup modals on clicking the backdrop overlay
  if (toastBackdrop) {
    toastBackdrop.addEventListener('click', () => {
      if (prNotification) prNotification.classList.remove('active');
      const statusToast = document.getElementById('status-toast');
      if (statusToast) {
        statusToast.classList.remove('active');
        setTimeout(() => statusToast.remove(), 400);
      }
      toastBackdrop.classList.remove('active');
    });
  }

  // Inline table-row Merge button listener
  tableBody.addEventListener('click', async (e) => {
    const inlineMergeBtn = e.target.closest('.btn-inline-merge');
    if (inlineMergeBtn) {
      const sessionId = inlineMergeBtn.getAttribute('data-id');
      if (sessionId) {
        await executeMerge(sessionId);
      }
    }
  });

  // Table-row Pause session button listener
  tableBody.addEventListener('click', async (e) => {
    const pauseBtn = e.target.closest('.btn-pause');
    if (pauseBtn) {
      const sessionId = pauseBtn.getAttribute('data-id');
      if (sessionId) {
        pauseBtn.disabled = true;
        try {
          const response = await fetch(`/api/runs/${sessionId}/pause`, {
            method: 'POST'
          });
          if (!response.ok) throw new Error('Failed to pause run');
          fetchAndUpdateDashboard();
        } catch (err) {
          console.error(err);
          alert(err.message);
          pauseBtn.disabled = false;
        }
      }
    }
  });

  // Table-row Resume session button listener
  tableBody.addEventListener('click', async (e) => {
    const resumeBtn = e.target.closest('.btn-resume');
    if (resumeBtn) {
      const sessionId = resumeBtn.getAttribute('data-id');
      if (sessionId) {
        resumeBtn.disabled = true;
        try {
          const response = await fetch(`/api/runs/${sessionId}/resume`, {
            method: 'POST'
          });
          if (!response.ok) throw new Error('Failed to resume run');
          fetchAndUpdateDashboard();
        } catch (err) {
          console.error(err);
          alert(err.message);
          resumeBtn.disabled = false;
        }
      }
    }
  });

  // Auto-Merge Toggle switch listener
  const toggleAutoMerge = document.getElementById('toggle-auto-merge');
  if (toggleAutoMerge) {
    toggleAutoMerge.addEventListener('change', async (e) => {
      const isChecked = e.target.checked;
      try {
        const response = await fetch('/api/settings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ autoMerge: isChecked })
        });
        if (!response.ok) {
          throw new Error('Failed to save settings');
        }

        if (isChecked) {
          showStatusToast("We will take care of your merge!", true);
        } else {
          showStatusToast("Automate merge has been turned off.", false);
        }
      } catch (err) {
        console.error(err);
        alert(`Error updating auto-merge setting: ${err.message}`);
        e.target.checked = !isChecked; // Revert switch position
      }
    });
  }

  // Floating status notification helper
  function showStatusToast(message, isSuccess = true) {
    const existing = document.getElementById('status-toast');
    if (existing) {
      existing.remove();
    }

    const toast = document.createElement('div');
    toast.id = 'status-toast';
    toast.className = 'toast-notification status-toast';
    
    const iconHTML = isSuccess 
      ? `<div class="tick-icon-wrapper">
           <svg class="checkmark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52">
             <circle class="checkmark__circle" cx="26" cy="26" r="25" fill="none"/>
             <path class="checkmark__check" fill="none" d="M14.1 27.2l7.1 7.2 16.7-16.8"/>
           </svg>
         </div>`
      : `<div class="info-icon-wrapper">⚠️</div>`;

    toast.innerHTML = `
      <div class="toast-content" style="width: 100%;">
        <div class="toast-icon">${iconHTML}</div>
        <div class="toast-text" style="align-self: center; flex: 1;">
          <p style="font-weight: 600; font-size: 13.5px; color: var(--text-primary); margin: 0;">${message}</p>
        </div>
      </div>
    `;

    document.body.appendChild(toast);
    if (toastBackdrop) toastBackdrop.classList.add('active');

    // Trigger scale/fade entry animation on next frame
    setTimeout(() => {
      toast.classList.add('active');
    }, 10);

    setTimeout(() => {
      toast.classList.remove('active');
      if (toastBackdrop) toastBackdrop.classList.remove('active');
      setTimeout(() => toast.remove(), 400);
    }, 2400); // Extended slightly to allow animation to complete and remain visible
  }

  // Trigger Remediation Form Submission
  const triggerForm = document.getElementById('trigger-form');
  const triggerTitle = document.getElementById('trigger-title');
  const triggerType = document.getElementById('trigger-type');
  const triggerDesc = document.getElementById('trigger-desc');
  const btnTriggerSubmit = document.getElementById('btn-trigger-submit');

  if (triggerForm) {
    triggerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const title = triggerTitle.value.trim();
      const type = triggerType.value;
      const desc = triggerDesc.value.trim();

      if (!title || !desc) return;

      btnTriggerSubmit.disabled = true;
      const originalText = btnTriggerSubmit.innerHTML;
      btnTriggerSubmit.innerHTML = '⚙️ Launching Agent...';

      try {
        const response = await fetch('/api/trigger', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            type: type,
            issueTitle: title,
            issueDescription: desc
          })
        });

        if (!response.ok) {
          const err = await response.json();
          throw new Error(err.error || 'Failed to trigger remediation');
        }

        showStatusToast("Remediation session triggered successfully!", true);
        triggerForm.reset();
        fetchAndUpdateDashboard();
      } catch (err) {
        console.error(err);
        alert(`Error launching agent: ${err.message}`);
      } finally {
        btnTriggerSubmit.disabled = false;
        btnTriggerSubmit.innerHTML = originalText;
      }
    });
  }

  // Initial Fetch & Start Polling
  fetchAndUpdateDashboard();
  setInterval(fetchAndUpdateDashboard, 5000);
});
