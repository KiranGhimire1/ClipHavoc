'use strict';

const main = document.querySelector('#main');
const topActions = document.querySelector('#topActions');
const state = {
  user: null,
  data: {},
  tab: 'Overview',
  contentType: 'portfolio',
  slots: [],
  slotsLoaded: false,
};

const signIn = '/login';
let toastTimer;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

function safeMediaUrl(value) {
  const text = String(value || '');
  if (/^\/slot-media\/[a-z0-9-]{36}\.(?:jpg|png|webp|mp4|webm)$/.test(text)) return text;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function toast(message) {
  const element = document.querySelector('#toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 4700);
}

async function api(path, method = 'GET', data) {
  const options = { method, credentials: 'same-origin', headers: {} };
  if (data !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(data);
  }
  const response = await fetch('/api/' + path, {...options,cache:'no-store'});
  if(response.status===401&&path!=='me'){main.replaceChildren();location.replace('/login');throw Error('Your session expired. Please sign in.');}
  let body;
  try { body = await response.json(); }
  catch { throw Error('The server did not return a valid response. Please try again.'); }
  if (!response.ok) throw Error(body.error || 'Something went wrong.');
  return body;
}

async function uploadMedia(file, kind) {
  const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
  const videoTypes = ['video/mp4', 'video/webm'];
  const allowed = kind === 'image' ? imageTypes : videoTypes;
  const maxSize = kind === 'image' ? 8 * 1024 * 1024 : 32 * 1024 * 1024;
  if (!allowed.includes(file.type)) throw Error(kind === 'image'
    ? 'Choose a JPG, PNG, or WebP image.'
    : 'Choose an MP4 or WebM video.');
  if (file.size > maxSize) throw Error(kind === 'image'
    ? 'Images must be 8 MB or smaller.'
    : 'Videos must be 32 MB or smaller.');
  const response = await fetch('/api/mediaupload', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type }, body: file,
  });
  if(response.status===401){main.replaceChildren();location.replace('/login');throw Error('Your session expired.');}
  let body;
  try { body = await response.json(); }
  catch { throw Error('The upload response was invalid. Please try again.'); }
  if (!response.ok) throw Error(body.error || 'The file could not be uploaded.');
  return body;
}

function button(label, action, id = '', kind = 'secondary') {
  return `<button class="btn small ${esc(kind)}" data-action="${esc(action)}" data-id="${esc(id)}">${esc(label)}</button>`;
}

function pill(value) {
  const status = String(value || 'pending').toLowerCase();
  return `<span class="pill ${esc(status)}">${esc(status.replaceAll('_', ' '))}</span>`;
}

function cards(items) { return `<div class="cards">${items.join('')}</div>`; }

function empty(title, body, cta = '') {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(body)}</p>${cta}</div>`;
}

function money(value, currency = 'USD') {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(amount); }
  catch { return `${amount.toFixed(2)} ${esc(currency || 'USD')}`; }
}

function metricTiles(items) {
  return `<div class="metrics">${items.map(([label, value]) => `<article class="metric"><span>${esc(label)}</span><b>${esc(value)}</b></article>`).join('')}</div>`;
}

const platformNames = {
  tiktok: 'TikTok', instagram: 'Instagram Reels', youtube: 'YouTube Shorts',
  x: 'X', facebook: 'Facebook Reels', snapchat:'Snapchat Spotlight', multi: 'Multi-platform',
};

const slotPositions = {
  'hero-1': '0% 0%', 'hero-2': '100% 0%', 'hero-3': '0% 100%',
  'work-1': '0% 0%', 'work-2': '100% 0%', 'work-3': '0% 100%', 'work-4': '100% 100%',
};
const slotDefaults = {
  'hero-1': { title: 'Creator portrait 01', category: 'Hero', description: 'Default studio portrait preview.' },
  'hero-2': { title: 'Creator portrait 02', category: 'Hero', description: 'Default studio portrait preview.' },
  'hero-3': { title: 'Creator portrait 03', category: 'Hero', description: 'Default studio portrait preview.' },
  'work-1': { title: 'Portfolio portrait 01', category: 'Portfolio', description: 'Default portfolio portrait preview.' },
  'work-2': { title: 'Portfolio portrait 02', category: 'Portfolio', description: 'Default portfolio portrait preview.' },
  'work-3': { title: 'Portfolio portrait 03', category: 'Portfolio', description: 'Default portfolio portrait preview.' },
  'work-4': { title: 'Portfolio portrait 04', category: 'Portfolio', description: 'Default portfolio portrait preview.' },
};

function campaignFor(id) { return (state.data.campaigns || []).find(item => item.id === id); }
function campaignAccess(id, field) {
  if (state.user?.role === 'admin') return true;
  const campaign = campaignFor(id);
  return state.user?.role === 'manager' && !!campaign?.[field];
}
function canManageCampaign(campaign) {
  return state.user?.role === 'admin' || (state.user?.role === 'manager' && !!campaign?.canManage);
}
function campaignExpired(campaign) {
  return !!campaign.deadline && campaign.deadline < new Date().toISOString().slice(0, 10);
}

function renderCampaigns(list) {
  if (!list.length) {
    const canCreate = ['admin', 'manager'].includes(state.user.role);
    return empty('No campaigns yet', state.user.role === 'client'
      ? 'Assigned campaigns and their performance will appear here.'
      : 'Campaigns will appear here when they are created or open for applications.',
    canCreate ? button('Create campaign', 'new-campaign', '', 'primary') : '');
  }
  return cards(list.map(campaign => {
    const app = (state.data.applications || []).find(item => item.campaignId === campaign.id && item.isMine);
    const actions = [];
    const canManage = canManageCampaign(campaign);
    const hasReport = (state.data.reports || []).some(report => report.campaignId === campaign.id);
    if (state.user.role === 'clipper') {
      if (campaign.status === 'open' && !app && state.user.verified) actions.push(button('Apply', 'apply', campaign.id, 'primary'));
      else if (app) actions.push(`<span class="application-status">Your application: ${pill(app.status)}</span>`);
      if (app?.status === 'accepted') {
        actions.push(`<span class="muted-inline">${campaign.status === 'open' ? 'A task is ready in Tasks.' : 'This campaign is closed.'}</span>`);
      }
    } else if (['admin', 'manager'].includes(state.user.role) && campaign.status === 'open' && (state.user.role === 'admin' || !canManage)) {
      if (!app) actions.push(button('Join campaign', 'apply', campaign.id, 'primary'));
      else actions.push(`<span class="application-status">Your application: ${pill(app.status)}</span>`);
    }
    if (canManage && !campaignExpired(campaign) && !hasReport) {
      actions.push(button(campaign.status === 'open' ? 'Close campaign' : 'Reopen campaign', 'campaign-status', campaign.id));
    }
    if (state.user.role === 'admin' && !hasReport) actions.push(button('Edit assignment', 'edit-campaign', campaign.id));
    if(state.user.role==='admin'&&campaign.rewardModel) {
      if(Number(campaign.funded)<Number(campaign.campaignBudget)) actions.push(button('Record client payment','fund-campaign',campaign.id));
      if(!hasReport) actions.push(button('Increase budget','increase-budget',campaign.id));
    }
    if (canManage && !hasReport) {
      actions.push(button('Create final report', 'new-report', campaign.id, 'primary'));
    }
    const metrics = campaign.metrics || {};
    const metricHtml = Object.keys(metrics).length
      ? `<div class="campaign-metrics">${[['Joined', metrics.joined], ['Tasks', metrics.tasks], ['Submitted', metrics.submitted], ['Approved', metrics.approved], ['Revision', metrics.revision]].map(([label, value]) => `<span><b>${esc(value ?? 0)}</b>${esc(label)}</span>`).join('')}</div>` : '';
    const rate = campaign.rewardModel
      ? `<div class="reward-strip"><span>${esc(campaign.rewardModel==='fixed'?'Fixed rate':campaign.rewardModel==='cpm'?'View rewards':'Hybrid rewards')}</span>${campaign.rewardModel!=='cpm'?`<b>${esc(money(campaign.rate))} / clip</b>`:''}${campaign.rewardModel!=='fixed'?`<b>${esc(money(campaign.cpm))} / 1,000 views</b>`:''}<small>${esc(campaign.maxClips)} clips max · ${esc(money(campaign.maxEarnings))} earnings cap · Published by ${esc(campaign.publisher)}</small></div>`
      : Number(campaign.rate)>0?`<small class="detail-line">Rate: ${esc(money(campaign.rate,campaign.currency))} per approved clip</small>`:'';
    const terms=campaign.campaignBudget!=null?`<div class="campaign-budget"><div><small>Campaign budget</small><strong>${esc(money(campaign.campaignBudget))}</strong></div><div><small>Received / due</small><strong>${esc(money(campaign.funded))} / ${esc(money(campaign.campaignBudget-campaign.funded))}</strong></div></div>`:'';
    const distribution=String(campaign.platform||'').split(',').map(id=>platformNames[id]||id).join(' · ');
    return `<article class="item campaign-card"><div class="campaign-cover"><span>${esc(distribution||'Multi-platform')}</span></div><div class="campaign-body">${pill(hasReport ? 'final report published' : campaign.status)}<h3>${esc(campaign.title)}</h3>${campaign.managerName?`<small>${esc(campaign.managerName)}</small>`:''}${terms}<p>${esc(campaign.brief || 'Campaign details are available from the campaign team.')}</p>${campaign.deadline ? `<small class="detail-line">Deadline: ${esc(campaign.deadline)}</small>` : ''}${rate}${campaign.sourceUrl && safeUrl(campaign.sourceUrl) ? `<a class="external" href="${esc(safeUrl(campaign.sourceUrl))}" target="_blank" rel="noopener noreferrer">Open source content</a>` : ''}${metricHtml}${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}</div></article>`;
  }));
}

function renderApplications(list) {
  if (!list.length) return empty('No applications yet', 'Applications to campaigns and their decisions will appear here.');
  return cards(list.map(app => {
    const staffCanReview = ['admin', 'manager'].includes(state.user.role) && campaignAccess(app.campaignId, 'canManage') && app.status === 'pending' && (state.user.role === 'admin' || !app.isMine);
    const actions = [];
    if (staffCanReview) {
      actions.push(button('Accept and assign task', 'accept-application', app.id, 'primary'));
      actions.push(button('Decline', 'decline-application', app.id, 'secondary'));
    }
    if (['admin', 'manager'].includes(state.user.role) && app.status === 'accepted' && campaignAccess(app.campaignId, 'canManage') && (state.user.role === 'admin' || !app.isMine)) {
      actions.push(button('Assign another task', 'new-task', app.id));
    }
    return `<article class="item">${pill(app.status)}<h3>${esc(app.campaignTitle || 'Campaign')}</h3><small>${esc(app.clipperName || (app.isMine ? 'Your application' : 'Clipper'))}${app.discord ? ` · Discord: ${esc(app.discord)}` : ''}</small><p>${esc(app.message || 'No application note.')}</p>${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}</article>`;
  }));
}

function renderTasks(list) {
  if (!list.length) return empty('No tasks yet', state.user.role === 'clipper'
    ? 'Accepted applications create tasks here. Start a task to submit a clip.'
    : 'Tasks appear when applications are accepted or a campaign team assigns extra work.');
  return cards(list.map(task => {
    const actions = [];
    const participant = !!task.isMine;
    if (participant && task.status === 'assigned') actions.push(button('Start task', 'start-task', task.id, 'primary'));
    if (participant && ['started', 'revision'].includes(task.status)) actions.push(button(task.status === 'revision' ? 'Submit revision' : 'Submit clip', 'submit-task', task.id, 'primary'));
    const rate = Number(task.rate) > 0 ? `<small class="detail-line">Rate: ${esc(money(task.rate, task.currency))} after approval</small>` : '';
    return `<article class="item">${pill(task.status)}<h3>${esc(task.title || task.campaignTitle || 'Clip task')}</h3><small>${esc(task.campaignTitle || 'Campaign')} · ${esc(task.clipperName || (task.isMine ? 'Assigned to you' : 'Clipper'))}</small><p>${esc(task.brief || 'Follow the campaign brief and submit a secure HTTPS clip link.')}</p>${rate}${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}</article>`;
  }));
}

function renderSubmissions(list) {
  if (!list.length) return empty('No submissions yet', 'Clip submissions, review decisions and revision requests will appear here.');
  return cards(list.map(submission => {
    const canReview = ['admin', 'manager'].includes(state.user.role)
      && campaignAccess(submission.campaignId, 'canReview')
      && ['pending'].includes(submission.status)
      && (state.user.role === 'admin' || !submission.isMine);
    const actions = canReview ? [
      button('Approve clip', 'review-submission', submission.id, 'primary'),
      button('Request revision', 'request-revision', submission.id),
      button('Reject', 'reject-submission', submission.id, 'danger'),
    ] : [];
    return `<article class="item">${pill(submission.status)}<h3>${esc(submission.campaignTitle || 'Campaign')}</h3><small>${esc(submission.clipperName || (submission.isMine ? 'Your clip' : 'Clipper'))} · version ${esc(submission.version || 1)}</small><p>${esc(submission.notes || 'No notes provided.')}</p>${safeUrl(submission.url) ? `<a class="external" href="${esc(safeUrl(submission.url))}" target="_blank" rel="noopener noreferrer">Open submitted clip</a>` : ''}${submission.feedback ? `<p class="feedback"><b>Review feedback:</b> ${esc(submission.feedback)}</p>` : ''}${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}</article>`;
  }));
}

function renderEarnings(list) {
  if (!list.length) return empty('No earnings yet', 'Approved work with a campaign rate will appear here.');
  const available=list.filter(e=>e.isMine&&e.currency==='USD'&&e.status==='available').reduce((a,e)=>a+Number(e.amount||0),0);
  const payout=available>=10?`<div class="payout-banner"><div><small>Available USD earnings</small><strong>${esc(money(available))}</strong></div>${button('Request payout','request-all','', 'primary')}</div>`:available>0?`<p class="notice">Available USD earnings: ${esc(money(available))}. Reach $10 to request a payout.</p>`:'';
  return payout+cards(list.map(earning => {
    const actions = ['admin', 'manager', 'clipper'].includes(state.user.role) && earning.isMine && earning.status === 'available' && earning.currency !== 'USD'
      ? button('Request payment', 'request-payment', earning.id, 'primary') : '';
    const copy = earning.status === 'available' ? 'Available for a manual payment request.'
      : earning.status === 'requested' ? 'Payment requested. An administrator will record the payment.'
        : 'Marked paid by the campaign team.';
    return `<article class="item">${pill(earning.status)}<h3>${esc(earning.campaignTitle || 'Approved clip')}</h3>${state.user.role === 'admin' && earning.clipperName ? `<small>${esc(earning.clipperName)}</small>` : ''}<p class="amount">${esc(money(earning.amount, earning.currency))}</p><small>${esc(copy)}</small>${actions ? `<div class="actions">${actions}</div>` : ''}</article>`;
  }));
}

function renderPayments(list) {
  if (!list.length) return empty('No payment records yet', 'Clipper payment requests and manual payment records will appear here.');
  return cards(list.map(payment => {
    const actions = state.user.role === 'admin' && payment.status === 'requested'
      ? button('Record paid', 'mark-paid', payment.id, 'primary') : '';
    return `<article class="item">${pill(payment.status)}<h3>${esc(payment.campaignTitle || 'Clip payment')}</h3><p class="amount">${esc(money(payment.amount, payment.currency))}</p>${payment.reference ? `<small>Reference: ${esc(payment.reference)}</small>` : ''}${payment.clipperName ? `<small>Clipper: ${esc(payment.clipperName)}</small>` : ''}${actions ? `<div class="actions">${actions}</div>` : ''}</article>`;
  }));
}

function renderReports(list) {
  if (!list.length) return empty('No final reports yet', state.user.role === 'client'
    ? 'Published campaign reports will appear here.' : 'Create a final report when campaign work is complete.');
  return cards(list.map(report => {
    const metrics = report.metrics || {};
    return `<article class="item report-card"><span class="eyebrow">FINAL CAMPAIGN REPORT</span><h3>${esc(report.campaignTitle || 'Campaign')}</h3><p>${esc(report.summary)}</p><div class="campaign-metrics"><span><b>${esc(report.views ?? '—')}</b>Views</span><span><b>${esc(report.engagements ?? '—')}</b>Engagements</span><span><b>${esc(metrics.approved ?? 0)}</b>Approved clips</span><span><b>${esc(metrics.submitted ?? 0)}</b>Submitted</span></div><small>Published ${esc(formatDate(report.createdAt))}</small></article>`;
  }));
}

function renderUsers(list) {
  if (!list.length) return empty('No studio members yet', 'Members will appear after they join the studio.');
  return `<div class="member-list">${list.map(user => `<article class="member-row"><div><h3>${esc(user.name || user.email || 'Studio member')}</h3><p>${esc(user.email || '')}</p></div><div class="member-state">${pill(user.role || 'unassigned')}${user.suspended ? pill('suspended') : user.verified ? pill('verified') : pill('unverified')}${user.canReview ? pill('can review') : ''}</div><div class="actions">${button('Manage member', 'edit-user', user.id)}${user.role === 'manager' ? button(user.canReview ? 'Remove review access' : 'Allow reviews', 'toggle-review', user.id) : ''}</div></article>`).join('')}</div>`;
}

function renderContent() {
  const list = (state.data.content || []).filter(item => item.type === state.contentType);
  const tabs = ['portfolio', 'blog', 'faq'];
  const tabLabels = { portfolio: 'Portfolio', blog: 'Blog', faq: 'FAQ' };
  const tabHtml = `<div class="tabs" role="tablist" aria-label="Website content">${tabs.map(type => `<button role="tab" aria-selected="${state.contentType === type}" data-contenttype="${type}" class="${state.contentType === type ? 'active' : ''}">${tabLabels[type]}</button>`).join('')}</div>`;
  if (!list.length) return tabHtml + empty(`No ${state.contentType} entries`, 'Add content to update the public website.', button('Add content', 'new-content', '', 'primary'));
  return tabHtml + cards(list.map(item => `<article class="item">${pill(item.published ? 'published' : 'draft')}<h3>${esc(item.title)}</h3><p>${esc(String(item.body || '').slice(0, 190))}${String(item.body || '').length > 190 ? '…' : ''}</p><div class="actions">${button('Edit', 'edit-content', item.id)}${button(item.published ? 'Unpublish' : 'Publish', 'publish-content', item.id)}${button('Delete', 'delete-content', item.id, 'danger')}</div></article>`));
}

function renderInquiries(list) {
  if (!list.length) return empty('No inquiries yet', 'Messages sent through the public contact form will be shown here.');
  return cards(list.map(item => `<article class="item"><h3>${esc(item.name)}</h3><span class="external">${esc(item.email)}</span><p>${esc(item.message)}</p><small>${esc(formatDate(item.createdAt))}</small></article>`));
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function renderSlots() {
  if (!state.slotsLoaded) return empty('Loading media slots', 'Fetching the seven image and video slots…');
  if (!state.slots.length) return empty('No media slots available', 'Refresh the page and try again.');
  return `<p class="slot-intro">Edit the seven public media slots. A new file becomes live only after you save this slot.</p><div class="slot-grid">${state.slots.map(slot => {
    const imageUrl = safeMediaUrl(slot.imageUrl);
    const previewStyle = imageUrl
      ? `background-image:linear-gradient(0deg,#251f1acc,transparent 60%),url(${JSON.stringify(imageUrl)})`
      : `background-image:linear-gradient(0deg,#251f1acc,transparent 60%),url('/media/${slot.id.startsWith('hero')?'creator-editorial.webp':'equipment-editorial.webp'}');background-size:100% 100%,${slot.id.startsWith('hero')?'300% 100%':'200% 200%'};background-position:center,${slot.id.startsWith('hero')?['0% 0%','50% 0%','100% 0%'][Number(slot.id.at(-1))-1]:slotPositions[slot.id]}`;
    const video = safeMediaUrl(slot.videoUrl);
    const defaults = slotDefaults[slot.id] || { title: slot.id, category: 'Media', description: 'Default demo preview.' };
    return `<article class="slot-card"><div class="slot-preview" style="${esc(previewStyle)}"><span>${esc(slot.id)}</span>${video ? '<b class="video-tag">VIDEO</b>' : ''}</div><div class="slot-copy"><small>${esc(slot.id)}</small><h3>${esc(slot.title || defaults.title)}</h3><p>${esc(slot.category || defaults.category)} · ${esc(slot.description || defaults.description)}</p>${video ? `<a class="external" href="${esc(video)}" target="_blank" rel="noopener noreferrer">Open current video</a>` : '<small>No video saved</small>'}<div class="actions">${button('Edit slot', 'edit-slot', slot.id, 'primary')}</div></div></article>`;
  }).join('')}</div>`;
}

function renderAudit(list) {
  if (!list.length) return empty('No audit entries yet', 'Administrative changes will appear here.');
  return `<div class="audit-list">${list.map(row => `<article class="audit-row"><b>${esc(row.action)}</b><span>${esc(row.actorName)}</span><span>${esc(row.campaignTitle || row.subjectId || '')}</span><time>${esc(formatDate(row.createdAt))}</time></article>`).join('')}</div>`;
}

function overview() {
  const role = state.user.role;
  const campaigns = state.data.campaigns || [];
  const apps = state.data.applications || [];
  const tasks = state.data.tasks || [];
  const submissions = state.data.submissions || [];
  const reports = state.data.reports || [];
  if (role === 'client') {
    return metricTiles([['Assigned campaigns', campaigns.length], ['Submitted clips', campaigns.reduce((sum, item) => sum + Number(item.metrics?.submitted || 0), 0)], ['Approved clips', campaigns.reduce((sum, item) => sum + Number(item.metrics?.approved || 0), 0)]])
      + '<h2 class="section-title">Campaign performance</h2>' + renderCampaigns(campaigns.slice(0, 4))
      + '<h2 class="section-title">Final reports</h2>' + renderReports(reports.slice(0, 3));
  }
  const tiles = [['Campaigns', campaigns.length], ['Applications', apps.length], ['Tasks', tasks.length], ['Submissions', submissions.length]];
  if (role === 'clipper') tiles.push(['Earnings', (state.data.earnings || []).length]);
  if (role === 'admin') tiles.push(['Members', (state.data.users || []).length]);
  let output = metricTiles(tiles);
  if (role === 'clipper' && !state.user.verified) {
    output += '<div class="notice" role="status"><b>Clipper verification pending.</b> Campaign work will appear after a studio administrator verifies your profile.</div>';
  }
  output += `<h2 class="section-title">${role === 'clipper' ? 'Available campaigns' : 'Campaigns'}</h2>${renderCampaigns(campaigns.slice(0, 5))}`;
  if (role === 'clipper') output += '<h2 class="section-title">Your tasks</h2>' + renderTasks(tasks.slice(0, 3));
  if (role === 'manager' || role === 'admin') output += '<h2 class="section-title">Recent submissions</h2>' + renderSubmissions(submissions.slice(0, 3));
  if (role === 'admin') output += '<h2 class="section-title">Manual payment requests</h2>' + renderPayments((state.data.payments || []).slice(0, 3));
  if (reports.length && role !== 'client') output += '<h2 class="section-title">Final reports</h2>' + renderReports(reports.slice(0, 2));
  return output;
}

const navByRole = {
  admin: ['Overview', 'Campaigns', 'Applications', 'Tasks', 'Submissions', 'Earnings', 'Finance', 'Reports', 'Members', 'Media', 'Content', 'Inquiries', 'Pricing', 'Audit'],
  manager: ['Overview', 'Campaigns', 'Applications', 'Tasks', 'Submissions', 'Earnings', 'Reports', 'Audit'],
  clipper: ['Overview', 'Campaigns', 'Applications', 'Tasks', 'Submissions', 'Earnings'],
  client: ['Overview', 'Campaigns', 'Reports'],
};

function workspace() {
  const role = state.user.role;
  const tabs = navByRole[role] || ['Overview'];
  if (!tabs.includes(state.tab)) state.tab = 'Overview';
  const campaigns = state.data.campaigns || [];
  const headings = {
    Overview: [{admin:'Admin dashboard', manager:'Manager dashboard', client:'Client dashboard', clipper:'Clipper dashboard'}[role] || 'Your dashboard', 'Your current work and campaign activity.'],
    Campaigns: ['Campaigns', role === 'client' ? 'View assigned campaign progress and final reports.' : 'Review campaigns, assignments and deadlines.'],
    Applications: ['Applications', 'Track campaign applications and decisions.'],
    Tasks: ['Tasks', 'Start assigned work and submit clip links.'],
    Submissions: ['Submissions', 'Review submitted clips and revision notes.'],
    Finance: ['Manual payments', 'Track requests and record payments handled outside ClipHavoc.'],
    Earnings: ['Earnings', 'Review approved work and request a manual payment record.'],
    Reports: ['Campaign reports', 'Read or publish final campaign reports.'],
    Members: ['Studio members', 'Manage roles, clipper verification and review access.'],
    Media: ['Website media', 'Edit the seven public media slots.'],
    Content: ['Website content', 'Manage portfolio items, journal posts and FAQs.'],
    Inquiries: ['Contact inquiries', 'Read messages from the public contact form.'],
    Audit: ['Activity log', 'Review administrative changes.'],
    Pricing: ['Platform pricing', 'Set the minimum client budget required for each distribution channel.'],
  };
  let content = '';
  let cta = '';
  if (state.tab === 'Overview') {
    const phrase={admin:'CONTROL THE HAVOC.',manager:'KEEP CONTENT MOVING.',clipper:'CLIP. CREATE. EARN.',client:'ROLL OUT YOUR REACH.'}[role];
    const action=role==='client'?'<a class="btn primary" href="/#contact">Build a campaign</a>':role==='clipper'?'<button class="btn primary" data-tab="Campaigns">Find campaigns</button>':button('Create campaign','new-campaign','','primary');
    content=`<section class="studio-feature"><div><p>YOUR CLIPHAVOC WORKSPACE</p><h2>${phrase}</h2>${action}</div></section>`+overview();
  }
  if(state.tab==='Pricing') content='<div class="item"><h3>Distribution thresholds</h3><p>Minimum campaign budget is $250. Update individual platform thresholds for new campaigns; existing campaigns keep their agreed platform selections.</p>'+button('Edit platform thresholds','edit-pricing','','primary')+'</div>';
  if (state.tab === 'Campaigns') content = renderCampaigns(campaigns);
  if (state.tab === 'Applications') content = renderApplications(state.data.applications || []);
  if (state.tab === 'Tasks') content = renderTasks(state.data.tasks || []);
  if (state.tab === 'Submissions') content = renderSubmissions(state.data.submissions || []);
  if (state.tab === 'Finance') content = '<h2 class="section-head">Agency earnings</h2>' + renderEarnings(state.data.earnings || []) + '<h2 class="section-head">Payment records</h2>' + renderPayments(state.data.payments || []);
  if (state.tab === 'Earnings') content = renderEarnings((state.data.earnings || []).filter(item => item.isMine));
  if (state.tab === 'Reports') content = renderReports(state.data.reports || []);
  if (state.tab === 'Members') content = renderUsers(state.data.users || []);
  if (state.tab === 'Media') content = renderSlots();
  if (state.tab === 'Content') content = renderContent();
  if (state.tab === 'Inquiries') content = renderInquiries(state.data.inquiries || []);
  if (state.tab === 'Audit') content = renderAudit(state.data.audit || []);
  if(role==='client'&&state.tab==='Campaigns') cta='<a class="btn primary" href="/#contact">Request a campaign</a>';
  if (['admin', 'manager'].includes(role) && state.tab === 'Campaigns') cta = button('Create campaign', 'new-campaign', '', 'primary');
  if (role === 'admin' && state.tab === 'Content') cta = button('Add content', 'new-content', '', 'primary');
  if (role === 'admin' && state.tab === 'Members') cta = '<span class="muted-inline">Roles are assigned by administrators.</span>';
  const displayName = state.user.name || state.user.email || 'Studio member';
  const roleLabel = role === 'admin' ? 'Administrator' : role;
  if(Array.isArray(state.data.truncated)&&state.data.truncated.length)content='<div class="notice" role="status">Showing at most 500 recent records per category. Older records remain stored. Contact the administrator if you need an older record.</div>'+content;
  main.innerHTML = `<div class="workspace"><aside class="sidebar"><div class="aside-profile"><strong>${esc(displayName)}</strong><span>${esc(roleLabel)}</span></div><nav aria-label="Studio navigation">${tabs.map(tab => `<button class="navitem ${state.tab === tab ? 'active' : ''}" data-tab="${esc(tab)}" ${state.tab === tab ? 'aria-current="page"' : ''}>${esc(tab)}</button>`).join('')}</nav></aside><section class="panel" aria-labelledby="panel-title"><div class="panelhead"><div><p class="eyebrow">CLIPHAVOC STUDIO / ${esc(roleLabel)}</p><h1 id="panel-title">${esc(headings[state.tab]?.[0] || state.tab)}</h1><p>${esc(headings[state.tab]?.[1] || '')}</p></div>${cta}</div>${content}</section></div>`;
  if (state.tab === 'Media' && !state.slotsLoaded) refreshSlots().catch(error => { toast(error.message); });
}

function normalizeDashboard(data) {
  for (const key of ['users', 'campaigns', 'applications', 'tasks', 'submissions', 'earnings', 'payments', 'reports', 'audit', 'content', 'inquiries']) {
    if (!Array.isArray(data[key])) data[key] = [];
  }
  return data;
}

async function reload() {
  const data = normalizeDashboard(await api('dashboard'));
  state.data = data;
  state.user = data.user || state.user;
  workspace();
}

async function refreshSlots() {
  const data = await api('mediaslots');
  state.slots = Array.isArray(data.slots) ? data.slots : [];
  state.slotsLoaded = true;
  if (state.tab === 'Media') workspace();
}

function field(label, name, type = 'text', value = '', required = false, options = '') {
  return `<label>${esc(label)}<input name="${esc(name)}" type="${esc(type)}" value="${esc(value)}" ${required ? 'required' : ''} ${options}></label>`;
}

function area(label, name, value = '', required = false, max = 8000) {
  return `<label>${esc(label)}<textarea name="${esc(name)}" maxlength="${max}" ${required ? 'required' : ''}>${esc(value)}</textarea></label>`;
}

function selectField(label, name, options, value = '') {
  return `<label>${esc(label)}<select name="${esc(name)}">${options.map(([key, text]) => `<option value="${esc(key)}" ${String(key) === String(value) ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
}

function checkField(label, name, checked = false) {
  return `<label class="checkbox"><input type="checkbox" name="${esc(name)}" ${checked ? 'checked' : ''}>${esc(label)}</label>`;
}

function fileField(label, name, accept) {
  return `<label>${esc(label)}<input type="file" name="${esc(name)}" accept="${esc(accept)}"></label>`;
}

function modal(title, fields, submitLabel, handler) {
  document.querySelector('#modal')?.remove();
  document.body.append(document.querySelector('#dialogTemplate').content.cloneNode(true));
  const dialog = document.querySelector('#modal');
  dialog.querySelector('#modalBody').innerHTML = `<h2 id="modal-title">${esc(title)}</h2><form aria-labelledby="modal-title">${fields}<p class="pending" role="status" aria-live="polite"></p><div class="error" role="alert" aria-live="assertive"></div><button type="submit" class="btn primary">${esc(submitLabel)}</button></form>`;
  dialog.setAttribute('aria-labelledby', 'modal-title');
  dialog.querySelector('.x').onclick = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove());
  dialog.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    const pending = form.querySelector('.pending');
    const error = form.querySelector('.error');
    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');
    error.textContent = '';
    pending.textContent = 'Saving…';
    try {
      const values = Object.fromEntries(new FormData(form));
      await handler(values, form, pending);
      dialog.close();
      toast('Saved successfully.');
      await reload();
    } catch (caught) {
      form.removeAttribute('aria-busy');
      pending.textContent = '';
      error.textContent = caught.message || 'The change could not be saved.';
      submit.disabled = false;
    }
  });
  dialog.showModal();
}

async function campaignForm(campaign) {
  const editing=!!campaign, users=state.data.users||[];
  const managers=[['','Unassigned'],...users.filter(u=>u.role==='manager').map(u=>[u.id,u.name||u.email])];
  const clients=[['','Unassigned'],...users.filter(u=>u.role==='client').map(u=>[u.id,u.name||u.email])];
  const plan=editing?null:await api('plans');
  let fields='';
  if(!editing)fields=field('Campaign title','title','text','',true,'maxlength="160"')
    +area('Campaign brief','brief','',true,8000)+field('Source video URL','sourceUrl','url','',true,'maxlength="2048"')
    +field('Campaign budget (USD)','budget','number','500',true,'min="250" step=".01"')
    +'<fieldset class="studio-platforms"><legend>Distribution channels</legend>'+plan.platforms.map(p=>`<label class="checkbox"><input type="checkbox" name="platformChoice" value="${esc(p.id)}" data-min="${p.minimum}"> ${esc(p.name)} · from ${esc(money(p.minimum))}</label>`).join('')+'</fieldset>'
    +field('Deadline','deadline','date','',false)
    +selectField('Reward model','rewardModel',[['fixed','Fixed per approved clip'],['cpm','Per 1,000 eligible views'],['hybrid','Hybrid']], 'fixed')
    +field('Fixed reward per clip (USD)','rate','number','10',true,'min="0" step=".01"')
    +field('CPM reward (USD; 0 for fixed)','cpm','number','0',true,'min="0" step=".01"')
    +field('Maximum clips per clipper','maxClips','number','20',true,'min="1" step="1"')
    +field('Maximum earnings per clipper (USD)','maxEarnings','number','100',true,'min=".01" step=".01"')
    +selectField('Publishing account','publisher',[['clipper','Clipper-owned'],['client','Client-owned'],['agency','ClipHavoc-owned']],'clipper')
    +'<p class="field-note">25% commission · 50% upfront · 50% at completion. Record actual deposits before assigning work. Rewards are limited to funded campaign balance.</p>';
  if(state.user.role==='admin')fields+=selectField('Manager','managerId',managers,campaign?.managerId||'')+selectField('Client','clientId',clients,campaign?.clientId||'');
  if(editing&&!campaign.rewardModel)fields+=field('Per approved clip rate','rate','text',campaign?.rate??'',false)+field('Currency','currency','text',campaign?.currency||'USD',false,'maxlength="3"');
  modal(editing?'Edit assignment':'Create a campaign',fields,editing?'Save assignment':'Create campaign',async(values,form)=>{
    if(editing){const patch={};if(!campaign.rewardModel){patch.rate=values.rate;patch.currency=values.currency;}if(state.user.role==='admin'){patch.managerId=values.managerId;patch.clientId=values.clientId;}await api('campaigns/'+encodeURIComponent(campaign.id),'PATCH',patch);}
    else{const platforms=[...form.querySelectorAll('[name=platformChoice]:checked')].map(x=>x.value);
      if(!platforms.length)throw Error('Select at least one eligible platform.');
      await api('campaigns','POST',{...values,platform:platforms[0],platforms,currency:'USD'});
    }
  });
  if(!editing){
    const form=document.querySelector('#modal form'),budget=form.elements.budget;
    function update(){form.querySelectorAll('[name=platformChoice]').forEach(input=>{input.disabled=Number(budget.value)<Number(input.dataset.min);if(input.disabled)input.checked=false;});}
    budget.addEventListener('input',update);update();
  }
}

function applicationForm(campaign) {
  modal(`Apply to ${campaign.title}`, area('Why are you a good fit?', 'message', '', false, 3000), 'Send application', values => api('applications', 'POST', { campaignId: campaign.id, message: values.message }));
}

function taskForm(application) {
  modal('Assign another clip task', field('Task title', 'title', 'text', '', false, 'maxlength="160"') + area('Task brief', 'brief', '', false, 8000), 'Assign task', values => api('tasks', 'POST', { applicationId: application.id, title: values.title, brief: values.brief }));
}

function submitTaskForm(task) {
  modal(task.status === 'revision' ? 'Submit clip revision' : 'Submit clip', field('Clip URL', 'url', 'url', '', true, 'maxlength="2048"') + area('Notes for review', 'notes', '', false, 3000), task.status === 'revision' ? 'Send revision' : 'Submit clip', values => api('submissions', 'POST', { taskId: task.id, url: values.url, notes: values.notes }));
}

function reviewForm(submission, decision) {
  const labels = { approved: 'Approve clip', rejected: 'Reject clip', revision: 'Request a revision' };
  const title = labels[decision];
  let feedback = decision === 'revision' ? area('Revision instructions', 'feedback', '', true, 3000)
    : area('Feedback (optional)', 'feedback', '', false, 3000);
  const campaign=campaignFor(submission.campaignId);
  if(decision==='approved'&&campaign?.rewardModel&&campaign.rewardModel!=='fixed')feedback+=field('Manually verified eligible views','eligibleViews','number','',true,'min="0" step="1"')+'<p class="field-note">Final view-based reward is calculated from this verified count, not predicted views.</p>';
  modal(title, feedback, title, values => api(`submissions/${encodeURIComponent(submission.id)}`, 'PATCH', {
    status: decision, feedback: values.feedback, version: Number(submission.version || 1), eligibleViews:values.eligibleViews,
  }));
}

function reportForm(campaign) {
  modal(`Final report: ${campaign.title}`, area('Summary', 'summary', '', true, 8000)
    + field('Views', 'views', 'number', '', false, 'min="0" step="1"')
    + field('Engagements', 'engagements', 'number', '', false, 'min="0" step="1"'), 'Publish final report', values => api('reports', 'POST', {
    campaignId: campaign.id, summary: values.summary,
    views: values.views === '' ? undefined : Number(values.views),
    engagements: values.engagements === '' ? undefined : Number(values.engagements),
  }));
}

function userForm(user) {
  const roles = [['clipper', 'Clipper'], ['manager', 'Manager'], ['client', 'Client']];
  modal(`Manage ${user.name || user.email}`, selectField('Role', 'role', roles, user.role || 'clipper')
    + checkField('Verified clipper', 'verified', !!user.verified)
    + checkField('Can review assigned campaigns', 'canReview', !!user.canReview)
    + checkField('Suspend account and revoke all production sessions', 'suspended', !!user.suspended), 'Save member', (values, form) => api(`users/${encodeURIComponent(user.id)}`, 'PATCH', {
    role: values.role,
    verified: form.elements.namedItem('verified').checked,
    canReview: form.elements.namedItem('canReview').checked,
    suspended: form.elements.namedItem('suspended').checked,
  }));
}

function slotForm(slot) {
  const currentImage = safeMediaUrl(slot.imageUrl);
  const currentVideo = safeMediaUrl(slot.videoUrl);
  const currentPreview = currentImage
    ? `<div class="slot-current" style="${esc(`background-image:url(${JSON.stringify(currentImage)})`)}"><span>Current image</span></div><a class="external" href="${esc(currentImage)}" target="_blank" rel="noopener noreferrer">Open current image</a>`
    : '<p class="field-note">Current image: the default demo portrait preview.</p>';
  const currentVideoLink = currentVideo
    ? `<a class="external" href="${esc(currentVideo)}" target="_blank" rel="noopener noreferrer">Open current video</a>`
    : '<p class="field-note">No saved video for this slot.</p>';
  const fields = currentPreview + currentVideoLink
    + field('Slot title', 'title', 'text', slot.title || '', false, 'maxlength="160"')
    + field('Category', 'category', 'text', slot.category || '', false, 'maxlength="80"')
    + area('Description', 'description', slot.description || '', false, 2000)
    + field('Replacement image URL (HTTPS)', 'imageUrl', 'text', '', false, 'maxlength="2048" placeholder="https://…"')
    + fileField('Or upload an image (JPG, PNG, WebP; 8 MB max)', 'imageFile', 'image/jpeg,image/png,image/webp')
    + field('Replacement video URL (HTTPS)', 'videoUrl', 'text', '', false, 'maxlength="2048" placeholder="https://…"')
    + fileField('Or upload a video (MP4, WebM; 32 MB max)', 'videoFile', 'video/mp4,video/webm')
    + '<p class="field-note">Blank fields keep their current values. If both a file and URL are provided for a media field, the uploaded file is used. Uploads begin only after you save.</p>';
  modal(`Edit media slot ${slot.id}`, fields, 'Save slot', async (values, form, pending) => {
    let imageUrl = values.imageUrl;
    let videoUrl = values.videoUrl;
    const imageFile = form.elements.namedItem('imageFile').files[0];
    const videoFile = form.elements.namedItem('videoFile').files[0];
    if (imageFile) {
      pending.textContent = 'Uploading image…';
      imageUrl = (await uploadMedia(imageFile, 'image')).url;
    }
    if (videoFile) {
      pending.textContent = 'Uploading video…';
      videoUrl = (await uploadMedia(videoFile, 'video')).url;
    }
    pending.textContent = 'Saving slot…';
    await api(`mediaslots/${encodeURIComponent(slot.id)}`, 'PATCH', {
      title: values.title, category: values.category, description: values.description, imageUrl, videoUrl,
    });
    await refreshSlots();
  });
}

function contentForm(item) {
  const current = item || { type: state.contentType };
  const typeOptions = [['portfolio', 'Portfolio'], ['blog', 'Blog'], ['faq', 'FAQ']];
  const fields = selectField('Type', 'type', typeOptions, current.type || 'portfolio')
    + field('Title', 'title', 'text', current.title || '', true, 'maxlength="200"')
    + field('Category', 'category', 'text', current.category || '', false, 'maxlength="80"')
    + area('Description, article or answer', 'body', current.body || '', false, 15000)
    + field('External URL (optional)', 'url', 'url', current.url || '', false, 'maxlength="2048"')
    + field('Image URL (optional)', 'image', 'url', current.image || '', false, 'maxlength="2048"')
    + checkField('Publish on the website', 'published', !!current.published);
  modal(item ? 'Edit website content' : 'Add website content', fields, 'Save content', async (values, form) => {
    const payload = { ...values, published: form.elements.namedItem('published').checked };
    await api(`content${item ? '/' + encodeURIComponent(item.id) : ''}`, item ? 'PATCH' : 'POST', payload);
  });
}

async function perform(action, id) {
  const campaign = campaignFor(id);
  const app = (state.data.applications || []).find(item => item.id === id);
  const task = (state.data.tasks || []).find(item => item.id === id);
  const submission = (state.data.submissions || []).find(item => item.id === id);
  const earning = (state.data.earnings || []).find(item => item.id === id);
  const payment = (state.data.payments || []).find(item => item.id === id);
  const member = (state.data.users || []).find(item => item.id === id);
  const slot = state.slots.find(item => item.id === id);
  const content = (state.data.content || []).find(item => item.id === id);

  if(action==='edit-pricing'){
    const plan=await api('plans');
    return modal('Platform thresholds',plan.platforms.map(p=>field(p.name+' minimum (USD)',p.id,'number',p.minimum,true,'min="250" step=".01"')).join(''),'Save pricing',v=>api('thresholds','POST',v));
  }
  if(action==='fund-campaign') return modal('Record received client payment',field('Amount actually received (USD)','amount','number','',true,'min=".01" step=".01"')+field('Payment reference','reference','text','',true)+'<p class="field-note">Record only a payment already received. This does not charge the client.</p>','Record funding',v=>api('funding/'+encodeURIComponent(id),'PATCH',v));
  if(action==='increase-budget') return modal('Increase campaign budget',field('New total budget (USD)','budget','number',campaign.campaignBudget,true,'min="250" step=".01"')+'<p class="field-note">Original agreed distribution platforms stay unchanged.</p>','Increase budget',v=>api('increase/'+encodeURIComponent(id),'PATCH',v));
  if(action==='request-all'){await api('payments','POST',{allUSD:true});toast('Payout request recorded.');return reload();}
  if (action === 'new-campaign') return campaignForm();
  if (action === 'edit-campaign') return campaignForm(campaign);
  if (action === 'apply') return applicationForm(campaign);
  if (action === 'accept-application') {
    await api(`applications/${encodeURIComponent(id)}`, 'PATCH', { status: 'accepted' });
    toast('Application accepted and a task was assigned.');
    return reload();
  }
  if (action === 'decline-application') {
    await api(`applications/${encodeURIComponent(id)}`, 'PATCH', { status: 'declined' });
    toast('Application declined.');
    return reload();
  }
  if (action === 'new-task') return taskForm(app);
  if (action === 'start-task') {
    await api(`tasks/${encodeURIComponent(id)}`, 'PATCH', { status: 'started' });
    toast('Task started.');
    return reload();
  }
  if (action === 'submit-task') return submitTaskForm(task);
  if (action === 'review-submission') return reviewForm(submission, 'approved');
  if (action === 'request-revision') return reviewForm(submission, 'revision');
  if (action === 'reject-submission') return reviewForm(submission, 'rejected');
  if (action === 'campaign-status') {
    await api(`campaigns/${encodeURIComponent(id)}`, 'PATCH', { status: campaign.status === 'open' ? 'closed' : 'open' });
    toast('Campaign status updated.');
    return reload();
  }
  if (action === 'new-report') return reportForm(campaign);
  if (action === 'request-payment') {
    await api('payments', 'POST', { earningId: earning.id });
    toast('Payment request recorded for the campaign team.');
    return reload();
  }
  if (action === 'mark-paid') return modal(`Record ${money(payment.amount, payment.currency)} as paid`, field('Payment reference', 'reference', 'text', payment.reference || '', true, 'maxlength="160"'), 'Mark paid', values => api(`payments/${encodeURIComponent(payment.id)}`, 'PATCH', { status: 'paid', reference: values.reference }));
  if (action === 'edit-user') return userForm(member);
  if (action === 'toggle-review') {
    await api(`users/${encodeURIComponent(member.id)}`, 'PATCH', { canReview: !member.canReview });
    toast(member.canReview ? 'Review access removed.' : 'Review access enabled.');
    return reload();
  }
  if (action === 'edit-slot') return slotForm(slot);
  if (action === 'publish-content') {
    await api(`content/${encodeURIComponent(id)}`, 'PATCH', { published: !content.published });
    toast('Publishing status updated.');
    return reload();
  }
  if (action === 'edit-content') return contentForm(content);
  if (action === 'new-content') return contentForm();
  if (action === 'delete-content') return modal('Delete this content?', '<p>This removes the entry from the public website and the studio.</p>', 'Delete permanently', () => api(`content/${encodeURIComponent(id)}`, 'DELETE'));
}

function authScreen() {
  main.innerHTML = `<section class="auth"><div class="auth-image" aria-hidden="true"></div><div class="auth-copy"><p class="eyebrow">THE CLIPHAVOC STUDIO</p><h1>Make your<br>next move.</h1><p>Launch campaigns, find editing work, and collaborate with creators in one place.</p><a class="btn primary" target="_top" href="${signIn}">Continue securely</a><p class="note">Sign in securely. New members can join as a client or clipper; administrators are provisioned privately.</p><a class="link" href="/">Explore ClipHavoc without an account</a></div></section>`;
}

function onboarding() {
  main.innerHTML = `<section class="auth"><div class="auth-image" aria-hidden="true"></div><div class="auth-copy"><p class="eyebrow">WELCOME TO THE STUDIO</p><h1>Pick your<br>path.</h1><p>Signed in as ${esc(state.user.email)}. Choose how you will use the studio.</p><form id="onboard"><label>Your display name<input name="name" required maxlength="80" value="${esc(state.user.name || '')}"></label><label>Discord handle (optional)<input name="discord" maxlength="100" autocomplete="nickname"></label><div class="roles"><button type="button" class="role-card" data-role="client" aria-pressed="false"><span class="role-symbol">CL</span><span><strong>Client</strong><small>View assigned campaign progress, clips and final reports.</small></span></button><button type="button" class="role-card" data-role="clipper" aria-pressed="false"><span class="role-symbol">ED</span><span><strong>Clipper / Editor</strong><small>Apply for campaigns, complete tasks and submit edited clips.</small></span></button></div><button type="submit" class="btn primary" disabled id="join">Enter studio</button><p class="pending" role="status" aria-live="polite"></p><div class="error" role="alert" aria-live="assertive"></div></form></div></section>`;
}

document.addEventListener('click', async event => {
  const element = event.target.closest('[data-role],[data-tab],[data-action],[data-contenttype]');
  if (!element) return;
  if (element.dataset.role) {
    state.role = element.dataset.role;
    document.querySelectorAll('.role-card').forEach(card => {
      const selected = card === element;
      card.classList.toggle('active', selected);
      card.setAttribute('aria-pressed', String(selected));
    });
    document.querySelector('#join').disabled = false;
  }
  if (element.dataset.tab) {
    state.tab = element.dataset.tab;
    workspace();
  }
  if (element.dataset.contenttype) {
    state.contentType = element.dataset.contenttype;
    workspace();
  }
  if (element.dataset.action) {
    element.disabled = true;
    try { await perform(element.dataset.action, element.dataset.id); }
    catch (error) { toast(error.message || 'The action could not be completed.'); }
    finally { if (element.isConnected) element.disabled = false; }
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id !== 'onboard') return;
  event.preventDefault();
  const buttonElement = form.querySelector('#join');
  buttonElement.disabled = true;
  form.setAttribute('aria-busy', 'true');
  form.querySelector('.pending').textContent = 'Entering the studio…';
  try {
    const memberName = form.elements.namedItem('name').value;
    const discord = form.elements.namedItem('discord').value;
    const result = await api('onboard', 'POST', { role: state.role, name: memberName, discord });
    state.user = result.user;
    location.replace('/app');
  } catch (error) {
    form.removeAttribute('aria-busy');
    form.querySelector('.pending').textContent = '';
    form.querySelector('.error').textContent = error.message || 'Your account could not be created.';
    buttonElement.disabled = false;
  }
});

(async () => {
  try {
    const { user } = await api('me');
    state.user = user;
    if (!user) { authScreen(); return; }
    topActions.innerHTML = '<a class="link" href="/">Website</a><form action="/logout" method="post" style="display:inline"><button type="submit" class="btn">Sign out</button></form>';
    if (!user.role) { onboarding(); return; }
    await reload();
  } catch (error) {
    main.innerHTML = `<section class="auth"><div class="auth-image" aria-hidden="true"></div><div class="auth-copy"><p class="eyebrow">STUDIO</p><h1>Unable to connect.</h1><p class="error" role="alert">${esc(error.message)}</p><a class="btn primary" href="/app">Try again</a><a class="link" href="/">Back to website</a></div></section>`;
  }
})();

// Never restore a stale sensitive dashboard from the back/forward cache.
// Recheck the authenticated session when returning to the tab or periodically.
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
async function recheckStudioSession(){
 if(!state.user||document.hidden)return;
 try{
  const response=await fetch('/api/me',{credentials:'same-origin',cache:'no-store'});
  if(!response.ok)throw Error();
  const {user}=await response.json();
  if(!user||user.id!==state.user.id||user.role!==state.user.role){main.replaceChildren();location.replace('/login');}
 }catch{main.replaceChildren();location.replace('/app');}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)recheckStudioSession();});
setInterval(recheckStudioSession,60000);
